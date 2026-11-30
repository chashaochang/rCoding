export interface BoardWeatherLocation {
  city: string;
  displayName: string;
  latitude: number;
  longitude: number;
  timezone: string;
  country?: string;
  admin1?: string;
  updatedAt: string;
}

export interface BoardPreferencesSnapshot {
  weatherLocation?: BoardWeatherLocation;
}

export interface BoardWeatherPreference {
  configured: boolean;
  city: string;
  displayName: string;
  latitude?: number;
  longitude?: number;
  timezone: string;
  updatedAt?: string;
}

export interface BoardPreferences {
  weather: BoardWeatherPreference;
}

export class BoardPreferencesStore {
  private weatherLocation?: BoardWeatherLocation;

  constructor(
    seed: BoardPreferencesSnapshot | undefined,
    private readonly onChange?: (snapshot: BoardPreferencesSnapshot) => void,
  ) {
    this.weatherLocation = normalizeWeatherLocation(seed?.weatherLocation);
  }

  getPreferences(): BoardPreferences {
    if (!this.weatherLocation) {
      return {
        weather: {
          configured: false,
          city: "",
          displayName: "",
          timezone: systemTimeZone(),
        },
      };
    }

    return {
      weather: {
        configured: true,
        city: this.weatherLocation.city,
        displayName: this.weatherLocation.displayName,
        latitude: this.weatherLocation.latitude,
        longitude: this.weatherLocation.longitude,
        timezone: this.weatherLocation.timezone,
        updatedAt: this.weatherLocation.updatedAt,
      },
    };
  }

  getWeatherLocation(): BoardWeatherLocation | undefined {
    return this.weatherLocation ? { ...this.weatherLocation } : undefined;
  }

  setWeatherLocation(location: BoardWeatherLocation): BoardPreferences {
    this.weatherLocation = normalizeWeatherLocation(location);
    this.emitChange();
    return this.getPreferences();
  }

  clearWeatherLocation(): BoardPreferences {
    this.weatherLocation = undefined;
    this.emitChange();
    return this.getPreferences();
  }

  toSnapshot(): BoardPreferencesSnapshot {
    return {
      weatherLocation: this.getWeatherLocation(),
    };
  }

  private emitChange(): void {
    this.onChange?.(this.toSnapshot());
  }
}

export function normalizeWeatherCity(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 80) : "";
}

function normalizeWeatherLocation(location: BoardWeatherLocation | undefined): BoardWeatherLocation | undefined {
  if (!location) {
    return undefined;
  }

  const city = normalizeWeatherCity(location.city);
  if (!city || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
    return undefined;
  }

  return {
    city,
    displayName: normalizeWeatherCity(location.displayName) || city,
    latitude: location.latitude,
    longitude: location.longitude,
    timezone: normalizeWeatherCity(location.timezone) || systemTimeZone(),
    country: normalizeWeatherCity(location.country) || undefined,
    admin1: normalizeWeatherCity(location.admin1) || undefined,
    updatedAt: location.updatedAt || new Date(0).toISOString(),
  };
}

function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
