import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { HttpReadBudget } from "./http-read-budget.js";

test("慢响应占用读取预算，finish 和 close 不会重复释放", () => {
  const budget = new HttpReadBudget(1);
  const first = new EventEmitter();
  assert.equal(budget.acquire(first), true);
  assert.equal(budget.acquire(new EventEmitter()), false);
  first.emit("finish");
  assert.equal(budget.acquire(new EventEmitter()), true);
  first.emit("close");
  assert.equal(budget.acquire(new EventEmitter()), false);
});
