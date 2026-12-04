import crypto from "node:crypto";

export interface BoardDevice {
  id: string;
  name: string;
  boardUrl?: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export interface BoardPairingResult {
  device: Omit<BoardDevice, "tokenHash"> & { tokenPreview: string };
  token: string;
}

export class BoardDeviceStore {
  private readonly devices = new Map<string, BoardDevice>();

  constructor(
    seed: BoardDevice[] = [],
    private readonly onChange?: (devices: BoardDevice[]) => void,
  ) {
    for (const device of seed) {
      if (device.id && device.tokenHash) {
        this.devices.set(device.id, normalizeDevice(device));
      }
    }
  }

  listDevices(): Array<Omit<BoardDevice, "tokenHash"> & { tokenPreview: string }> {
    return [...this.devices.values()]
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .map((device) => ({
        id: device.id,
        name: device.name,
        boardUrl: device.boardUrl,
        createdAt: device.createdAt,
        lastUsedAt: device.lastUsedAt,
        revokedAt: device.revokedAt,
        tokenPreview: tokenPreviewFromHash(device.tokenHash),
      }));
  }

  createPairing(input: { boardId: string; name?: string; boardUrl?: string; now?: Date }): BoardPairingResult {
    const id = normalizeBoardId(input.boardId);
    const now = (input.now ?? new Date()).toISOString();
    const token = `rboard_${crypto.randomBytes(24).toString("base64url")}`;
    const device: BoardDevice = {
      id,
      name: normalizeName(input.name) || `Board ${id.slice(-6)}`,
      boardUrl: normalizeBoardUrl(input.boardUrl),
      tokenHash: hashToken(token),
      createdAt: now,
    };

    this.devices.set(id, device);
    this.emitChange();

    return {
      token,
      device: {
        id: device.id,
        name: device.name,
        boardUrl: device.boardUrl,
        createdAt: device.createdAt,
        lastUsedAt: device.lastUsedAt,
        revokedAt: device.revokedAt,
        tokenPreview: tokenPreview(token),
      },
    };
  }

  validateWidgetToken(token: string | undefined, now = new Date()): boolean {
    if (!token || !token.startsWith("rboard_")) {
      return false;
    }

    const tokenHash = hashToken(token);
    for (const device of this.devices.values()) {
      if (device.revokedAt || device.tokenHash !== tokenHash) {
        continue;
      }
      device.lastUsedAt = now.toISOString();
      this.emitChange();
      return true;
    }
    return false;
  }

  revokeDevice(boardId: string, now = new Date()): boolean {
    const id = normalizeBoardId(boardId);
    const existing = this.devices.get(id);
    if (!existing || existing.revokedAt) {
      return false;
    }
    existing.revokedAt = now.toISOString();
    this.emitChange();
    return true;
  }

  snapshot(): BoardDevice[] {
    return [...this.devices.values()].map((device) => ({ ...device }));
  }

  private emitChange(): void {
    this.onChange?.(this.snapshot());
  }
}

export function normalizeBoardId(value: string): string {
  const normalized = value.trim().replace(/[^a-zA-Z0-9_.:-]/g, "-").slice(0, 80);
  if (!normalized) {
    throw new Error("boardId 不能为空");
  }
  return normalized;
}

function normalizeDevice(device: BoardDevice): BoardDevice {
  return {
    id: normalizeBoardId(device.id),
    name: normalizeName(device.name) || "rCoding Board",
    boardUrl: normalizeBoardUrl(device.boardUrl),
    tokenHash: device.tokenHash,
    createdAt: device.createdAt || new Date(0).toISOString(),
    lastUsedAt: device.lastUsedAt,
    revokedAt: device.revokedAt,
  };
}

function normalizeName(value: string | undefined): string {
  return value?.trim().slice(0, 48) ?? "";
}

function normalizeBoardUrl(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/\/+$/g, "");
  if (!normalized) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("boardUrl 格式不正确");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("boardUrl 只支持 HTTP/HTTPS");
  }
  return normalized.slice(0, 160);
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function tokenPreview(token: string): string {
  return `${token.slice(0, 10)}...${token.slice(-6)}`;
}

function tokenPreviewFromHash(hash: string): string {
  return `${hash.slice(0, 8)}...`;
}
