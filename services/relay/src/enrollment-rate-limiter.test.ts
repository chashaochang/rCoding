import assert from "node:assert/strict";
import test from "node:test";
import { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";

test("Relay 注册限流按来源和小时限制尝试次数", () => {
  const limiter = new RelayEnrollmentRateLimiter(2, 10, 60_000);
  const now = new Date("2026-09-16T10:00:00.000Z");

  assert.equal(limiter.consume("192.0.2.1", now), true);
  assert.equal(limiter.consume("192.0.2.1", now), true);
  assert.equal(limiter.consume("192.0.2.1", now), false);
  assert.equal(limiter.consume("192.0.2.2", now), true);
  assert.equal(
    JSON.stringify(limiter).includes("192.0.2.1"),
    false,
  );
  assert.equal(
    limiter.consume("192.0.2.1", new Date(now.getTime() + 60_001)),
    true,
  );
});

test("Relay 注册限流来源表有界并在过期后接纳新来源", () => {
  const limiter = new RelayEnrollmentRateLimiter(5, 2, 60_000);
  const now = new Date("2026-09-16T10:00:00.000Z");

  assert.equal(limiter.consume("192.0.2.1", now), true);
  assert.equal(limiter.consume("192.0.2.2", now), true);
  assert.equal(limiter.consume("192.0.2.3", now), false);
  assert.equal(
    limiter.consume("192.0.2.3", new Date(now.getTime() + 60_001)),
    true,
  );
});
