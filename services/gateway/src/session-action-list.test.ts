import test from "node:test";
import assert from "node:assert/strict";
import {
  filterSessionActionList,
  MAX_SESSION_ACTION_LIST_LIMIT,
  parseSessionActionListLimit,
} from "./session-action-list.js";

test("会话操作列表支持状态和有界最近记录", () => {
  const items = [
    { id: "1", status: "approved" },
    { id: "2", status: "pending" },
    { id: "3", status: "pending" },
  ];

  assert.deepEqual(
    filterSessionActionList(items, { status: "pending", limit: 1 }).map(
      (item) => item.id,
    ),
    ["3"],
  );
  assert.deepEqual(
    filterSessionActionList(items, { status: "pending" }).map(
      (item) => item.id,
    ),
    ["2", "3"],
  );
});

test("会话操作列表限制显式查询的最大条数", () => {
  assert.equal(parseSessionActionListLimit(null), undefined);
  assert.equal(parseSessionActionListLimit("20"), 20);
  assert.equal(
    parseSessionActionListLimit("999999"),
    MAX_SESSION_ACTION_LIST_LIMIT,
  );
  assert.equal(
    parseSessionActionListLimit("invalid"),
    MAX_SESSION_ACTION_LIST_LIMIT,
  );
  assert.equal(parseSessionActionListLimit("0"), MAX_SESSION_ACTION_LIST_LIMIT);
});
