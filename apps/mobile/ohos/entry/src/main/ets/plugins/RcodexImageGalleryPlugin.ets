import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs, fileUri } from '@kit.CoreFileKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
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

const CHANNEL_NAME = 'rcodex/image_gallery';
const TAG = 'RcodexImageGalleryPlugin';
const CACHE_DIRECTORY_NAME = 'image-save';
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_TITLE_LENGTH = 120;

interface NormalizedImageMetadata {
  title: string;
  extension: string;
}

export default class RcodexImageGalleryPlugin
  implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private channel: MethodChannel | null = null;
  private abilityContext: common.UIAbilityContext | null = null;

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
    if (this.channel != null) {
      this.channel.setMethodCallHandler(null);
      this.channel = null;
    }
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.abilityContext = binding.getAbility().context;
  }

  onDetachedFromAbility(): void {
    this.abilityContext = null;
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'getSaveCacheDirectory':
        this.getSaveCacheDirectory(result);
        break;
      case 'saveImage':
        this.saveImage(call, result);
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private getSaveCacheDirectory(result: MethodResult): void {
    try {
      result.success(this.ensureCacheDirectory());
    } catch (error) {
      this.replyError(
        result,
        'cache_directory_unavailable',
        error,
        '无法准备图片保存缓存目录',
      );
    }
  }

  private saveImage(call: MethodCall, result: MethodResult): void {
    this.saveImageAsync(call, result);
  }

  private async saveImageAsync(
    call: MethodCall,
    result: MethodResult,
  ): Promise<void> {
    const rawPath = this.stringArgument(call, 'path').trim();
    const metadata = this.normalizeMetadata(
      this.stringArgument(call, 'mimeType'),
      this.stringArgument(call, 'fileName'),
    );
    if (metadata == null) {
      result.error('invalid_image', '不支持的图片类型', null);
      return;
    }

    const sourcePath = this.validateSource(rawPath, result);
    if (sourcePath == null) {
      return;
    }

    try {
      const context = this.requireAbilityContext();
      const sourceUri = fileUri.getUriFromPath(sourcePath);
      const config: photoAccessHelper.PhotoCreationConfig = {
        title: metadata.title,
        fileNameExtension: metadata.extension,
        photoType: photoAccessHelper.PhotoType.IMAGE,
      };
      const savedUris = await photoAccessHelper
        .getPhotoAccessHelper(context)
        .showAssetsCreationDialog([sourceUri], [config]);
      if (savedUris.length === 0) {
        result.error('permission_denied', '用户取消了图片保存', null);
        return;
      }
      // 系统弹窗只创建并授权图库 URI，不会复制图片；写入并关闭文件后才能通知 Dart 清理缓存。
      await this.writeImageToAsset(sourcePath, savedUris[0]);
      result.success(true);
    } catch (error) {
      const businessError = error as BusinessError;
      if (businessError.code === 201 || businessError.code === 13900012) {
        result.error('permission_denied', '没有保存图片到图库的授权', null);
        return;
      }
      this.replyError(result, 'save_failed', error, '图片保存失败');
    }
  }

  private async writeImageToAsset(
    sourcePath: string,
    destinationUri: string,
  ): Promise<void> {
    const destination = await fs.open(destinationUri, fs.OpenMode.READ_WRITE);
    try {
      // 使用异步原生复制，避免在 UI 线程读写或将最多 25 MiB 的图片整体载入 ArkTS 内存。
      await fs.copyFile(sourcePath, destination.fd);
      const sourceStat = await fs.stat(sourcePath);
      const destinationStat = await fs.stat(destination.fd);
      if (destinationStat.size <= 0 || destinationStat.size !== sourceStat.size) {
        throw new Error('图片未完整写入图库');
      }
    } finally {
      // 关闭图库文件触发资源提交；关闭失败也必须回传保存失败，不能提前报成功。
      await fs.close(destination);
    }
  }

  private validateSource(
    sourcePath: string,
    result: MethodResult,
  ): string | null {
    if (sourcePath.length === 0) {
      result.error('invalid_path', '图片路径为空', null);
      return null;
    }

    let cacheDirectory: string;
    try {
      cacheDirectory = this.ensureCacheDirectory();
    } catch (error) {
      this.replyError(
        result,
        'invalid_path',
        error,
        '无法校验图片缓存路径',
      );
      return null;
    }

    // Dart 只会在该目录直接创建单个临时文件，拒绝子目录和路径穿越。
    const prefix = `${cacheDirectory}/`;
    if (!sourcePath.startsWith(prefix)) {
      result.error('invalid_path', '图片不在受信任缓存目录中', null);
      return null;
    }
    const relativePath = sourcePath.substring(prefix.length);
    if (
      relativePath.length === 0 ||
      relativePath === '.' ||
      relativePath === '..' ||
      relativePath.includes('/') ||
      relativePath.includes('\\')
    ) {
      result.error('invalid_path', '图片缓存路径无效', null);
      return null;
    }

    try {
      const stat = fs.lstatSync(sourcePath);
      if (stat.isSymbolicLink()) {
        result.error('invalid_path', '不允许保存符号链接', null);
        return null;
      }
      if (!stat.isFile() || stat.size <= 0) {
        result.error('image_unavailable', '图片文件不存在或为空', null);
        return null;
      }
      if (stat.size > MAX_IMAGE_BYTES) {
        result.error('image_too_large', '图片超过 25 MiB 限制', null);
        return null;
      }
      return sourcePath;
    } catch (error) {
      this.replyError(
        result,
        'image_unavailable',
        error,
        '无法读取图片文件信息',
      );
      return null;
    }
  }

  private ensureCacheDirectory(): string {
    const context = this.requireAbilityContext();
    const directory = `${context.cacheDir}/${CACHE_DIRECTORY_NAME}`;
    if (!fs.accessSync(directory)) {
      fs.mkdirSync(directory, true);
    }
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('图片保存缓存目录无效');
    }
    return directory;
  }

  private normalizeMetadata(
    rawMimeType: string,
    rawFileName: string,
  ): NormalizedImageMetadata | null {
    const mimeType = rawMimeType.trim().toLowerCase();
    const extension = this.extensionForMimeType(mimeType);
    if (extension == null) {
      return null;
    }

    let baseName = rawFileName.trim();
    const separatorIndex = Math.max(
      baseName.lastIndexOf('/'),
      baseName.lastIndexOf('\\'),
    );
    baseName = baseName.substring(separatorIndex + 1);
    baseName = baseName.replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_');
    const dotIndex = baseName.lastIndexOf('.');
    if (dotIndex > 0) {
      baseName = baseName.substring(0, dotIndex);
    }
    baseName = baseName.trim();
    if (baseName.length === 0 || baseName === '.' || baseName === '..') {
      baseName = 'rCoding-image';
    }

    return {
      title: baseName.substring(0, MAX_TITLE_LENGTH),
      extension: extension,
    };
  }

  private extensionForMimeType(mimeType: string): string | null {
    switch (mimeType) {
      case 'image/png':
        return 'png';
      case 'image/jpeg':
      case 'image/jpg':
        return 'jpg';
      case 'image/webp':
        return 'webp';
      case 'image/gif':
        return 'gif';
      case 'image/heic':
      case 'image/heif':
        return 'heic';
      default:
        return null;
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
    errorCode: string,
    error: Object,
    fallbackMessage: string,
  ): void {
    const businessError = error as BusinessError;
    result.error(
      errorCode,
      businessError.message ?? fallbackMessage,
      businessError.code ?? null,
    );
  }
}
