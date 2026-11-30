import assert from "node:assert/strict";
import test from "node:test";
import { isAdminAuthorized } from "./admin-auth.js";

test("Relay 管理认证只接受正确 Bearer Token", () => {
  assert.equal(isAdminAuthorized({ headers: {} } as never, "admin-secret"), false);
  assert.equal(isAdminAuthorized({
    headers: { authorization: "Bearer wrong-secret" },
  } as never, "admin-secret"), false);
  assert.equal(isAdminAuthorized({
    headers: { authorization: "Bearer admin-secret" },
  } as never, "admin-secret"), true);
});
