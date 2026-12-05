import { http } from '@kit.NetworkKit';
import { epochMillis, parseHuaweiJson } from './HuaweiApiData';

export class HuaweiSession {
  accessToken: string = '';
  jwtToken: string = '';
  userId: string = '';
  teamId: string = '';
  displayName: string = '';
  // 华为返回的过期时间字段在不同接口版本中名称不完全一致；没有时使用刷新间隔兜底。
  accessTokenExpiresAt: number = 0;
  lastRefreshAt: number = 0;
}

export class HuaweiApiRejection extends Error {
  readonly sessionExpired: boolean;
  constructor(message: string, sessionExpired: boolean = false) {
    super(message); this.sessionExpired = sessionExpired;
  }
}

const TRUSTED_DOWNLOAD_SUFFIXES: string[] = [
  'huawei.com', 'huawei.com.cn', 'huaweicloud.com', 'myhuaweicloud.com',
  // 中国区 AppGallery/AGC 文件服务会返回 myhuaweicloud.cn 的 OBS 签名地址。
  'myhuaweicloud.cn', 'dbankcdn.com', 'dbankcdn.cn', 'hicloud.com', 'hicloud.com.cn'
];

const AUTH_API = 'https://cn.devecostudio.huawei.com/authrouter/auth/api';
const SESSION_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
const SESSION_REFRESH_SKEW_MS = 5 * 60 * 1000;

function normalizeDownloadUrl(value: string): string {
  let normalized = value.trim();
  if ((normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))) {
    normalized = normalized.substring(1, normalized.length - 1).trim();
  }
  if (normalized.startsWith('//')) normalized = 'https:' + normalized;
  // 仅对整条被编码的 URL 解码；已是 HTTPS 的签名查询参数必须保持字节不变。
  if (!/^https:\/\//i.test(normalized) && /%[0-9a-f]{2}/i.test(normalized)) {
    try { normalized = decodeURIComponent(normalized); } catch (_) {}
  }
  return normalized;
}

/** 只允许华为自有域名或其子域名，拒绝相似域名、用户信息和非 HTTPS 地址。 */
export function isTrustedHuaweiDownloadUrl(url: string): boolean {
  const normalized = normalizeDownloadUrl(url);
  if (normalized.length > 16384 || /[\s\\\x00-\x1f\x7f]/.test(normalized)) return false;
  const match = /^https:\/\/([A-Za-z0-9.-]+)(?::443)?(?:[\/?#]|$)/i.exec(normalized);
  if (!match) return false;
  const host = match[1].toLowerCase();
  return TRUSTED_DOWNLOAD_SUFFIXES.some((domain: string) => host === domain || host.endsWith('.' + domain));
}

export class HuaweiHttp {
  // 账号凭据只发到固定服务；禁止自动跨域跳转携带自定义认证头。
  static async json(url: string, headers: Record<string, string> = {},
    body?: Record<string, Object>, plainToken: boolean = false): Promise<Record<string, Object>> {
    if (!url.startsWith('https://cn.devecostudio.huawei.com/authrouter/auth/api/') &&
      !url.startsWith('https://connect-api.cloud.huawei.com/api/')) {
      throw new Error('华为服务地址无效');
    }
    const request = http.createHttp();
    try {
      const options: http.HttpRequestOptions = {
        method: body === undefined ? http.RequestMethod.GET : http.RequestMethod.POST,
        header: headers, connectTimeout: 12000, readTimeout: 20000,
        maxLimit: 1024 * 1024, maxRedirects: 0
      };
      if (body !== undefined) options.extraData = JSON.stringify(body);
      const response = await request.request(url, options);
      if (response.responseCode === 401) throw new HuaweiApiRejection('华为授权已过期，请重新登录', true);
      if (response.responseCode === 403) throw new HuaweiApiRejection('华为开发者账号权限不足，请检查实名认证与团队权限');
      if (response.responseCode === 429) throw new HuaweiApiRejection('华为服务请求过于频繁，请稍后重试');
      if (response.responseCode !== 200 || typeof response.result !== 'string') {
        throw new Error('华为服务暂时不可用（HTTP ' + response.responseCode + '）');
      }
      if (plainToken) {
        let raw = response.result.trim();
        if (raw.startsWith('"') && raw.endsWith('"')) raw = JSON.parse(raw) as string;
        if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) {
          return { 'token': raw };
        }
      }
      const data = parseHuaweiJson(response.result);
      const ret = data['ret'] as Record<string, Object> | undefined;
      if (ret && Number(ret['code'] ?? 0) !== 0) {
        if (Number(ret['code']) === 401) {
          throw new HuaweiApiRejection('华为授权已过期，请重新登录', true);
        }
        // 不转发服务器原文，避免第三方错误响应回显凭据或请求正文。
        throw new HuaweiApiRejection('华为拒绝申请（代码 ' + Number(ret['code']) + '），请检查账号权限和证书额度');
      }
      return data;
    } catch (error) {
      if (error instanceof HuaweiApiRejection) throw error;
      // 网络栈和 JSON 解析错误可能包含请求 URL、临时令牌或正文，不能原样传到界面。
      throw new Error('华为服务请求失败，请检查网络后重试');
    } finally { request.destroy(); }
  }

  /**
   * 长时间停留在安装页时，不能继续使用登录时拿到的短期 accessToken。
   * 只在接近过期或超过刷新间隔时刷新，避免每个列表请求都触发华为登录服务限流。
   */
  static async refreshSession(session: HuaweiSession, force: boolean = false): Promise<void> {
    const now = Date.now();
    const expiresSoon = session.accessTokenExpiresAt > 0 &&
      session.accessTokenExpiresAt - now <= SESSION_REFRESH_SKEW_MS &&
      now - session.lastRefreshAt >= 60000;
    const refreshDue = session.lastRefreshAt <= 0 ||
      now - session.lastRefreshAt >= SESSION_REFRESH_INTERVAL_MS;
    if (!force && !expiresSoon && !refreshDue) return;
    if (session.jwtToken.length < 16) throw new HuaweiApiRejection('华为授权已过期，请重新登录', true);
    // 与浏览器授权交换后的核验使用相同的固定端点和请求头格式。
    const data = await HuaweiHttp.json(AUTH_API + '/jwToken/check',
      { 'jwtToken': session.jwtToken, 'refresh': 'true' });
    const info = data['userInfo'] as Record<string, Object> | undefined;
    const refreshedJwt = String(data['token'] ?? data['jwtToken'] ?? '');
    const accessToken = String(info?.['accessToken'] ?? data['accessToken'] ?? '');
    if (data['status'] === false || String(data['status'] ?? '').toLowerCase() === 'false') {
      throw new HuaweiApiRejection('华为授权已失效，请重新授权', true);
    }
    if (info?.['userId'] !== undefined && String(info['userId']) !== session.userId) {
      throw new HuaweiApiRejection('华为账号身份已变化，请重新授权', true);
    }
    if (info?.['teamId'] !== undefined && String(info['teamId']) !== session.teamId) {
      throw new HuaweiApiRejection('华为账号团队已变化，请重新授权', true);
    }
    if (!/^\S{16,16384}$/.test(accessToken)) throw new Error('华为未返回可用授权，已保留登录信息，请稍后重试');
    if (/^\S{16,16384}$/.test(refreshedJwt)) session.jwtToken = refreshedJwt;
    session.accessToken = accessToken;
    session.accessTokenExpiresAt = HuaweiHttp.epochMillis(
      info?.['accessTokenExpiresAt'] ?? info?.['accessTokenExpireTime'] ??
      info?.['expiresAt'] ?? info?.['expireTime'] ?? data['expiresAt'] ?? 0);
    session.lastRefreshAt = Date.now();
  }

  static epochMillis(value: Object | undefined): number {
    return epochMillis(value);
  }

  static async download(url: string): Promise<ArrayBuffer> {
    const normalizedUrl = normalizeDownloadUrl(url);
    if (normalizedUrl.length === 0) throw new Error('华为未返回证书或 Profile 下载地址');
    if (!isTrustedHuaweiDownloadUrl(normalizedUrl)) {
      // 只展示有界主机名；不输出路径、签名参数或账号凭据，便于真机报告具体服务。
      const host = /^https:\/\/([A-Za-z0-9.-]{1,253})(?=[:\/?#]|$)/.exec(normalizedUrl)?.[1] ?? '';
      throw new Error(host.length > 0 ? '下载服务未通过安全校验（' + host + '）' :
        '华为返回的证书或 Profile 下载地址格式无效');
    }
    const request = http.createHttp();
    try {
      const response = await request.request(normalizedUrl, {
        method: http.RequestMethod.GET, expectDataType: http.HttpDataType.ARRAY_BUFFER,
        connectTimeout: 12000, readTimeout: 20000, maxLimit: 2 * 1024 * 1024, maxRedirects: 0
      });
      if (response.responseCode !== 200 || !(response.result instanceof ArrayBuffer) ||
        response.result.byteLength < 100 || response.result.byteLength > 2 * 1024 * 1024) {
        throw new Error('证书或设备授权文件下载失败');
      }
      return response.result;
    } catch (_) {
      throw new Error('证书或设备授权文件下载失败，请稍后重试');
    } finally { request.destroy(); }
  }
}
