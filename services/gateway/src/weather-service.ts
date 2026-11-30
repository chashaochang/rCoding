import type { BoardWeatherLocation } from "./board-preferences.js";
import { normalizeWeatherCity } from "./board-preferences.js";

const DEFAULT_CACHE_MS = 20 * 60 * 1000;

export interface WeatherSummary {
  configured: boolean;
  city: string;
  displayName: string;
  temperatureC?: number;
  apparentTemperatureC?: number;
  weatherCode?: number;
  conditionLabel: string;
  precipitationProbability?: number;
  sunsetTime?: string;
  updatedAt?: string;
  stale: boolean;
}

export interface WeatherFetchLike {
  (input: string | URL, init?: RequestInit): Promise<Response>;
}

interface CachedWeather {
  locationKey: string;
  fetchedAtMs: number;
  summary: WeatherSummary;
}

interface OpenMeteoGeocodingResult {
  name?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  timezone?: unknown;
  country?: unknown;
  admin1?: unknown;
}

interface OpenMeteoForecast {
  current?: Record<string, unknown>;
  hourly?: Record<string, unknown>;
  daily?: Record<string, unknown>;
}

export class WeatherCityNotFoundError extends Error {
  constructor(city: string) {
    super(`没有找到天气城市：${city}`);
    this.name = "WeatherCityNotFoundError";
  }
}

export class WeatherService {
  private cache?: CachedWeather;

  constructor(
    private readonly fetcher: WeatherFetchLike = globalThis.fetch,
    private readonly cacheMs: number = DEFAULT_CACHE_MS,
  ) {}

  async geocodeCity(cityValue: string, now = new Date()): Promise<BoardWeatherLocation> {
    const city = normalizeWeatherCity(cityValue);
    if (!city) {
      throw new WeatherCityNotFoundError(cityValue);
    }

    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.searchParams.set("name", city);
    url.searchParams.set("count", "1");
    url.searchParams.set("language", "zh");
    url.searchParams.set("format", "json");

    const response = await this.fetcher(url);
    if (!response.ok) {
      throw new Error(`天气城市查询失败：HTTP ${response.status}`);
    }

    const payload = await response.json() as { results?: OpenMeteoGeocodingResult[] };
    const result = payload.results?.[0];
    const latitude = readNumber(result?.latitude);
    const longitude = readNumber(result?.longitude);
    const name = readText(result?.name);
    if (!result || latitude === undefined || longitude === undefined || !name) {
      throw new WeatherCityNotFoundError(city);
    }

    const country = readText(result.country);
    const admin1 = readText(result.admin1);
    const timezone = readText(result.timezone) || "UTC";
    const displayName = [name, admin1, country].filter(Boolean).join(" · ");

    return {
      city,
      displayName,
      latitude,
      longitude,
      timezone,
      country: country || undefined,
      admin1: admin1 || undefined,
      updatedAt: now.toISOString(),
    };
  }

  async getWeather(location: BoardWeatherLocation | undefined, now = new Date()): Promise<WeatherSummary> {
    if (!location) {
      return {
        configured: false,
        city: "",
        displayName: "",
        conditionLabel: "天气待配置",
        stale: false,
      };
    }

    const locationKey = `${location.latitude},${location.longitude},${location.timezone}`;
    const nowMs = now.getTime();
    if (this.cache?.locationKey === locationKey && nowMs - this.cache.fetchedAtMs <= this.cacheMs) {
      return { ...this.cache.summary };
    }

    try {
      const summary = await this.fetchWeather(location, now);
      this.cache = {
        locationKey,
        fetchedAtMs: nowMs,
        summary,
      };
      return { ...summary };
    } catch (error) {
      if (this.cache?.locationKey === locationKey) {
        return {
          ...this.cache.summary,
          stale: true,
        };
      }
      return {
        configured: true,
        city: location.city,
        displayName: location.displayName,
        conditionLabel: "天气暂不可用",
        updatedAt: now.toISOString(),
        stale: true,
      };
    }
  }

  private async fetchWeather(location: BoardWeatherLocation, now: Date): Promise<WeatherSummary> {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", location.latitude.toString());
    url.searchParams.set("longitude", location.longitude.toString());
    url.searchParams.set("current", "temperature_2m,apparent_temperature,weather_code,precipitation");
    url.searchParams.set("hourly", "precipitation_probability");
    url.searchParams.set("daily", "sunset");
    url.searchParams.set("forecast_days", "1");
    url.searchParams.set("timezone", location.timezone);

    const response = await this.fetcher(url);
    if (!response.ok) {
      throw new Error(`天气查询失败：HTTP ${response.status}`);
    }

    const payload = await response.json() as OpenMeteoForecast;
    const current = payload.current ?? {};
    const weatherCode = readInteger(current.weather_code);
    const temperatureC = readRounded(current.temperature_2m);
    const apparentTemperatureC = readRounded(current.apparent_temperature);
    const updatedAt = readText(current.time) || now.toISOString();

    return {
      configured: true,
      city: location.city,
      displayName: location.displayName,
      temperatureC,
      apparentTemperatureC,
      weatherCode,
      conditionLabel: weatherCodeLabel(weatherCode),
      precipitationProbability: nearestPrecipitationProbability(payload.hourly, updatedAt),
      sunsetTime: firstDailyText(payload.daily, "sunset"),
      updatedAt,
      stale: false,
    };
  }
}

export function weatherCodeLabel(code: number | undefined): string {
  if (code === undefined) {
    return "天气";
  }
  if (code === 0) return "晴";
  if (code === 1 || code === 2) return "少云";
  if (code === 3) return "阴";
  if (code === 45 || code === 48) return "雾";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "雨";
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return "雪";
  if (code >= 95 && code <= 99) return "雷阵雨";
  return "天气";
}

function nearestPrecipitationProbability(hourly: Record<string, unknown> | undefined, currentTime: string): number | undefined {
  const times = Array.isArray(hourly?.time) ? hourly?.time : [];
  const values = Array.isArray(hourly?.precipitation_probability) ? hourly?.precipitation_probability : [];
  if (!times.length || !values.length) {
    return undefined;
  }

  const targetMs = Date.parse(currentTime);
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < times.length; index += 1) {
    const timeValue = typeof times[index] === "string" ? times[index] : "";
    const ms = Date.parse(timeValue);
    if (!Number.isFinite(ms)) {
      continue;
    }
    const distance = Math.abs(ms - targetMs);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }

  return bestIndex >= 0 ? readInteger(values[bestIndex]) : undefined;
}

function firstDailyText(daily: Record<string, unknown> | undefined, key: string): string | undefined {
  const raw = daily?.[key];
  const values = Array.isArray(raw) ? raw : [];
  const value = values[0];
  const text = readText(value);
  return text || undefined;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number.parseFloat(value?.toString() ?? "");
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readInteger(value: unknown): number | undefined {
  const parsed = readNumber(value);
  return parsed === undefined ? undefined : Math.round(parsed);
}

function readRounded(value: unknown): number | undefined {
  const parsed = readNumber(value);
  return parsed === undefined ? undefined : Math.round(parsed);
}
