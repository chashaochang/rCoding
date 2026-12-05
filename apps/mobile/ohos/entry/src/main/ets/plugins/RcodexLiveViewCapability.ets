import { BusinessError } from '@kit.BasicServicesKit';
import { liveViewManager } from '@kit.LiveViewKit';
import { Log } from '@ohos/flutter_ohos';

const TAG = 'RcodexLiveViewCapability';
const LIVE_VIEW_SYSCAP = 'SystemCapability.LiveView.LiveViewService';
const FALLBACK_NOTIFICATION = 'notification';

export interface RcodexLiveViewStatus {
  supported: boolean;
  enabled: boolean;
  entitled: boolean;
  fallback: string;
  reason: string;
}

export default class RcodexLiveViewCapability {
  async query(): Promise<RcodexLiveViewStatus> {
    if (!canIUse(LIVE_VIEW_SYSCAP)) {
      return this.recordStatus({
        supported: false,
        enabled: false,
        entitled: false,
        fallback: FALLBACK_NOTIFICATION,
        reason: 'system_capability_unavailable',
      });
    }

    try {
      const enabled = await liveViewManager.isLiveViewEnabled();
      if (!enabled) {
        return this.recordStatus({
          supported: true,
          enabled: false,
          entitled: false,
          fallback: FALLBACK_NOTIFICATION,
          reason: 'live_view_disabled',
        });
      }

      // 权益只在创建时由系统校验；rCoding 不属于白名单，不能伪造场景探测。
      return this.recordStatus({
        supported: true,
        enabled: true,
        entitled: false,
        fallback: FALLBACK_NOTIFICATION,
        reason: 'business_scene_not_eligible',
      });
    } catch (error) {
      const businessError = error as BusinessError;
      Log.e(
        TAG,
        `查询实况窗能力失败，code=${businessError.code}, message=${businessError.message}`,
      );
      return this.recordStatus({
        supported: true,
        enabled: false,
        entitled: false,
        fallback: FALLBACK_NOTIFICATION,
        reason: 'capability_query_failed',
      });
    }
  }

  toMap(status: RcodexLiveViewStatus): Map<string, Object> {
    const result = new Map<string, Object>();
    result.set('supported', status.supported);
    result.set('enabled', status.enabled);
    result.set('entitled', status.entitled);
    result.set('fallback', status.fallback);
    result.set('reason', status.reason);
    return result;
  }

  private recordStatus(status: RcodexLiveViewStatus): RcodexLiveViewStatus {
    const summary = `实况窗能力：supported=${status.supported}, enabled=${status.enabled}, entitled=${status.entitled}, fallback=${status.fallback}, reason=${status.reason}`;
    Log.i(
      TAG,
      summary,
    );
    return status;
  }
}
