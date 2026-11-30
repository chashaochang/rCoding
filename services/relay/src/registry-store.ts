import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { RelaySqlClient, RelaySqlTransaction } from "./database.js";

interface StoredGatewayRecord {
  id: string;
  name: string;
  tokenHash: string;
  installationIdHash: string | null;
  installationSecretHash: string | null;
  createdAt: string;
  disabled: boolean;
  lastConnectedAt: string | null;
  lastActiveAt: string | null;
  gatewayVersion: string | null;
  requestCount: number;
  websocketCount: number;
  bytesFromApp: number;
  bytesToApp: number;
  errorCount: number;
}

interface GatewayRow {
  id: string;
  name: string;
  token_hash: string;
  installation_id_hash: string | null;
  installation_secret_hash: string | null;
  created_at: string | Date;
  disabled: boolean;
  last_connected_at: string | Date | null;
  last_active_at: string | Date | null;
  gateway_version: string | null;
  request_count: string | number;
  websocket_count: string | number;
  bytes_from_app: string | number;
  bytes_to_app: string | number;
  error_count: string | number;
}

interface PendingTrafficDelta {
  requestCount: number;
  websocketCount: number;
  bytesFromApp: number;
  bytesToApp: number;
  errorCount: number;
  lastActiveAt: string;
}

export interface PublicGatewayRecord extends Omit<
  StoredGatewayRecord,
  "tokenHash" | "installationIdHash" | "installationSecretHash"
> {}

export interface CreatedGatewayCredential {
  gateway: PublicGatewayRecord;
  token: string;
}

export interface RelayEnrollmentInput {
  installationId: string;
  installationSecret: string;
  gatewayToken: string;
  gatewayVersion: string;
}

export interface RelayEnrollmentResult {
  gateway: PublicGatewayRecord;
  created: boolean;
}

export type GatewayTrafficDelta = Partial<Pick<
  StoredGatewayRecord,
  "requestCount" | "websocketCount" | "bytesFromApp" | "bytesToApp" | "errorCount"
>>;

const GATEWAY_CAPACITY_LOCK_ID = 1_941_623_518;

export class RelayRegistryStore {
  private readonly records = new Map<string, StoredGatewayRecord>();
  private readonly pendingTraffic = new Map<string, PendingTrafficDelta>();
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly database: RelaySqlClient,
    private readonly maxRecords = 100,
    private readonly flushIntervalMs = 5_000,
  ) {}

  async load(): Promise<void> {
    const result = await this.database.query<GatewayRow>(
      `${gatewaySelectSql()}
       ORDER BY created_at ASC
       LIMIT $1`,
      [this.maxRecords + 1],
    );
    if (result.rows.length > this.maxRecords) {
      throw new Error("relay_gateway_capacity_reached");
    }
    const loaded = new Map<string, StoredGatewayRecord>();
    for (const row of result.rows) {
      const record = storedRecordFromRow(row);
      if (loaded.has(record.id)) {
        throw new Error("relay_registry_duplicate_gateway");
      }
      loaded.set(record.id, record);
    }
    this.records.clear();
    for (const [id, record] of loaded) {
      this.records.set(id, record);
    }
  }

  list(): PublicGatewayRecord[] {
    return [...this.records.values()]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map(publicRecord);
  }

  get(id: string): PublicGatewayRecord | undefined {
    const record = this.records.get(id);
    return record ? publicRecord(record) : undefined;
  }

  async create(name: string, now = new Date()): Promise<CreatedGatewayCredential> {
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 120) {
      throw new Error("relay_gateway_name_invalid");
    }
    if (this.records.size >= this.maxRecords) {
      throw new Error("relay_gateway_capacity_reached");
    }
    let id: string;
    do {
      id = `gw-${randomBytes(8).toString("hex")}`;
    } while (this.records.has(id));
    const token = randomBytes(32).toString("base64url");
    const record: StoredGatewayRecord = {
      id,
      name: normalizedName,
      tokenHash: hashSecret(token),
      installationIdHash: null,
      installationSecretHash: null,
      createdAt: now.toISOString(),
      disabled: false,
      lastConnectedAt: null,
      lastActiveAt: null,
      gatewayVersion: null,
      requestCount: 0,
      websocketCount: 0,
      bytesFromApp: 0,
      bytesToApp: 0,
      errorCount: 0,
    };

    await this.database.transaction(async (transaction) => {
      await ensureGatewayCapacity(transaction, this.maxRecords);
      await transaction.query(
        `INSERT INTO relay_gateways (
          id, name, token_hash, created_at, disabled
        ) VALUES ($1, $2, $3, $4, FALSE)`,
        [record.id, record.name, record.tokenHash, record.createdAt],
      );
    });
    this.records.set(record.id, record);
    return { gateway: publicRecord(record), token };
  }

  async enroll(
    input: RelayEnrollmentInput,
    now = new Date(),
  ): Promise<RelayEnrollmentResult> {
    validateEnrollmentInput(input);
    const installationIdHash = hashSecret(input.installationId);
    const installationSecretHash = hashSecret(input.installationSecret);
    const tokenHash = hashSecret(input.gatewayToken);
    const cached = this.findByInstallationIdHash(installationIdHash);
    if (cached) {
      validateEnrollmentMatch(cached, installationSecretHash, tokenHash);
      return { gateway: publicRecord(cached), created: false };
    }

    const result = await this.database.transaction(async (transaction) => {
      await transaction.query(
        "SELECT pg_advisory_xact_lock($1)",
        [GATEWAY_CAPACITY_LOCK_ID],
      );
      const existing = await findEnrollmentRecord(transaction, installationIdHash);
      if (existing) {
        validateEnrollmentMatch(existing, installationSecretHash, tokenHash);
        return { record: existing, created: false };
      }
      await ensureGatewayCapacity(transaction, this.maxRecords, false);
      let id: string;
      do {
        id = `gw-${randomBytes(8).toString("hex")}`;
      } while (this.records.has(id));
      const record: StoredGatewayRecord = {
        id,
        name: `Gateway ${id.slice(-6)}`,
        tokenHash,
        installationIdHash,
        installationSecretHash,
        createdAt: now.toISOString(),
        disabled: false,
        lastConnectedAt: null,
        lastActiveAt: null,
        gatewayVersion: input.gatewayVersion,
        requestCount: 0,
        websocketCount: 0,
        bytesFromApp: 0,
        bytesToApp: 0,
        errorCount: 0,
      };
      await transaction.query(
        `INSERT INTO relay_gateways (
          id, name, token_hash, installation_id_hash,
          installation_secret_hash, created_at, disabled, gateway_version
        ) VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7)`,
        [
          record.id,
          record.name,
          record.tokenHash,
          record.installationIdHash,
          record.installationSecretHash,
          record.createdAt,
          record.gatewayVersion,
        ],
      );
      return { record, created: true };
    });
    this.records.set(result.record.id, result.record);
    return { gateway: publicRecord(result.record), created: result.created };
  }

  authenticate(id: string, token: string): boolean {
    const record = this.records.get(id);
    if (!record || record.disabled || !token) {
      return false;
    }
    const actual = Buffer.from(hashSecret(token), "hex");
    const expected = Buffer.from(record.tokenHash, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  recordConnected(
    id: string,
    gatewayVersion: string,
    now = new Date(),
  ): void {
    const record = this.records.get(id);
    if (!record) {
      return;
    }
    const timestamp = now.toISOString();
    record.lastConnectedAt = timestamp;
    record.lastActiveAt = timestamp;
    record.gatewayVersion = gatewayVersion;
  }

  async setDisabled(id: string, disabled: boolean): Promise<PublicGatewayRecord | undefined> {
    const record = this.records.get(id);
    if (!record) {
      return undefined;
    }
    const result = await this.database.query<{ id: string }>(
      `UPDATE relay_gateways
       SET disabled = $2
       WHERE id = $1
       RETURNING id`,
      [id, disabled],
    );
    if (result.rowCount === 0) {
      return undefined;
    }
    record.disabled = disabled;
    return publicRecord(record);
  }

  recordTraffic(id: string, delta: GatewayTrafficDelta, now = new Date()): void {
    const record = this.records.get(id);
    if (!record) {
      return;
    }
    const normalized = normalizeTrafficDelta(delta, now);
    record.requestCount += normalized.requestCount;
    record.websocketCount += normalized.websocketCount;
    record.bytesFromApp += normalized.bytesFromApp;
    record.bytesToApp += normalized.bytesToApp;
    record.errorCount += normalized.errorCount;
    if (hasTraffic(normalized)) {
      record.lastActiveAt = normalized.lastActiveAt;
    }
    const pending = this.pendingTraffic.get(id) ?? emptyTrafficDelta(normalized.lastActiveAt);
    mergeTrafficDelta(pending, normalized);
    this.pendingTraffic.set(id, pending);
    this.scheduleFlush();
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (this.pendingTraffic.size === 0) {
      return;
    }
    const batch = new Map(this.pendingTraffic);
    this.pendingTraffic.clear();
    try {
      await this.database.transaction(async (transaction) => {
        for (const [gatewayId, delta] of batch) {
          await transaction.query(
            `UPDATE relay_gateways
             SET request_count = request_count + $2,
                 websocket_count = websocket_count + $3,
                 bytes_from_app = bytes_from_app + $4,
                 bytes_to_app = bytes_to_app + $5,
                 error_count = error_count + $6,
                 last_active_at = GREATEST(
                   COALESCE(last_active_at, $7::timestamptz),
                   $7::timestamptz
                 )
             WHERE id = $1`,
            [
              gatewayId,
              delta.requestCount,
              delta.websocketCount,
              delta.bytesFromApp,
              delta.bytesToApp,
              delta.errorCount,
              delta.lastActiveAt,
            ],
          );
        }
      });
    } catch (error) {
      for (const [gatewayId, delta] of batch) {
        const pending = this.pendingTraffic.get(gatewayId)
          ?? emptyTrafficDelta(delta.lastActiveAt);
        mergeTrafficDelta(pending, delta);
        this.pendingTraffic.set(gatewayId, pending);
      }
      this.scheduleFlush();
      throw error;
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flush().catch((error) => {
        console.error(
          "[relay] PostgreSQL 统计写入失败:",
          error instanceof Error ? error.message : String(error),
        );
      });
    }, this.flushIntervalMs);
    this.flushTimer.unref?.();
  }

  private findByInstallationIdHash(
    installationIdHash: string,
  ): StoredGatewayRecord | undefined {
    return [...this.records.values()].find(
      (record) => record.installationIdHash === installationIdHash,
    );
  }
}

async function ensureGatewayCapacity(
  transaction: RelaySqlTransaction,
  maxRecords: number,
  acquireLock = true,
): Promise<void> {
  if (acquireLock) {
    await transaction.query(
      "SELECT pg_advisory_xact_lock($1)",
      [GATEWAY_CAPACITY_LOCK_ID],
    );
  }
  const result = await transaction.query<{ count: string | number }>(
    "SELECT COUNT(*) AS count FROM relay_gateways",
  );
  if (Number(result.rows[0]?.count ?? 0) >= maxRecords) {
    throw new Error("relay_gateway_capacity_reached");
  }
}

function gatewaySelectSql(): string {
  return `SELECT
    id,
    name,
    token_hash,
    installation_id_hash,
    installation_secret_hash,
    created_at,
    disabled,
    last_connected_at,
    last_active_at,
    gateway_version,
    request_count,
    websocket_count,
    bytes_from_app,
    bytes_to_app,
    error_count
  FROM relay_gateways`;
}

function storedRecordFromRow(row: GatewayRow): StoredGatewayRecord {
  const record: StoredGatewayRecord = {
    id: row.id,
    name: row.name,
    tokenHash: row.token_hash,
    installationIdHash: row.installation_id_hash,
    installationSecretHash: row.installation_secret_hash,
    createdAt: timestampString(row.created_at),
    disabled: row.disabled,
    lastConnectedAt: nullableTimestampString(row.last_connected_at),
    lastActiveAt: nullableTimestampString(row.last_active_at),
    gatewayVersion: row.gateway_version,
    requestCount: safeCounter(row.request_count),
    websocketCount: safeCounter(row.websocket_count),
    bytesFromApp: safeCounter(row.bytes_from_app),
    bytesToApp: safeCounter(row.bytes_to_app),
    errorCount: safeCounter(row.error_count),
  };
  validateStoredGateway(record);
  return record;
}

function hashSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function publicRecord(record: StoredGatewayRecord): PublicGatewayRecord {
  const {
    tokenHash: _tokenHash,
    installationIdHash: _installationIdHash,
    installationSecretHash: _installationSecretHash,
    ...publicValue
  } = record;
  return { ...publicValue };
}

async function findEnrollmentRecord(
  transaction: RelaySqlTransaction,
  installationIdHash: string,
): Promise<StoredGatewayRecord | undefined> {
  const result = await transaction.query<GatewayRow>(
    `${gatewaySelectSql()}
     WHERE installation_id_hash = $1
     LIMIT 1`,
    [installationIdHash],
  );
  return result.rows[0] ? storedRecordFromRow(result.rows[0]) : undefined;
}

function validateEnrollmentInput(input: RelayEnrollmentInput): void {
  if (
    !/^ri-[a-f0-9]{32}$/.test(input.installationId)
    || !/^[A-Za-z0-9_-]{32,128}$/.test(input.installationSecret)
    || !/^[A-Za-z0-9_-]{32,128}$/.test(input.gatewayToken)
    || !input.gatewayVersion.trim()
    || input.gatewayVersion.length > 64
  ) {
    throw new Error("relay_enrollment_invalid");
  }
}

function validateEnrollmentMatch(
  record: StoredGatewayRecord,
  installationSecretHash: string,
  tokenHash: string,
): void {
  if (record.disabled) {
    throw new Error("relay_gateway_disabled");
  }
  if (
    !record.installationSecretHash
    || !secureHashEqual(record.installationSecretHash, installationSecretHash)
    || !secureHashEqual(record.tokenHash, tokenHash)
  ) {
    throw new Error("relay_enrollment_identity_conflict");
  }
}

function secureHashEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length
    && timingSafeEqual(leftBuffer, rightBuffer);
}

function normalizeTrafficDelta(
  delta: GatewayTrafficDelta,
  now: Date,
): PendingTrafficDelta {
  return {
    requestCount: positiveCounter(delta.requestCount),
    websocketCount: positiveCounter(delta.websocketCount),
    bytesFromApp: positiveCounter(delta.bytesFromApp),
    bytesToApp: positiveCounter(delta.bytesToApp),
    errorCount: positiveCounter(delta.errorCount),
    lastActiveAt: now.toISOString(),
  };
}

function positiveCounter(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : 0;
}

function emptyTrafficDelta(lastActiveAt: string): PendingTrafficDelta {
  return {
    requestCount: 0,
    websocketCount: 0,
    bytesFromApp: 0,
    bytesToApp: 0,
    errorCount: 0,
    lastActiveAt,
  };
}

function mergeTrafficDelta(
  target: PendingTrafficDelta,
  source: PendingTrafficDelta,
): void {
  target.requestCount += source.requestCount;
  target.websocketCount += source.websocketCount;
  target.bytesFromApp += source.bytesFromApp;
  target.bytesToApp += source.bytesToApp;
  target.errorCount += source.errorCount;
  if (source.lastActiveAt > target.lastActiveAt) {
    target.lastActiveAt = source.lastActiveAt;
  }
}

function hasTraffic(delta: PendingTrafficDelta): boolean {
  return delta.requestCount > 0
    || delta.websocketCount > 0
    || delta.bytesFromApp > 0
    || delta.bytesToApp > 0
    || delta.errorCount > 0;
}

function timestampString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function nullableTimestampString(value: string | Date | null): string | null {
  return value === null ? null : timestampString(value);
}

function safeCounter(value: string | number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("relay_registry_counter_invalid");
  }
  return parsed;
}

function validateStoredGateway(value: StoredGatewayRecord): void {
  if (
    !/^gw-[a-f0-9]{16}$/.test(value.id)
    || !value.name
    || value.name.length > 120
    || !/^[a-f0-9]{64}$/.test(value.tokenHash)
    || (value.installationIdHash !== null
      && !/^[a-f0-9]{64}$/.test(value.installationIdHash))
    || (value.installationSecretHash !== null
      && !/^[a-f0-9]{64}$/.test(value.installationSecretHash))
    || (value.installationIdHash === null) !== (value.installationSecretHash === null)
    || Number.isNaN(Date.parse(value.createdAt))
  ) {
    throw new Error("relay_registry_invalid_gateway");
  }
}
