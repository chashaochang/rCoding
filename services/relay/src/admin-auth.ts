import { createHash, timingSafeEqual } from "node:crypto";
import type http from "node:http";

export function isAdminAuthorized(
  request: http.IncomingMessage,
  expectedToken: string,
): boolean {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }
  const actualToken = authorization.slice("Bearer ".length).trim();
  if (!actualToken) {
    return false;
  }
  const actual = createHash("sha256").update(actualToken).digest();
  const expected = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(actual, expected);
}
