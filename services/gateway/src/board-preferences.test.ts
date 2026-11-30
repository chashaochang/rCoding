import assert from "node:assert/strict";
import test from "node:test";
import { BoardPreferencesStore } from "./board-preferences.js";

test("BoardPreferencesStore 默认未配置天气城市", () => {
  const store = new BoardPreferencesStore(undefined);

  assert.equal(store.getPreferences().weather.configured, false);
  assert.equal(store.getPreferences().weather.city, "");
  assert.equal(store.getWeatherLocation(), undefined);
});

test("BoardPreferencesStore 保存和清空天气城市", () => {
  const snapshots: unknown[] = [];
  const store = new BoardPreferencesStore(undefined, (snapshot) => snapshots.push(snapshot));

  store.setWeatherLocation({
    city: "杭州",
    displayName: "杭州 · 浙江省 · 中国",
    latitude: 30.25,
    longitude: 120.16,
    timezone: "Asia/Shanghai",
    updatedAt: "2026-06-24T00:00:00.000Z",
  });

  assert.equal(store.getPreferences().weather.configured, true);
  assert.equal(store.getPreferences().weather.city, "杭州");
  assert.equal(store.getPreferences().weather.timezone, "Asia/Shanghai");

  store.clearWeatherLocation();
  assert.equal(store.getPreferences().weather.configured, false);
  assert.equal(snapshots.length, 2);
});
