import { createHash } from "node:crypto";

interface EnrollmentRateEntry {
  attempts: number;
  expiresAt: number;
}

export class RelayEnrollmentRateLimiter {
  private readonly entries = new Map<string, EnrollmentRateEntry>();

  constructor(
    private readonly maxAttempts: number,
    private readonly maxSources: number,
    private readonly windowMs = 60 * 60 * 1_000,
  ) {}

  consume(source: string, now = new Date()): boolean {
    const timestamp = now.getTime();
    const key = createHash("sha256").update(source || "unknown").digest("hex");
    const existing = this.entries.get(key);
    if (existing && existing.expiresAt > timestamp) {
      if (existing.attempts >= this.maxAttempts) {
        return false;
      }
      existing.attempts += 1;
      return true;
    }
    if (existing) {
      this.entries.delete(key);
    }
    if (this.entries.size >= this.maxSources) {
      this.removeExpired(timestamp);
      if (this.entries.size >= this.maxSources) {
        return false;
      }
    }
    this.entries.set(key, {
      attempts: 1,
      expiresAt: timestamp + this.windowMs,
    });
    return true;
  }

  private removeExpired(timestamp: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= timestamp) {
        this.entries.delete(key);
      }
    }
  }
}
