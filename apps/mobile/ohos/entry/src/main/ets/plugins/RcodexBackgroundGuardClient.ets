import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { http } from '@kit.NetworkKit';
import {
  BackgroundGuardAuthConfig,
  BackgroundGuardClientError,
  CONNECTION_MODE_AUTO_LAN,
  GuardSnapshot,
  backgroundGuardSummaryCandidates,
  normalizeBackgroundGuardBaseUrl,
  shouldTryNextBackgroundGuardEndpoint,
} from './RcodexBackgroundGuardModels';

const PREFERENCES_NAME = 'FlutterSharedPreferences';
const PREF_BACKGROUND_GUARD_ENABLED = 'flutter.background_guard_enabled';
const PREF_WIDGET_BASE_URL = 'flutter.gateway_widget_base_url';
const PREF_BASE_URL = 'flutter.gateway_base_url';
const PREF_WIDGET_LAN_BASE_URL = 'flutter.gateway_widget_lan_base_url';
const PREF_LAN_BASE_URL = 'flutter.gateway_lan_base_url';
const PREF_WIDGET_CONNECTION_MODE = 'flutter.gateway_widget_connection_mode';
const PREF_CONNECTION_MODE = 'flutter.gateway_connection_mode';
const PREF_WIDGET_TOKEN = 'flutter.gateway_widget_token';
const PREF_TOKEN = 'flutter.gateway_token';
const SUMMARY_MAX_BYTES = 1024 * 1024;
const HEALTH_MAX_BYTES = 64 * 1024;

export default class RcodexBackgroundGuardClient {
  private readonly context: common.Context;
  private preferenceStore: preferences.Preferences | null = null;

  constructor(context: common.Context) {
    this.context = context;
  }

  async loadEnabled(): Promise<boolean> {
    try {
      const store = await this.preferences();
      const value = await store.get(PREF_BACKGROUND_GUARD_ENABLED, false);
      return value === true;
    } catch (error) {
      throw this.asError(error as Object);
    }
  }

  async persistEnabled(enabled: boolean): Promise<void> {
    try {
      const store = await this.preferences();
      await store.put(PREF_BACKGROUND_GUARD_ENABLED, enabled);
      await store.flush();
    } catch (error) {
      throw this.asError(error as Object);
    }
  }

  async loadAuthConfig(): Promise<BackgroundGuardAuthConfig | null> {
    try {
      return this.loadAuthConfigSync();
    } catch (error) {
      throw this.asError(error as Object);
    }
  }

  loadAuthConfigSync(): BackgroundGuardAuthConfig | null {
    const store = this.preferencesSync();
    const baseUrl = this.firstStringSync(store, [
      PREF_WIDGET_BASE_URL,
      PREF_BASE_URL,
    ]);
    const token = this.firstStringSync(store, [
      PREF_WIDGET_TOKEN,
      PREF_TOKEN,
    ]);
    if (baseUrl.length === 0 || token.length === 0) {
      return null;
    }

    const lanBaseUrl = this.firstStringSync(store, [
      PREF_WIDGET_LAN_BASE_URL,
      PREF_LAN_BASE_URL,
    ]);
    const connectionMode = this.firstStringSync(store, [
      PREF_WIDGET_CONNECTION_MODE,
      PREF_CONNECTION_MODE,
    ]);
    return new BackgroundGuardAuthConfig(
      normalizeBackgroundGuardBaseUrl(baseUrl),
      token,
      lanBaseUrl.length === 0
        ? null
        : normalizeBackgroundGuardBaseUrl(lanBaseUrl),
      connectionMode.length === 0 ? CONNECTION_MODE_AUTO_LAN : connectionMode,
    );
  }

  async fetchSummary(config: BackgroundGuardAuthConfig): Promise<GuardSnapshot> {
    const lanReachable = config.connectionMode === CONNECTION_MODE_AUTO_LAN &&
      config.lanBaseUrl != null &&
      await this.probeGateway(config.lanBaseUrl);
    const candidates = backgroundGuardSummaryCandidates(config, lanReachable);
    let lastError: Error | null = null;

    for (let index = 0; index < candidates.length; index++) {
      try {
        return await this.fetchSummaryFrom(candidates[index], config.token);
      } catch (error) {
        const currentError = this.asError(error);
        lastError = currentError;
        const hasNext = index < candidates.length - 1;
        if (!hasNext || !shouldTryNextBackgroundGuardEndpoint(currentError)) {
          throw currentError;
        }
      }
    }

    throw lastError ?? new BackgroundGuardClientError('summary_unavailable');
  }

  private async fetchSummaryFrom(
    baseUrl: string,
    token: string,
  ): Promise<GuardSnapshot> {
    const request = http.createHttp();
    try {
      const response = await request.request(`${baseUrl}/widget/summary`, {
        method: http.RequestMethod.GET,
        expectDataType: http.HttpDataType.STRING,
        usingCache: false,
        connectTimeout: 5000,
        readTimeout: 6000,
        maxLimit: SUMMARY_MAX_BYTES,
        header: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
        },
      });
      if (response.responseCode === http.ResponseCode.UNAUTHORIZED) {
        throw new BackgroundGuardClientError('unauthorized');
      }
      if (response.responseCode < 200 || response.responseCode >= 300) {
        throw new BackgroundGuardClientError(`http_${response.responseCode}`);
      }
      if (typeof response.result !== 'string') {
        throw new BackgroundGuardClientError('invalid_response_type');
      }
      if (response.result.length > SUMMARY_MAX_BYTES) {
        throw new BackgroundGuardClientError('summary_too_large');
      }
      return GuardSnapshot.fromJson(response.result);
    } catch (error) {
      throw this.asError(error as Object);
    } finally {
      request.destroy();
    }
  }

  private async probeGateway(baseUrl: string): Promise<boolean> {
    const request = http.createHttp();
    try {
      const response = await request.request(`${baseUrl}/healthz`, {
        method: http.RequestMethod.GET,
        expectDataType: http.HttpDataType.STRING,
        usingCache: false,
        connectTimeout: 900,
        readTimeout: 1000,
        maxLimit: HEALTH_MAX_BYTES,
        header: {
          'Accept': 'application/json',
        },
      });
      return response.responseCode >= 200 && response.responseCode < 400;
    } catch (_) {
      return false;
    } finally {
      request.destroy();
    }
  }

  private async preferences(): Promise<preferences.Preferences> {
    try {
      if (this.preferenceStore == null) {
        this.preferenceStore = await preferences.getPreferences(
          // shared_preferences_harmonyos 使用 ApplicationContext，必须保持一致，
          // 否则会打开同名但隔离的空偏好文件，读不到 Gateway 登录态。
          this.context.getApplicationContext(),
          PREFERENCES_NAME,
        );
      }
      return this.preferenceStore;
    } catch (error) {
      throw this.asError(error as Object);
    }
  }

  private preferencesSync(): preferences.Preferences {
    if (this.preferenceStore == null) {
      this.preferenceStore = preferences.getPreferencesSync(
        // shared_preferences_harmonyos 使用 ApplicationContext，必须保持一致。
        this.context.getApplicationContext(),
        { name: PREFERENCES_NAME },
      );
    }
    return this.preferenceStore;
  }

  private firstStringSync(
    store: preferences.Preferences,
    keys: string[],
  ): string {
    for (let index = 0; index < keys.length; index++) {
      const value = store.getSync(keys[index], '');
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim();
      }
    }
    return '';
  }

  private asError(error: Object): Error {
    return error instanceof Error ? error : new Error(String(error));
  }
}
