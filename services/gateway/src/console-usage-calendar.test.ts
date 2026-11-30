import assert from "node:assert/strict";
import test from "node:test";
import {
  buildUsageCalendar,
  nextUsageCalendarFocusIndex,
} from "./console-assets/console-usage-calendar.js";

test("年度活跃日历固定为 53 周和 7 行并只标记最近 365 天", () => {
  const now = new Date("2026-09-21T12:00:00+08:00");
  const activity = Array.from({ length: 366 }, (_, index) => ({
    date: localDateKey(addLocalDays(now, index - 365)),
    rawTokens: index,
    effectiveTokens: index,
    sessionCount: index % 3,
  }));

  const calendar = buildUsageCalendar(activity, { now });

  assert.equal(calendar.weeks.length, 53);
  assert.equal(calendar.weeks.every((week) => week.length === 7), true);
  assert.equal(calendar.weeks.flat().filter((cell) => cell.inRange).length, 365);
  assert.deepEqual(calendar.weekdayLabels, [
    { row: 0, label: "一" },
    { row: 2, label: "三" },
    { row: 4, label: "五" },
  ]);
  assert.ok(calendar.monthLabels.length >= 11);
  assert.ok(calendar.monthLabels.every((item) => item.weekIndex >= 0 && item.weekIndex < 53));
});

test("年度活跃日历为补格、空数据和单峰值生成稳定强度", () => {
  const now = new Date("2026-09-21T12:00:00+08:00");
  const empty = buildUsageCalendar([], { now });
  assert.equal(empty.weeks.flat().every((cell) => cell.level === 0), true);
  assert.ok(empty.weeks.flat().some((cell) => !cell.inRange));

  const peakDate = localDateKey(addLocalDays(now, -10));
  const peak = buildUsageCalendar([{
    date: peakDate,
    rawTokens: 100_000,
    effectiveTokens: 80_000,
    sessionCount: 2,
  }], { now });
  const peakCell = peak.weeks.flat().find((cell) => cell.date === peakDate);
  assert.equal(peakCell?.level, 4);
  assert.equal(peakCell?.rawTokens, 100_000);
  assert.equal(peakCell?.effectiveTokens, 80_000);
  assert.equal(peakCell?.sessionCount, 2);
});

test("年度活跃日历按原始 Token 分档并兼容旧响应", () => {
  const now = new Date("2026-09-21T12:00:00+08:00");
  const dates = [-3, -2, -1, 0].map((offset) => localDateKey(addLocalDays(now, offset)));
  const calendar = buildUsageCalendar([
    { date: dates[0], rawTokens: 10, effectiveTokens: 1_000, sessionCount: 1 },
    { date: dates[1], rawTokens: 20, effectiveTokens: 30, sessionCount: 1 },
    { date: dates[2], rawTokens: 30, effectiveTokens: 20, sessionCount: 1 },
    { date: dates[3], rawTokens: 40, effectiveTokens: 10, sessionCount: 1 },
  ], { now });
  const cells = new Map(calendar.weeks.flat().map((cell) => [cell.date, cell]));

  assert.equal(cells.get(dates[0])?.level, 1);
  assert.equal(cells.get(dates[3])?.level, 4);
  assert.equal(cells.get(dates[0])?.rawTokens, 10);
  assert.equal(cells.get(dates[0])?.effectiveTokens, 1_000);

  const legacyDate = localDateKey(addLocalDays(now, -10));
  const legacy = buildUsageCalendar([{
    date: legacyDate,
    effectiveTokens: 50,
    sessionCount: 1,
  }], { now });
  const legacyCell = legacy.weeks.flat().find((cell) => cell.date === legacyDate);
  assert.equal(legacyCell?.rawTokens, 50);
  assert.equal(legacyCell?.level, 4);
});

test("年度活跃日历使用分位数分档并钳制异常输入", () => {
  const now = new Date("2026-09-21T12:00:00+08:00");
  const values = [10, 20, 30, 40, 1_000_000_000_000];
  const calendar = buildUsageCalendar(values.map((value, index) => ({
    date: localDateKey(addLocalDays(now, index - values.length + 1)),
    rawTokens: value,
    effectiveTokens: value,
    sessionCount: index + 1,
  })), { now });
  const levels = values.map((_, index) => {
    const date = localDateKey(addLocalDays(now, index - values.length + 1));
    return calendar.weeks.flat().find((cell) => cell.date === date)?.level;
  });

  assert.deepEqual(levels, [1, 1, 2, 3, 4]);
  assert.equal(Math.max(...calendar.weeks.flat().map((cell) => cell.level)), 4);
});

test("年度活跃日历使用单一 Tab 入口并支持方向键移动", () => {
  assert.equal(nextUsageCalendarFocusIndex(100, "ArrowUp", 365, 3), 99);
  assert.equal(nextUsageCalendarFocusIndex(100, "ArrowDown", 365, 3), 101);
  assert.equal(nextUsageCalendarFocusIndex(100, "ArrowLeft", 365, 3), 93);
  assert.equal(nextUsageCalendarFocusIndex(100, "ArrowRight", 365, 3), 107);
  assert.equal(nextUsageCalendarFocusIndex(100, "Home", 365, 3), 97);
  assert.equal(nextUsageCalendarFocusIndex(100, "End", 365, 3), 103);
  assert.equal(nextUsageCalendarFocusIndex(0, "ArrowUp", 365, 0), 0);
  assert.equal(nextUsageCalendarFocusIndex(364, "ArrowRight", 365, 6), 364);
  assert.equal(nextUsageCalendarFocusIndex(100, "Enter", 365, 3), 100);
});

function addLocalDays(value: Date, days: number): Date {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date;
}

function localDateKey(date: Date): string {
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}
