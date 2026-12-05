import { common, bundleManager } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import {
  AbilityAware, AbilityPluginBinding, FlutterPlugin, FlutterPluginBinding,
  MethodCall, MethodCallHandler, MethodChannel, MethodResult
} from '@ohos/flutter_ohos';
import { NativeInstallCore } from '../install/NativeInstallCore';
import { HuaweiAuthorization } from '../install/HuaweiAuthorization';
import { HuaweiApiRejection, HuaweiHttp, HuaweiSession } from '../install/HuaweiHttp';
import { HuaweiSigning } from '../install/HuaweiSigning';
import { HarmonySelfUpdateConfirmation } from '../install/HarmonySelfUpdateConfirmation';
import RcodexBackgroundGuardController from './RcodexBackgroundGuardController';

export default class RcodexHarmonyInstallPlugin implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private context: common.UIAbilityContext | null = null;
  private channel: MethodChannel | null = null;
  private core: NativeInstallCore | null = null;
  private account: HuaweiSession | undefined;
  private authorization: HuaweiAuthorization = new HuaweiAuthorization();
  private busy: boolean = false;
  private cancelled: boolean = false;
  private phase: string = 'idle';
  private udid: string = '';
  private port: number = 0;
  private message: string = '';
  private selectedCertificateId: string = '';
  private selectedCertificateName: string = '';
  private selectedCertificateExpiresAt: number = 0;
  private persistedSession: string = '';
  private readonly selfUpdateConfirmation = new HarmonySelfUpdateConfirmation();
  private readonly background = RcodexBackgroundGuardController.getInstance();
  private static readonly sessionFile = 'huawei-session.json';
  private static readonly settingsFile = 'harmony-install-settings.json';

  getUniqueClassName(): string { return 'RcodexHarmonyInstallPlugin'; }
  onAttachedToEngine(binding: FlutterPluginBinding): void {
    this.channel = new MethodChannel(binding.getBinaryMessenger(), 'rcodex/harmony_install');
    this.channel.setMethodCallHandler(this);
  }
  onDetachedFromEngine(_binding: FlutterPluginBinding): void {
    this.selfUpdateConfirmation.cancel();
    this.authorization.cancel();
    this.channel?.setMethodCallHandler(null); this.channel = null;
  }
  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.context = binding.getAbility().context;
    this.background.attachContext(this.context);
    this.core = new NativeInstallCore(this.context);
    this.restorePersistentState();
    this.restoreLastInstall();
  }
  onDetachedFromAbility(): void {
    this.context = null; this.authorization.cancel(); this.selfUpdateConfirmation.cancel();
  }

  private state(): string {
    // 令牌、完整 UDID、私钥路径不经过 Flutter 通道，也不写日志。
    return JSON.stringify({ "busy": this.busy, "phase": this.phase, "message": this.message,
      "account": this.account?.displayName ?? '', "accountId": this.account ? this.account.userId.slice(-6) : '',
      "connected": this.udid.length > 0, "port": this.port,
      "selfUpdateRequestId": this.selfUpdateConfirmation.requestId,
      "certificateId": this.selectedCertificateId, "certificateName": this.selectedCertificateName,
      "certificateExpiresAt": this.selectedCertificateExpiresAt });
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    if (call.method === 'state') { result.success(this.state()); return; }
    if (call.method === 'confirmSelfUpdate') {
      try {
        this.selfUpdateConfirmation.respond(Number(call.argument('requestId')), call.argument('confirmed') === true);
        result.success(this.state());
      } catch (_) { result.error('expired', '应用更新确认已失效，请重新安装', null); }
      return;
    }
    if (call.method === 'cancel') {
      if (this.phase === 'installing') { result.error('installing', '安装已提交给系统，无法中途撤销', null); return; }
      this.cancelled = true; this.phase = 'cancelling'; this.authorization.cancel();
      this.selfUpdateConfirmation.cancel(); result.success(true); return;
    }
    if (this.busy) { result.error('busy', '已有授权或安装任务正在进行', null); return; }
    this.perform(call, result);
  }

  private checkCancelled(): void { if (this.cancelled) throw new Error('操作已取消'); }

  private requestedPort(call: MethodCall): number {
    const value: number | null | undefined = call.argument('port');
    const port = value === undefined || value === null ? this.port : Number(value);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('请输入有效的无线调试端口');
    return port;
  }

  private async connectLocal(port: number, reuse: boolean): Promise<void> {
    if (!this.core) throw new Error('应用尚未准备好');
    if (reuse && this.port === port && this.udid.length > 0) {
      let current = '';
      try {
        const device = await this.core.run('udid');
        current = String(device['udid'] ?? '');
      } catch (_) { /* 连接可能已被系统回收；下面只尝试重新连接一次。 */ }
      this.checkCancelled();
      if (current === this.udid) return;
    }
    this.udid = '';
    const device = await this.core.run('connect', { "port": port });
    this.checkCancelled();
    const udid = String(device['udid'] ?? '');
    if (udid.length === 0) throw new Error('无法读取本机设备标识，请重新连接');
    this.udid = udid;
    // 同一端口前台恢复不重复 fsync；只有成功连接的新端口才更新原生配置。
    if (this.port !== port) this.persistPort(port);
  }

  private async perform(call: MethodCall, result: MethodResult): Promise<void> {
    if (!this.context || !this.core) { result.error('unavailable', '应用尚未准备好', null); return; }
    const previousPhase = this.phase;
    const previousMessage = this.message;
    this.busy = true; this.cancelled = false; this.message = '';
    let lease = false;
    let connectionSucceeded = false;
    let input = ''; let output = '';
    const started = Date.now();
    try {
      switch (call.method) {
        case 'login': {
          this.phase = 'authorizing';
          lease = await this.background.acquireDataTransferLease();
          const account = await this.authorization.login(this.context);
          this.checkCancelled(); this.account = account; this.restoreSelectedCertificate();
          this.persistSession(account); this.persistSettings(); this.phase = 'idle';
          break;
        }
        case 'logout':
          this.account = undefined; this.clearSelectedCertificate();
          this.persistedSession = '';
          this.core.removeMaterial(RcodexHarmonyInstallPlugin.sessionFile); this.persistSettings(); this.phase = 'idle';
          break;
        case 'listCertificates': {
          if (!this.account) throw new Error('请先授权华为开发者账号');
          const certificates = await new HuaweiSigning(this.account, this.core,
            () => this.checkCancelled()).listDebugCertificates();
          this.checkCancelled(); this.phase = 'idle';
          result.success(JSON.stringify({ "certificates": certificates,
            "selectedCertificateId": this.selectedCertificateId })); return;
        }
        case 'selectCertificate': {
          if (!this.account) throw new Error('请先授权华为开发者账号');
          const id = String(call.argument('id') ?? '').trim();
          // 空 ID 表示恢复“自动匹配/申请”，不能偷偷选列表第一张证书。
          if (id.length === 0) {
            this.clearSelectedCertificate();
          } else {
            const selected = await new HuaweiSigning(this.account, this.core,
              () => this.checkCancelled()).validateDebugCertificate(id);
            this.selectedCertificateId = selected.id;
            this.selectedCertificateName = selected.name;
            this.selectedCertificateExpiresAt = selected.expireTime;
          }
          this.persistSettings(); this.phase = 'idle';
          break;
        }
        case 'deleteCertificate': {
          if (!this.account) throw new Error('请先授权华为开发者账号');
          const id = String(call.argument('id') ?? '').trim();
          if (id.length === 0) throw new Error('请选择要删除的 AGC 调试证书');
          await new HuaweiSigning(this.account, this.core,
            () => this.checkCancelled()).deleteDebugCertificate(id);
          // 只有云端删除成功后才清理当前选择；本机私钥和证书缓存保留，
          // 便于用户随后申请/复用新的调试证书。
          if (this.selectedCertificateId === id) this.clearSelectedCertificate();
          this.persistSettings(); this.phase = 'idle';
          break;
        }
        case 'acknowledgeCertificateRequest':
          if (!this.account || call.argument('confirmed') !== true) throw new Error('请先核对华为平台上的证书申请结果');
          await new HuaweiSigning(this.account, this.core).acknowledgeUncertainRequest();
          this.phase = 'idle'; this.message = '已记录核对结果，再次安装时将重新检查云端证书';
          break;
        case 'connect':
        case 'ensureConnected': {
          this.phase = 'connecting';
          await this.connectLocal(this.requestedPort(call), call.method === 'ensureConnected');
          connectionSucceeded = true;
          // 被动恢复连接不能抹掉自更新完成或待核对的安装结果。
          const preserveResult = call.method === 'ensureConnected' &&
            (previousPhase === 'success' || previousPhase === 'interrupted');
          this.phase = preserveResult ? previousPhase : 'idle';
          this.message = preserveResult ? previousMessage : '';
          break;
        }
        case 'disconnect':
          await this.core.run('disconnect'); this.udid = ''; this.phase = 'idle'; break;
        case 'inspect': {
          input = await this.core.importPackage(String(call.argument('path') ?? ''), String(call.argument('extension') ?? ''));
          this.phase = 'checking';
          const info = await this.core.run('inspect', { "input": input });
          this.checkCancelled(); this.phase = 'idle';
          result.success(JSON.stringify(info)); return;
        }
        case 'install': {
          if (call.argument('confirmed') !== true) throw new Error('请先确认安装与账号授权用途');
          const port = this.requestedPort(call);
          const resign = call.argument('resign') === true;
          if (resign && !this.account) throw new Error('请先授权华为开发者账号');
          lease = await this.background.acquireDataTransferLease();
          this.phase = 'checking';
          input = await this.core.importPackage(String(call.argument('path') ?? ''), String(call.argument('extension') ?? ''));
          const info = await this.core.run('inspect', { "input": input });
          this.checkCancelled();
          this.phase = 'connecting';
          await this.connectLocal(port, true);
          let target = input;
          if (resign) {
            this.phase = 'certificate';
            const files = await new HuaweiSigning(this.account as HuaweiSession, this.core,
              () => this.checkCancelled()).prepare(info, this.udid, this.selectedCertificateId);
            this.checkCancelled(); this.phase = 'signing';
            output = input.replace(/\.(hap|app)$/, '-signed.$1');
            await this.core.run('sign', { "input": input, "output": output, "key": files.key,
              "certificate": files.certificate, "profile": files.profile, "udid": this.udid });
            target = output;
          }
          this.checkCancelled(); this.phase = 'verifying';
          await this.core.run('verify', { "input": target }); this.checkCancelled();
          const self = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
          if (info['bundleName'] === self.name) {
            // 用包名而不是文件名判断自身更新；等待确认期间不写安装日志、不提交系统安装。
            this.phase = 'awaitingSelfUpdate';
            if (!await this.selfUpdateConfirmation.wait()) {
              this.cancelled = true;
              throw new Error('已取消更新');
            }
            this.checkCancelled();
            // 用户可能等待较久，提交前再次探测连接，失效时最多重连一次。
            await this.connectLocal(port, true);
          }
          const journal: Record<string, Object> = { "bundleName": info['bundleName'], "versionCode": info['versionCode'],
            "phase": 'installing', "createdAt": Date.now() };
          this.core.writeMaterial('last-install.json', new util.TextEncoder().encodeInto(JSON.stringify(journal)).buffer as ArrayBuffer);
          this.phase = 'installing';
          await this.core.run('install', { "input": target, "udid": this.udid });
          this.phase = 'success'; this.message = '已安装并核对应用版本';
          journal['phase'] = 'success';
          this.core.writeMaterial('last-install.json', new util.TextEncoder().encodeInto(JSON.stringify(journal)).buffer as ArrayBuffer);
          break;
        }
        default: result.notImplemented(); return;
      }
      result.success(this.state());
    } catch (error) {
      // 只有明确的 401/会话失效才清掉凭据；权限不足、额度或限流错误不能让用户重新登录。
      if (error instanceof HuaweiApiRejection && error.sessionExpired) {
        this.account = undefined;
        this.persistedSession = '';
        this.clearSelectedCertificate();
        if (this.core) this.core.removeMaterial(RcodexHarmonyInstallPlugin.sessionFile);
        this.persistSettings();
      }
      this.phase = this.cancelled ? 'cancelled' : 'failed';
      this.message = String(error).replace(/^Error: /, '');
      result.error(this.phase, this.message, null);
    } finally {
      try { if (input.length > 0) this.core.removePackage(input); } catch (_) {}
      try { if (output.length > 0) this.core.removePackage(output); } catch (_) {}
      // 列表、选择和授权操作不应断开用户已经建立的无线调试连接。
      if (call.method === 'install' || ((call.method === 'connect' || call.method === 'ensureConnected') &&
        !connectionSucceeded)) {
        try { await this.core.run('disconnect'); } catch (_) {}
        this.udid = '';
      }
      try { if (lease) await this.background.releaseDataTransferLease(); } catch (_) {}
      if (this.account) this.persistSession(this.account);
      this.busy = false;
      console.info('HarmonyInstall operation=' + call.method + ' phase=' + this.phase + ' elapsedMs=' + (Date.now() - started));
    }
  }

  private persistSession(session: HuaweiSession): void {
    if (!this.core || session.accessToken.length < 16 || session.jwtToken.length < 16) return;
    try {
      const value = JSON.stringify({
        accessToken: session.accessToken, jwtToken: session.jwtToken,
        userId: session.userId, teamId: session.teamId, displayName: session.displayName,
        accessTokenExpiresAt: session.accessTokenExpiresAt, lastRefreshAt: session.lastRefreshAt
      });
      // 只在令牌/元数据变化时同步落盘，避免刷新列表和普通状态操作反复 fsync。
      if (value === this.persistedSession) return;
      this.core.writeMaterial(RcodexHarmonyInstallPlugin.sessionFile,
        new util.TextEncoder().encodeInto(value).buffer as ArrayBuffer);
      this.persistedSession = value;
    } catch (_) {
      console.warn('HarmonyInstall session persistence unavailable');
    }
  }

  private persistSettings(): void {
    if (!this.core) return;
    try {
      this.core.writeMaterial(RcodexHarmonyInstallPlugin.settingsFile,
        new util.TextEncoder().encodeInto(JSON.stringify({ port: this.port,
          certificateId: this.selectedCertificateId,
          certificateName: this.selectedCertificateName,
          certificateExpiresAt: this.selectedCertificateExpiresAt,
          certificateAccountId: this.account?.userId ?? '',
          certificateTeamId: this.account?.teamId ?? '' })).buffer as ArrayBuffer);
    } catch (_) {
      console.warn('HarmonyInstall port persistence unavailable');
    }
  }

  private persistPort(port: number): void {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
    this.port = port; this.persistSettings();
  }

  private clearSelectedCertificate(): void {
    this.selectedCertificateId = ''; this.selectedCertificateName = ''; this.selectedCertificateExpiresAt = 0;
  }

  private restoreSelectedCertificate(): void {
    if (!this.account || !this.core) return;
    try {
      const rawSettings = this.core.readTextMaterial(RcodexHarmonyInstallPlugin.settingsFile, 4096);
      if (!rawSettings) return;
      const data = JSON.parse(rawSettings) as Record<string, Object>;
      if (String(data['certificateAccountId'] ?? '') !== this.account.userId ||
        String(data['certificateTeamId'] ?? '') !== this.account.teamId) {
        this.clearSelectedCertificate(); return;
      }
      const id = String(data['certificateId'] ?? '');
      const name = String(data['certificateName'] ?? '');
      const expiresAt = Number(data['certificateExpiresAt'] ?? 0);
      if ((id.length > 0 && !/^[A-Za-z0-9_-]{1,64}$/.test(id)) || name.length > 256 ||
        !Number.isFinite(expiresAt) || expiresAt < 0) {
        this.clearSelectedCertificate(); return;
      }
      this.selectedCertificateId = id;
      this.selectedCertificateName = name;
      this.selectedCertificateExpiresAt = expiresAt;
    } catch (_) { this.clearSelectedCertificate(); }
  }

  private restorePersistentState(): void {
    if (!this.core) return;
    try {
      const rawSession = this.core.readTextMaterial(RcodexHarmonyInstallPlugin.sessionFile, 65536);
      if (rawSession) {
        const data = JSON.parse(rawSession) as Record<string, Object>;
        const accessToken = String(data['accessToken'] ?? '');
        const jwtToken = String(data['jwtToken'] ?? '');
        const userId = String(data['userId'] ?? '');
        const teamId = String(data['teamId'] ?? '');
        const displayName = String(data['displayName'] ?? '华为开发者');
        if (/^\S{16,16384}$/.test(accessToken) && /^\S{16,16384}$/.test(jwtToken) &&
          /^[A-Za-z0-9_-]{1,128}$/.test(userId) && /^[A-Za-z0-9_-]{1,128}$/.test(teamId) &&
          displayName.length <= 256) {
          this.account = new HuaweiSession();
          this.account.accessToken = accessToken; this.account.jwtToken = jwtToken;
          this.account.userId = userId; this.account.teamId = teamId; this.account.displayName = displayName;
          this.account.accessTokenExpiresAt = HuaweiHttp.epochMillis(data['accessTokenExpiresAt']);
          // 进程重启后不能信任旧 accessToken 的剩余时间；第一次云端操作前强制用
          // jwtToken 做一次 refresh=true 核验，避免把短期令牌误当成长期登录态。
          this.account.lastRefreshAt = 0;
        } else {
          this.core.removeMaterial(RcodexHarmonyInstallPlugin.sessionFile);
        }
      }
    } catch (_) {
      this.account = undefined;
      this.core.removeMaterial(RcodexHarmonyInstallPlugin.sessionFile);
    }
    // 与账号文件分开处理：设置损坏或读取失败都不能清除可续期的凭据。
    try {
      const rawSettings = this.core.readTextMaterial(RcodexHarmonyInstallPlugin.settingsFile, 4096);
      if (rawSettings) {
        const data = JSON.parse(rawSettings) as Record<string, Object>;
        const savedPort = Number(data['port'] ?? 0);
        if (Number.isInteger(savedPort) && savedPort >= 1024 && savedPort <= 65535) this.port = savedPort;
      }
    } catch (_) {
      this.port = 0;
    }
    this.restoreSelectedCertificate();
  }

  private restoreLastInstall(): void {
    if (!this.core) return;
    const path = this.core.root + '/last-install.json';
    try {
      if (!fileIo.accessSync(path) || fileIo.statSync(path).size > 8192) return;
      const last = JSON.parse(fileIo.readTextSync(path)) as Record<string, Object>;
      if (last['phase'] !== 'installing') return;
      const self = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
      if (last['bundleName'] === self.name && Number(last['versionCode']) === self.versionCode) {
        this.phase = 'success'; this.message = '应用更新完成';
      } else { this.phase = 'interrupted'; this.message = '上次安装未能确认结果，请检查设备上的应用后再试'; }
    } catch (_) { this.phase = 'interrupted'; this.message = '上次安装结果待确认'; }
  }
}
