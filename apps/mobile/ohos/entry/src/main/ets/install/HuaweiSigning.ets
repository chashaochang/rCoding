import { fileIo } from '@kit.CoreFileKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { HuaweiHttp, HuaweiSession, HuaweiApiRejection } from './HuaweiHttp';
import { downloadLink } from './HuaweiApiData';
import { NativeInstallCore } from './NativeInstallCore';

const API = 'https://connect-api.cloud.huawei.com/api';
const ACL_PERMISSIONS: string[] = [
  'ohos.permission.SYSTEM_FLOAT_WINDOW', 'ohos.permission.READ_CONTACTS',
  'ohos.permission.WRITE_CONTACTS', 'ohos.permission.READ_AUDIO', 'ohos.permission.WRITE_AUDIO',
  'ohos.permission.READ_IMAGEVIDEO', 'ohos.permission.WRITE_IMAGEVIDEO',
  'ohos.permission.READ_PASTEBOARD', 'ohos.permission.FILE_ACCESS_PERSIST',
  'ohos.permission.READ_WRITE_USER_FILE', 'ohos.permission.READ_WRITE_USB_DEV',
  'ohos.permission.ACCESS_DDK_USB', 'ohos.permission.ACCESS_DDK_HID', 'ohos.permission.ACCESS_DDK_USB_SERIAL',
  'ohos.permission.kernel.ALLOW_WRITABLE_CODE_MEMORY', 'ohos.permission.kernel.ALLOW_EXECUTABLE_FORT_MEMORY',
  'ohos.permission.kernel.ALLOW_USE_JITFORT_INTERFACE', 'ohos.permission.kernel.SUPPORT_PLUGIN'
];

export class SigningFiles {
  key: string = '';
  certificate: string = '';
  profile: string = '';
}

export interface DebugCertificateSummary {
  id: string;
  name: string;
  expireTime: number;
  expired: boolean;
}

export function cloudId(value: Object | undefined): string {
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  throw new Error('华为返回的记录编号无效');
}

export function validDeviceProfile(profile: Record<string, Object>, bundle: string, udid: string, acls: string[]): boolean {
  const info = profile['bundle-info'] as Record<string, Object> | undefined;
  const validity = profile['validity'] as Record<string, Object> | undefined;
  const debug = profile['debug-info'] as Record<string, Object> | undefined;
  const grants = profile['acls'] as Record<string, Object> | undefined;
  const devices = debug?.['device-ids'] as string[] | undefined;
  const allowed = grants?.['allowed-acls'] as string[] | undefined;
  const now = Date.now() / 1000;
  return profile['type'] === 'debug' && info?.['bundle-name'] === bundle &&
    Number(validity?.['not-before'] ?? Infinity) <= now &&
    Number(validity?.['not-after'] ?? 0) > now + 3600 &&
    (devices ?? []).includes(udid) && acls.every((permission: string) => (allowed ?? []).includes(permission));
}

export class HuaweiSigning {
  private session: HuaweiSession;
  private core: NativeInstallCore;
  private checkCancelled: () => void;
  constructor(session: HuaweiSession, core: NativeInstallCore, checkCancelled: () => void = () => {}) {
    this.session = session; this.core = core; this.checkCancelled = checkCancelled;
  }

  private async request(path: string, body?: Record<string, Object>): Promise<Record<string, Object>> {
    this.checkCancelled();
    await HuaweiHttp.refreshSession(this.session);
    this.checkCancelled();
    const headers: Record<string, string> = {
      'oauth2Token': this.session.accessToken,
      'teamId': this.session.teamId, 'uid': this.session.userId, 'Content-Type': 'application/json'
    };
    try {
      return await HuaweiHttp.json(API + path, headers, body);
    } catch (error) {
      // accessToken 可能在列表请求前刚好失效；只对明确的会话失效重试一次，
      // 额度、权限和限流错误不重试，也不清除本地账号。
      if (error instanceof HuaweiApiRejection) {
        // 保留“华为明确拒绝”的类型，让证书申请层能安全清除待核对标记；
        // 网络异常仍由 HuaweiHttp 转成不含底层 URL/令牌的通用错误。
        if (!error.sessionExpired) throw new HuaweiApiRejection(error.message, false);
      } else {
        // ArkTS 不允许把 unknown 原样抛出；网络错误的底层内容也不能泄露给界面。
        throw new Error('华为服务请求失败，请检查网络后重试');
      }
      await HuaweiHttp.refreshSession(this.session, true);
      this.checkCancelled();
      return HuaweiHttp.json(API + path, {
        'oauth2Token': this.session.accessToken,
        'teamId': this.session.teamId, 'uid': this.session.userId, 'Content-Type': 'application/json'
      }, body);
    }
  }

  private async digest(value: string): Promise<string> {
    const md = cryptoFramework.createMd('SHA256');
    await md.update({ "data": new util.TextEncoder().encodeInto(value) });
    return Array.from((await md.digest()).data).map((byte: number) => byte.toString(16).padStart(2, '0')).join('');
  }

  async acknowledgeUncertainRequest(): Promise<void> {
    // 只能由用户核对云端后显式确认；只清本机待核对标记，不删除任何证书或私钥。
    const prefix = 'identity-' + await this.digest(this.session.userId + ':' + this.session.teamId);
    const pending = this.core.root + '/' + prefix + '.pending';
    if (fileIo.accessSync(pending)) fileIo.unlinkSync(pending);
  }

  private async certificateBytes(row: Record<string, Object>): Promise<ArrayBuffer> {
    // certObjectId 是文件对象标识，不是下载地址。有对象标识时先换取当前的
    // 签名链接，避免把证书列表中的旧链接/相对路径交给域名校验器。
    const objectId = row['certObjectId'];
    if (typeof objectId === 'string' && objectId.trim().length > 0 && objectId.length <= 4096) {
      const urls = await this.request('/amis/app-manage/v1/objects/url/reapply', { "sourceUrls": objectId });
      const items = urls['urlsInfo'] as Array<Record<string, Object>> | undefined;
      const url = downloadLink(items?.[0]?.['newUrl']);
      if (url.length === 0) throw new Error('华为未返回证书下载地址');
      this.checkCancelled();
      return HuaweiHttp.download(url);
    }
    // 兼容不含对象标识的直链响应，只取明确 URL，绝不把对象强转成文本。
    const directUrl = downloadLink(row['certDownloadUrl']) ||
      downloadLink(row['certificateDownloadUrl']) || downloadLink(row['certUrl']) ||
      downloadLink(row['certificateUrl']) || downloadLink(row['downloadUrl']) ||
      downloadLink(row['certFile']);
    if (directUrl.length > 0) return HuaweiHttp.download(directUrl);
    throw new Error('华为未返回证书下载地址');
  }

  private certificateExpiry(row: Record<string, Object>): number {
    return HuaweiHttp.epochMillis(row['expireTime'] ?? row['expirationTime'] ?? row['expiresAt'] ?? 0);
  }

  private certificateName(row: Record<string, Object>): string {
    const value = String(row['certName'] ?? row['certificateName'] ?? row['name'] ?? '').trim();
    return value.length > 0 && value.length <= 256 ? value : 'AGC 调试证书';
  }

  private async certificate(prefix: string, key: string, csr: string,
    selectedCertificateId: string = ''): Promise<Record<string, Object>> {
    const data = await this.request('/cps/harmony-cert-manage/v1/cert/list');
    const rows = data['certList'] as Array<Record<string, Object>> | undefined;
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('无法完整核对账号证书，已暂停申请');
    const cert = prefix + '.cer';
    const pending = this.core.root + '/' + prefix + '.pending';
    const candidates = rows.filter((row: Record<string, Object>) => Number(row['certType']) === 1);
    const selected = selectedCertificateId.length > 0
      ? candidates.find((row: Record<string, Object>) => String(row['id'] ?? '') === selectedCertificateId)
      : undefined;
    if (selectedCertificateId.length > 0 && !selected) throw new Error('所选 AGC 调试证书不存在或已被删除，请刷新列表');
    // 大账号必须手动选择，避免一次安装串行下载上百份材料。
    if (!selected && candidates.length > 20) throw new Error('账号调试证书较多，请先选择调试证书');
    const ordered = selected ? [selected] : candidates;
    for (const row of ordered) {
      const expiry = this.certificateExpiry(row);
      if (expiry > 0 && expiry <= Date.now()) {
        if (selected) throw new Error('所选 AGC 调试证书已过期，请刷新列表后重新选择');
        continue;
      }
      // 任意证书下载失败时直接停止；“没核对上”不能当作“没有匹配证书”。
      const bytes = await this.certificateBytes(row);
      this.core.writeMaterial(prefix + '-probe.cer', bytes);
      try {
        const check = await this.core.run('certificate', { "key": key, "certificate": prefix + '-probe.cer' });
        if (check['matches'] !== true) {
          if (selected) throw new Error('所选 AGC 调试证书与本机私钥不匹配，请选择其他证书或改用自动匹配');
          continue;
        }
        this.core.writeMaterial(cert, bytes);
        if (fileIo.accessSync(pending)) fileIo.unlinkSync(pending);
        return row;
      } finally {
        this.core.removeMaterial(prefix + '-probe.cer');
      }
    }
    if (fileIo.accessSync(pending)) throw new Error('上次证书申请结果尚未确认，请在华为开发者平台核对后再试');
    this.checkCancelled();
    // 提交前记录不确定状态。超时后不盲目重试，下一次先查列表找同一私钥的证书。
    this.core.writeMaterial(prefix + '.pending', new util.TextEncoder().encodeInto('pending').buffer as ArrayBuffer);
    let created: Record<string, Object>;
    try {
      created = await this.request('/cps/harmony-cert-manage/v1/cert/add',
        { "csr": csr, "certName": 'rCoding-' + prefix.substring(9, 25), "certType": 1 });
    } catch (error) {
      // 只有服务明确拒绝申请，才允许下一次重试；网络超时仍保留待核对标记。
      if (error instanceof HuaweiApiRejection) fileIo.unlinkSync(pending);
      throw error as Error;
    }
    const row = created['harmonyCert'] as Record<string, Object> | undefined;
    if (!row) throw new Error('华为未返回证书，已保留本机私钥，请稍后核对申请结果');
    cloudId(row['id']);
    const bytes = await this.certificateBytes(row);
    this.core.writeMaterial(cert, bytes);
    const check = await this.core.run('certificate', { "key": key, "certificate": cert });
    if (check['matches'] !== true) throw new Error('华为证书与本机私钥不匹配，已暂停安装');
    fileIo.unlinkSync(pending);
    return row;
  }

  /** 返回可展示的 AGC 调试证书摘要，不把签名下载地址或账号凭据交给 Flutter。 */
  async listDebugCertificates(): Promise<DebugCertificateSummary[]> {
    const data = await this.request('/cps/harmony-cert-manage/v1/cert/list');
    const rows = data['certList'] as Array<Record<string, Object>> | undefined;
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('无法完整读取 AGC 调试证书列表');
    const now = Date.now();
    return rows.filter((row: Record<string, Object>) => Number(row['certType']) === 1).map(
      (row: Record<string, Object>): DebugCertificateSummary => {
        const expireTime = this.certificateExpiry(row);
        return {
          id: cloudId(row['id']), name: this.certificateName(row), expireTime,
          expired: expireTime > 0 && expireTime <= now
        };
      });
  }

  /**
   * 删除指定的 AGC 调试证书。
   *
   * 删除前重新核对证书列表，只允许删除 certType=1 的调试证书，避免
   * Flutter 通道被误调用时把发布证书或其他类型证书一并删除。
   */
  async deleteDebugCertificate(id: string): Promise<void> {
    // Provisioning API 的 certIds 单项上限为 32 个字符，先在本地拒绝越界值。
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('请选择有效的 AGC 调试证书');
    const data = await this.request('/cps/harmony-cert-manage/v1/cert/list');
    const rows = data['certList'] as Array<Record<string, Object>> | undefined;
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('无法完整核对 AGC 调试证书列表，已停止删除');
    const row = rows.find((item: Record<string, Object>) =>
      Number(item['certType']) === 1 && cloudId(item['id']) === id);
    if (!row) throw new Error('所选 AGC 调试证书不存在，请刷新列表');
    this.checkCancelled();
    // 华为删除接口接受数组，即使本次只删除一张也不能改成批量传入未确认的 ID。
    await this.request('/publish/v2/cert/delete', { "certIds": [id] });
    this.checkCancelled();
  }

  /** 选择前先验证证书与本机已有私钥配对，避免界面显示可用但安装才失败。 */
  async validateDebugCertificate(id: string): Promise<DebugCertificateSummary> {
    const rowData = await this.request('/cps/harmony-cert-manage/v1/cert/list');
    this.checkCancelled();
    const rows = rowData['certList'] as Array<Record<string, Object>> | undefined;
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('无法完整读取 AGC 调试证书列表');
    const row = rows.find((item: Record<string, Object>) =>
      Number(item['certType']) === 1 && cloudId(item['id']) === id);
    if (!row) throw new Error('所选 AGC 调试证书不存在，请刷新列表');
    const expiry = this.certificateExpiry(row);
    if (expiry > 0 && expiry <= Date.now()) throw new Error('所选 AGC 调试证书已过期，请刷新列表后重新选择');
    const prefix = 'identity-' + await this.digest(this.session.userId + ':' + this.session.teamId);
    const key = prefix + '.pem';
    if (!fileIo.accessSync(this.core.root + '/' + key)) {
      throw new Error('本机还没有配对私钥，请先使用自动匹配/申请完成一次安装');
    }
    const bytes = await this.certificateBytes(row);
    this.checkCancelled();
    const probe = prefix + '-selection-probe.cer';
    this.core.writeMaterial(probe, bytes);
    try {
      const result = await this.core.run('certificate', { "key": key, "certificate": probe });
      if (result['matches'] !== true) {
        throw new Error('所选 AGC 调试证书与本机私钥不匹配，请选择其他证书或改用自动匹配');
      }
      this.checkCancelled();
      return { id: cloudId(row['id']), name: this.certificateName(row), expireTime: expiry, expired: false };
    } finally {
      this.core.removeMaterial(probe);
    }
  }

  private async deviceId(udid: string): Promise<string> {
    // 分页查找最多 1000 台设备，不能因首屏没找到就重复登记。
    for (let attempt = 0; attempt < 2; attempt++) {
      for (let page = 1; page <= 10; page++) {
        const data = await this.request('/cps/device-manage/v1/device/list?start=' + page + '&pageSize=100&encodeFlag=0');
        const rows = data['list'] as Array<Record<string, Object>> | undefined;
        if (!Array.isArray(rows) || rows.length > 100) throw new Error('设备列表不完整，已暂停登记');
        const found = rows.find((row: Record<string, Object>) => row['udid'] === udid);
        if (found) return cloudId(found['id']);
        if (rows.length < 100) break;
        if (page === 10) throw new Error('开发者账号设备过多，无法完整核对');
      }
      if (attempt === 0) await this.request('/cps/device-manage/v1/device/add',
        { "udid": udid, "deviceName": 'rCoding-' + udid.substring(0, 8), "deviceType": 4 });
    }
    throw new Error('设备登记尚未生效，请稍后重试');
  }

  async prepare(info: Record<string, Object>, udid: string,
    selectedCertificateId: string = ''): Promise<SigningFiles> {
    const bundle = String(info['bundleName'] ?? '');
    if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(bundle) || !/^[A-Fa-f0-9]{40,128}$/.test(udid)) throw new Error('应用或设备标识无效');
    const prefix = 'identity-' + await this.digest(this.session.userId + ':' + this.session.teamId);
    const files = new SigningFiles();
    files.key = prefix + '.pem'; files.certificate = prefix + '.cer';
    const identity = await this.core.run('identity', { "key": files.key });
    const certificate = await this.certificate(prefix, files.key, String(identity['csr']), selectedCertificateId);
    const id = cloudId(certificate['id']);
    const permissions = info['permissions'] as string[] ?? [];
    const acls = permissions.filter((name: string) => ACL_PERMISSIONS.includes(name)).sort();
    files.profile = 'profile-' + await this.digest(prefix + ':' + bundle + ':' + id + ':' + udid + ':' + acls.join(',')) + '.p7b';
    if (fileIo.accessSync(this.core.root + '/' + files.profile)) {
      try {
        const profile = await this.core.run('profile', { "profile": files.profile, "certificate": files.certificate });
        if (validDeviceProfile(profile, bundle, udid, acls)) return files;
      } catch (_) { /* 缓存损坏或已到期：保留私钥，重新申请当前设备授权。 */ }
    }
    const device = await this.deviceId(udid);
    const created = await this.request('/cps/provision-manage/v1/ide/test/provision/add', {
      "provisionName": ('rCoding-' + bundle).substring(0, 64), "certList": [id], "deviceList": [device],
      "aclPermissionList": acls, "packageName": bundle
    });
    const provision = created['provisionInfo'] as Record<string, Object> | undefined;
    const ret = created['ret'] as Record<string, Object> | undefined;
    // 兼容已经接入的两种 Profile 返回结构，不把缺字段误报为域名不受信。
    const url = downloadLink(provision?.['provisionDownloadUrl']) ||
      downloadLink(provision?.['provisionFileUrl']) ||
      downloadLink(created['provisionDownloadUrl']) || downloadLink(created['provisionFileUrl']) ||
      downloadLink(ret?.['provisionDownloadUrl']) || downloadLink(ret?.['downloadUrl']);
    if (url.length === 0) throw new Error('华为未返回 Profile 下载地址');
    this.core.writeMaterial(files.profile, await HuaweiHttp.download(url));
    const profile = await this.core.run('profile', { "profile": files.profile, "certificate": files.certificate });
    if (!validDeviceProfile(profile, bundle, udid, acls)) throw new Error('华为返回的 Profile 与当前应用、设备或权限不匹配');
    return files;
  }
}
