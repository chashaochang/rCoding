import { common, Want } from '@kit.AbilityKit';
import { fileIo as fs, fileUri, statfs } from '@kit.CoreFileKit';
import {
  AbilityAware, AbilityPluginBinding, FlutterPlugin, FlutterPluginBinding,
  MethodCall, MethodCallHandler, MethodChannel, MethodResult
} from '@ohos/flutter_ohos';

const TAG = 'RcodexHarmonyFileOpenPlugin';
const MAX_PACKAGE_BYTES = 1024 * 1024 * 1024;
const COPY_BUFFER_BYTES = 1024 * 1024;

class FileOpenError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}

export default class RcodexHarmonyFileOpenPlugin implements FlutterPlugin, AbilityAware, MethodCallHandler {
  private context: common.UIAbilityContext | null = null;
  private channel: MethodChannel | null = null;
  private ready: boolean = false;
  private pendingUri: string = '';
  private pendingName: string = '';
  private pendingError: string = '';
  private activeUri: string = '';
  private importing: boolean = false;
  private generation: number = 0;

  getUniqueClassName(): string { return TAG; }

  onAttachedToEngine(binding: FlutterPluginBinding): void {
    this.channel = new MethodChannel(binding.getBinaryMessenger(), 'rcodex/harmony_file_open');
    this.channel.setMethodCallHandler(this);
  }

  onDetachedFromEngine(_binding: FlutterPluginBinding): void {
    this.channel?.setMethodCallHandler(null);
    this.channel = null;
    this.reset();
  }

  onAttachedToAbility(binding: AbilityPluginBinding): void {
    this.context = binding.getAbility().context;
    // 固定两个缓存文件，清理进程退出时遗留的文件，不扫描或删除其他缓存。
    if (!this.importing && this.activeUri.length === 0) this.cleanCache();
    this.notifyAvailable();
  }

  onDetachedFromAbility(): void {
    this.reset();
    this.context = null;
  }

  private reset(): void {
    this.generation++;
    this.ready = false;
    this.pendingUri = '';
    this.pendingName = '';
    this.pendingError = '';
    this.activeUri = '';
    if (!this.importing) this.cleanCache();
  }

  acceptWant(want: Want): boolean {
    if (want.action !== 'ohos.want.action.viewData') return false;
    const stream = want.parameters?.['ability.params.stream'];
    let uri = want.uri ?? '';
    if (Array.isArray(stream)) {
      const streams = stream as Object[];
      if (streams.length > 1) return this.reject('multiple');
      if (streams.length === 1) {
        if (typeof streams[0] !== 'string') return this.reject('invalid');
        const streamUri = streams[0] as string;
        if (uri.length > 0 && uri !== streamUri) return this.reject('multiple');
        uri = streamUri;
      }
    } else if (typeof stream === 'string') {
      if (uri.length > 0 && uri !== stream) return this.reject('multiple');
      uri = stream;
    }
    if (!uri.startsWith('file://')) return false;
    try {
      if (uri.length > 8192) throw new FileOpenError('invalid');
      const name = new fileUri.FileUri(uri).name;
      if (!name.toLowerCase().endsWith('.hap') || name.length > 512 ||
        /[\\/\u0000-\u001f]/.test(name)) throw new FileOpenError('invalid');
      // 同一个 Want 的重复分发保持幂等，其他文件不能替换当前安装页的输入。
      if (uri === this.pendingUri || uri === this.activeUri) return true;
      if (this.pendingUri.length > 0 || this.activeUri.length > 0 || this.importing) return this.reject('busy');
      this.pendingUri = uri;
      this.pendingName = name;
      this.notifyAvailable();
      return true;
    } catch (_) {
      return this.reject('invalid');
    }
  }

  private reject(code: string): boolean {
    this.pendingError = code;
    this.notifyAvailable();
    return true;
  }

  private notifyAvailable(): void {
    // 冷启动先保存 Want，由 Flutter 首帧主动取件，避免引擎就绪前丢消息。
    if (this.ready) this.channel?.invokeMethod('available', null);
  }

  onMethodCall(call: MethodCall, result: MethodResult): void {
    switch (call.method) {
      case 'takePendingPackage':
        this.ready = true;
        this.takePending()
          .then((value: string | null) => result.success(value))
          .catch(() => result.success(JSON.stringify({ "error": "read_failed" })));
        break;
      case 'releasePackage':
        if (!this.importing) {
          this.cleanCache();
          this.activeUri = '';
        }
        result.success(null);
        break;
      default:
        result.notImplemented();
        break;
    }
  }

  private async takePending(): Promise<string | null> {
    if (this.pendingError.length > 0) {
      const code = this.pendingError;
      this.pendingError = '';
      return JSON.stringify({ "error": code });
    }
    if (!this.context || this.importing || this.pendingUri.length === 0) return null;
    const context = this.context;
    const uri = this.pendingUri;
    const name = this.pendingName;
    const generation = this.generation;
    this.pendingUri = '';
    this.pendingName = '';
    this.activeUri = uri;
    this.importing = true;
    const started = Date.now();
    try {
      const path = await this.importFile(context, uri, generation);
      console.info(`[${TAG}] imported bytes=${(await fs.stat(path)).size} elapsedMs=${Date.now() - started}`);
      this.checkActive(generation);
      return JSON.stringify({ "path": path, "name": name });
    } catch (error) {
      this.activeUri = '';
      this.cleanCache(context);
      const code = error instanceof FileOpenError ? error.code : 'read_failed';
      console.info(`[${TAG}] import failed code=${code} elapsedMs=${Date.now() - started}`);
      return JSON.stringify({ "error": code });
    } finally {
      this.importing = false;
    }
  }

  private checkActive(generation: number): void {
    if (generation !== this.generation || !this.context) throw new FileOpenError('cancelled');
  }

  private cacheRoot(context: common.UIAbilityContext): string {
    const root = context.cacheDir + '/harmony-file-open';
    if (!fs.accessSync(root)) fs.mkdirSync(root);
    const stat = fs.lstatSync(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new FileOpenError('read_failed');
    return root;
  }

  private cleanCache(context: common.UIAbilityContext | null = this.context): void {
    if (!context) return;
    try {
      const root = this.cacheRoot(context);
      for (const name of ['incoming.hap', 'incoming.part']) {
        const path = root + '/' + name;
        if (fs.accessSync(path) && !fs.lstatSync(path).isDirectory()) fs.unlinkSync(path);
      }
    } catch (_) { /* 缓存回收失败时，下次导入仍会重新检查目录与空间。 */ }
  }

  private async importFile(context: common.UIAbilityContext, uri: string, generation: number): Promise<string> {
    const root = this.cacheRoot(context);
    this.cleanCache(context);
    const temporary = root + '/incoming.part';
    const destination = root + '/incoming.hap';
    let source: fs.File | null = null;
    let target: fs.File | null = null;
    try {
      // 直接打开系统授予读取权限的 URI，不推导文件管理器或其他应用的沙箱路径。
      source = await fs.open(uri, fs.OpenMode.READ_ONLY);
      this.checkActive(generation);
      const stat = await fs.stat(source.fd);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PACKAGE_BYTES) throw new FileOpenError('size');
      // 额外一份缓存与安装核心的五倍工作空间一起预留。
      if (await statfs.getFreeSize(root) < stat.size * 6 + 256 * 1024 * 1024) throw new FileOpenError('space');
      target = await fs.open(temporary,
        fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC | fs.OpenMode.NOFOLLOW);
      const buffer = new ArrayBuffer(COPY_BUFFER_BYTES);
      let copied = 0;
      while (copied < stat.size) {
        this.checkActive(generation);
        const count = await fs.read(source.fd, buffer, { length: Math.min(buffer.byteLength, stat.size - copied) });
        if (count <= 0 || count > Math.min(buffer.byteLength, stat.size - copied)) throw new FileOpenError('changed');
        let written = 0;
        while (written < count) {
          this.checkActive(generation);
          const chunk = written === 0 ? buffer : buffer.slice(written, count);
          const size = await fs.write(target.fd, chunk, { length: count - written });
          if (size <= 0 || size > count - written) throw new FileOpenError('read_failed');
          written += size;
        }
        copied += count;
      }
      this.checkActive(generation);
      // 按最初声明的长度有界复制，再核对 EOF，防止源文件在导入期间增长或截断。
      if (await fs.read(source.fd, buffer, { length: 1 }) !== 0 ||
        (await fs.stat(source.fd)).size !== stat.size || (await fs.stat(target.fd)).size !== stat.size) {
        throw new FileOpenError('changed');
      }
      await fs.fsync(target.fd);
    } finally {
      if (target) await fs.close(target).catch(() => {});
      if (source) await fs.close(source).catch(() => {});
    }
    this.checkActive(generation);
    await fs.rename(temporary, destination);
    return destination;
  }
}
