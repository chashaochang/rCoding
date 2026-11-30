import assert from "node:assert/strict";
import test from "node:test";
import { WeatherService, weatherCodeLabel, type WeatherFetchLike } from "./weather-service.js";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("WeatherService 解析城市并生成看板位置", async () => {
  const fetcher: WeatherFetchLike = async () => jsonResponse({
    results: [{
      name: "杭州市",
      latitude: 30.25,
      longitude: 120.16,
      timezone: "Asia/Shanghai",
      country: "中国",
      admin1: "浙江省",
    }],
  });
  const service = new WeatherService(fetcher);

  const location = await service.geocodeCity(" 杭州 ", new Date("2026-06-24T00:00:00.000Z"));

  assert.equal(location.city, "杭州");
  assert.equal(location.displayName, "杭州市 · 浙江省 · 中国");
  assert.equal(location.timezone, "Asia/Shanghai");
});

test("WeatherService 天气查询使用缓存并保留降级数据", async () => {
  let calls = 0;
  const fetcher: WeatherFetchLike = async (input) => {
    calls += 1;
    const url = new URL(input.toString());
    if (url.hostname === "api.open-meteo.com") {
      return jsonResponse({
        current: {
          time: "2026-06-24T09:00",
          temperature_2m: 29.4,
          apparent_temperature: 31.2,
          weather_code: 1,
        },
        hourly: {
          time: ["2026-06-24T08:00", "2026-06-24T09:00"],
          precipitation_probability: [10, 20],
        },
        daily: {
          sunset: ["2026-06-24T19:04"],
        },
      });
    }
    return jsonResponse({});
  };
  const service = new WeatherService(fetcher, 30 * 60 * 1000);
  const location = {
    city: "杭州",
    displayName: "杭州市 · 浙江省 · 中国",
    latitude: 30.25,
    longitude: 120.16,
    timezone: "Asia/Shanghai",
    updatedAt: "2026-06-24T00:00:00.000Z",
  };

  const first = await service.getWeather(location, new Date("2026-06-24T01:00:00.000Z"));
  const second = await service.getWeather(location, new Date("2026-06-24T01:10:00.000Z"));

  assert.equal(calls, 1);
  assert.equal(first.temperatureC, 29);
  assert.equal(first.apparentTemperatureC, 31);
  assert.equal(first.conditionLabel, "少云");
  assert.equal(first.precipitationProbability, 20);
  assert.equal(first.sunsetTime, "2026-06-24T19:04");
  assert.deepEqual(second, first);
});

test("weatherCodeLabel 覆盖常见天气码", () => {
  assert.equal(weatherCodeLabel(0), "晴");
  assert.equal(weatherCodeLabel(3), "阴");
  assert.equal(weatherCodeLabel(61), "雨");
  assert.equal(weatherCodeLabel(95), "雷阵雨");
});
