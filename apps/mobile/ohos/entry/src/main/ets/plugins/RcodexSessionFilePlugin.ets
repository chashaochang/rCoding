import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import {
  AbilityAware,
  AbilityPluginBinding,
  FlutterPlugin,
  FlutterPluginBinding,
  MethodCall,
  MethodCallHandler,
  MethodChannel,
  MethodResult,
} from '@ohos/flutter_ohos';
import RcodexBackgroundGuardController from './RcodexBackgroundGuardController';
import RcodexDownloadNotificationService from './RcodexDownloadNotificationService';

const CHANNEL_NAME = 'rcodex/session_file';
const TAG = 'RcodexSessionFilePlugin';
const MAX_FILE_NAME_LENGTH = 160;

export default class RcodexSessionFilePlugin
  implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel: MethodChannel | null = null;
  private abilityContext: common.UIAbilityContext | null = null;
  private saving: boolean = false;
  private readonly downloadNotifications = new RcodexDownloadNotificationService();
  private readonly downloadLeases = new Map<string, boolean>();
  private readonly backgroundController =
    RcodexBackgroundGuardController.getInstance();

  getUniqueClassName(): string {
    return TAG;
  }

  onAttachedToEngine(binding: FlutterPluginBinding): void {
    this.channel = new MethodChannel(
      binding.getBinaryMessenger(),
      CHANNEL_NAME,
    );
    this.channel.setMethodCallHandler(this);
  }

  onDetachedFromEngine(_binding: FlutterPluginBinding): void {
    this.downloadLeases.forEach((_active: boolean, taskId: string) => {
      this.endDownload(taskId, 'cancelled').catch(() => {});
    });
    if (this.channel != null) {
      this.channel.setMethodCallHandler(null);
      this.channel = null;
    }
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.abilityContext = binding.getAbility().context;
    this.backgroundController.attachContext(this.abilityContext);
    this.downloadNotifications.attachContext(this.abilityContext);
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'saveFile':
        this.saveFile(call, result);
        break;
      case 'beginBackgroundDownload':
        this.beginDownload(call)
          .then((active: boolean) => result.success(active))
          .catch((error: Object) => {
            this.replyError(
              result,
              'background_download_failed',
              error,
              '无法启动后台下载。',
            );
          });
        break;
      case 'updateBackgroundDownload':
        this.downloadNotifications.update(
          this.stringArgument(call, 'taskId'),
          this.numberArgument(call, 'received'),
          this.numberArgument(call, 'total'),
          this.numberArgument(call, 'bytesPerSecond'),
        ).then(() => result.success(true));
        break;
      case 'endBackgroundDownload':
        this.endDownload(
          this.stringArgument(call, 'taskId'),
          this.stringArgument(call, 'outcome'),
        )
          .then(() => result.success(true))
          .catch((error: Object) => {
            this.replyError(
              result,
              'background_download_failed',
              error,
              '无法结束后台下载。',
            );
          });
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private async beginDownload(call: MethodCall): Promise<boolean> {
    const taskId = this.stringArgument(call, 'taskId');
    if (taskId.length === 0) return false;
    const existing = this.downloadLeases.get(taskId);
    if (existing !== undefined) return existing;
    const active = await this.backgroundController.acquireDataTransferLease();
    this.downloadLeases.set(taskId, active);
    await this.downloadNotifications.begin(taskId, this.stringArgument(call, 'fileName'));
    return active;
  }

  private async endDownload(taskId: string, outcome: string): Promise<void> {
    const active = this.downloadLeases.get(taskId);
    if (active === undefined) return;
    this.downloadLeases.delete(taskId);
    try {
      await this.downloadNotifications.finish(taskId, outcome);
    } finally {
      // 不以普通通知权限推断保活状态，只释放该下载实际取得的租约。
      if (active) await this.backgroundController.releaseDataTransferLease();
    }
  }

  private numberArgument(call: MethodCall, key: string): number {
    const value: number = call.argument(key);
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  private saveFile(call: MethodCall, result: MethodResult): void {
    if (this.saving) {
      result.error('save_busy', '请先完成当前文件保存。', null);
      return;
    }
    this.saving = true;
    this.saveFileAsync(call, result);
  }

  private async saveFileAsync(
    call: MethodCall,
    result: MethodResult,
  ): Promise<void> {
    try {
      const context = this.requireAbilityContext();
      const sourcePath = this.stringArgument(call, 'path').trim();
      const sourceSize = this.validateSource(context, sourcePath);
      if (sourceSize == null) {
        result.error('invalid_path', '下载文件不可用。', null);
        return;
      }

      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [
        this.normalizeFileName(
          this.stringArgument(call, 'fileName'),
          sourcePath,
        ),
      ];
      const selectedUris = await new picker.DocumentViewPicker(context).save(
        options,
      );
      if (selectedUris.length === 0) {
        result.success(false);
        return;
      }
      if (selectedUris.length !== 1) {
        result.error('save_failed', '系统返回了无效的保存位置。', null);
        return;
      }

      await this.copyToTarget(sourcePath, sourceSize, selectedUris[0]);
      result.success(true);
    } catch (error) {
      this.replyError(result, 'save_failed', error, '保存文件失败。');
    } finally {
      this.saving = false;
    }
  }

  private validateSource(
    context: common.UIAbilityContext,
    sourcePath: string,
  ): number | null {
    if (sourcePath.length === 0 || sourcePath.includes('\\')) {
      return null;
    }
    const trustedRoots = [context.cacheDir, context.tempDir, context.filesDir];
    let relativePath = '';
    const trusted = trustedRoots.some((root) => {
      const prefix = `${root}/`;
      if (!sourcePath.startsWith(prefix)) {
        return false;
      }
      relativePath = sourcePath.substring(prefix.length);
      return true;
    });
    if (!trusted || relativePath.length === 0) {
      return null;
    }
    const segments = relativePath.split('/');
    if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
      return null;
    }

    try {
      const stat = fs.lstatSync(sourcePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return null;
      }
      return stat.size;
    } catch (_error) {
      return null;
    }
  }

  private normalizeFileName(rawName: string, sourcePath: string): string {
    let name = rawName.trim();
    if (name.length === 0) {
      name = sourcePath.substring(sourcePath.lastIndexOf('/') + 1).trim();
    }
    name = name
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/[\u0000-\u001f]/g, '_');
    if (name.length === 0 || name === '.' || name === '..') {
      name = 'download';
    }
    return name.substring(0, Math.min(name.length, MAX_FILE_NAME_LENGTH));
  }

  private async copyToTarget(
    sourcePath: string,
    sourceSize: number,
    targetUri: string,
  ): Promise<void> {
    let target: fs.File | null = null;
    let failure: Error | null = null;
    try {
      target = await fs.open(
        targetUri,
        fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC,
      );
      // 系统直接按文件路径复制，避免大文件经 ArkTS 或 MethodChannel 整体载入内存。
      await fs.copyFile(sourcePath, target.fd);
      await fs.fsync(target.fd);
      const targetStat = await fs.stat(target.fd);
      if (targetStat.size !== sourceSize) {
        throw new Error('文件未完整写入保存位置');
      }
    } catch (error) {
      failure = error as Error;
    }

    if (target != null) {
      try {
        await fs.close(target);
      } catch (error) {
        if (failure == null) {
          failure = error as Error;
        }
      }
    }

    if (failure != null) {
      await this.removeIncompleteTarget(targetUri);
      throw failure;
    }
  }

  private async removeIncompleteTarget(targetUri: string): Promise<void> {
    try {
      await fs.unlink(targetUri);
    } catch (_error) {
      // 保存错误优先回传原始原因；残缺文件清理失败不覆盖它。
    }
  }

  private requireAbilityContext(): common.UIAbilityContext {
    if (this.abilityContext == null) {
      throw new Error('UIAbilityContext 未就绪');
    }
    return this.abilityContext;
  }

  private stringArgument(call: MethodCall, key: string): string {
    try {
      const value: string = call.argument(key);
      return value ?? '';
    } catch (_) {
      return '';
    }
  }

  private replyError(
    result: MethodResult,
    code: string,
    error: Object,
    fallbackMessage: string,
  ): void {
    const businessError = error as BusinessError;
    result.error(
      code,
      businessError.message ?? fallbackMessage,
      businessError.code ?? null,
    );
  }
}
