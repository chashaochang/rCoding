import crypto from "node:crypto";

const QR_LOGIN_TICKET_TTL_MS = 2 * 60 * 1000;
const QR_LOGIN_TICKET_MAX_ENTRIES = 512;

export interface QrLoginTicket {
  token: string;
  expiresInSeconds: number;
}

export interface QrLoginTicketConnection {
  lanBaseUrl?: string;
}

interface StoredQrLoginTicket {
  tokenHash: string;
  expiresAt: number;
  connection: QrLoginTicketConnection;
}

export class QrLoginTicketStore {
  private readonly tickets = new Map<string, StoredQrLoginTicket>();

  createTicket(
    now = new Date(),
    connection: QrLoginTicketConnection = {},
  ): QrLoginTicket {
    this.cleanup(now);

    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashTicketToken(token);
    this.tickets.set(tokenHash, {
      tokenHash,
      expiresAt: now.getTime() + QR_LOGIN_TICKET_TTL_MS,
      connection: { ...connection },
    });
    this.enforceMaxEntries();

    return {
      token,
      expiresInSeconds: Math.round(QR_LOGIN_TICKET_TTL_MS / 1000),
    };
  }

  consumeTicket(token: string | undefined, now = new Date()): boolean {
    return this.consumeTicketWithConnection(token, now) !== undefined;
  }

  consumeTicketWithConnection(
    token: string | undefined,
    now = new Date(),
  ): QrLoginTicketConnection | undefined {
    if (!token?.trim()) {
      return undefined;
    }

    this.cleanup(now);
    const tokenHash = hashTicketToken(token.trim());
    const ticket = this.tickets.get(tokenHash);
    if (!ticket || ticket.expiresAt <= now.getTime()) {
      this.tickets.delete(tokenHash);
      return undefined;
    }

    this.tickets.delete(tokenHash);
    return { ...ticket.connection };
  }

  get size(): number {
    return this.tickets.size;
  }

  private cleanup(now = new Date()): void {
    for (const [tokenHash, ticket] of this.tickets.entries()) {
      if (ticket.expiresAt <= now.getTime()) {
        this.tickets.delete(tokenHash);
      }
    }
  }

  private enforceMaxEntries(): void {
    if (this.tickets.size <= QR_LOGIN_TICKET_MAX_ENTRIES) {
      return;
    }

    const sorted = [...this.tickets.entries()].sort(
      (left, right) => left[1].expiresAt - right[1].expiresAt,
    );
    for (const [tokenHash] of sorted.slice(
      0,
      this.tickets.size - QR_LOGIN_TICKET_MAX_ENTRIES,
    )) {
      this.tickets.delete(tokenHash);
    }
  }
}

const defaultQrLoginTicketStore = new QrLoginTicketStore();

export function createQrLoginTicket(
  connection: QrLoginTicketConnection = {},
  now = new Date(),
): QrLoginTicket {
  return defaultQrLoginTicketStore.createTicket(now, connection);
}

export function consumeQrLoginTicket(
  token: string | undefined,
  now = new Date(),
): QrLoginTicketConnection | undefined {
  return defaultQrLoginTicketStore.consumeTicketWithConnection(token, now);
}

function hashTicketToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
