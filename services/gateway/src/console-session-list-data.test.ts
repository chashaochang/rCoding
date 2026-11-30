import assert from "node:assert/strict";
import test from "node:test";
import { prepareConsoleSessionList } from "./console-assets/console-session-list-data.js";

test("Console 会话列表数据保持活动与隐藏搜索排序语义", () => {
  const source = [
    {
      id: "active-old",
      title: "Alpha",
      lastUpdatedAt: "2026-08-26T10:00:00.000Z",
    },
    {
      id: "hidden-new",
      title: "Alpha hidden",
      hiddenAt: "2026-08-26T11:00:00.000Z",
      lastUpdatedAt: "2026-08-26T12:00:00.000Z",
    },
    {
      id: "active-new",
      title: "Alpha latest",
      lastUpdatedAt: "2026-08-26T13:00:00.000Z",
    },
    {
      id: "other",
      title: "Beta",
      lastUpdatedAt: "2026-08-26T14:00:00.000Z",
    },
    {
      id: "hidden-other",
      title: "Beta hidden",
      hiddenAt: "2026-08-26T09:00:00.000Z",
      lastUpdatedAt: "2026-08-26T15:00:00.000Z",
    },
  ];

  const result = prepareConsoleSessionList(source, "alpha");

  assert.deepEqual(result.active.map((item) => item.id), [
    "active-new",
    "active-old",
  ]);
  assert.deepEqual(result.hidden.map((item) => item.id), [
    "hidden-other",
    "hidden-new",
  ]);
  assert.deepEqual(result.matchingHidden.map((item) => item.id), [
    "hidden-new",
  ]);
  assert.deepEqual(source.map((item) => item.id), [
    "active-old",
    "hidden-new",
    "active-new",
    "other",
    "hidden-other",
  ]);
});

test("Console 会话列表数据对空输入和无效时间稳定兜底", () => {
  assert.deepEqual(prepareConsoleSessionList(null, "anything"), {
    active: [],
    hidden: [],
    matchingHidden: [],
  });

  const invalidOld = { id: "invalid-old", title: "Alpha", createdAt: "invalid" };
  const validNew = {
    id: "valid-new",
    title: "Alpha",
    createdAt: "2026-08-26T16:00:00.000Z",
  };
  const result = prepareConsoleSessionList([invalidOld, validNew], "");

  assert.deepEqual(result.active.map((item) => item.id), ["valid-new", "invalid-old"]);
  assert.equal(result.active[1], invalidOld);
});
