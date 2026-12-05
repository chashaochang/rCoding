import { common } from '@kit.AbilityKit';
import { fileIo, statfs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { execute } from 'librcodex_install.so';

export class NativeInstallCore {
  readonly root: string;
  private context: common.UIAbilityContext;
  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.root = context.filesDir + '/harmony-install';
    if (!fileIo.accessSync(this.root)) fileIo.mkdirSync(this.root, true);
    const stat = fileIo.lstatSync(this.root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('本地安装目录无效');
  }

  async run(operation: string, args: Record<string, Object> = {}): Promise<Record<string, Object>> {
    const request: Record<string, Object> = {};
    for (const key of Object.keys(args)) request[key] = args[key];
    request['root'] = this.root;
    request['operation'] = operation;
    const result = JSON.parse(await execute(JSON.stringify(request))) as Record<string, Object>;
    if (result['ok'] !== true) throw new Error(String(result['error'] ?? '本地安装操作失败'));
    return result['data'] as Record<string, Object>;
  }

  async importPackage(source: string, extension: string): Promise<string> {
    if (extension !== 'hap' && extension !== 'app') throw new Error('请选择 HAP 或 APP 文件');
    const base = [this.context.cacheDir, this.context.filesDir].find((dir: string) => source.startsWith(dir + '/'));
    if (!base) throw new Error('文件不在应用缓存目录中，请重新选择文件');
    const relative = source.substring(base.length + 1);
    let current = base;
    for (const part of relative.split('/')) {
      if (part.length === 0 || part === '.' || part === '..' || part.includes('\\')) throw new Error('文件路径无效');
      current += '/' + part;
      if (fileIo.lstatSync(current).isSymbolicLink()) throw new Error('不允许安装符号链接文件');
    }
    const stat = await fileIo.stat(source);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 1024 * 1024 * 1024) throw new Error('安装包须小于等于 1 GiB');
    // 原包、展开模块与签名输出会并存，导入前预留足够空间。
    if (await statfs.getFreeSize(this.root) < stat.size * 5 + 256 * 1024 * 1024) throw new Error('本机可用空间不足，请清理后重试');
    const name = 'package-' + util.generateRandomUUID(true) + '.' + extension;
    const destination = this.root + '/' + name;
    try {
      await fileIo.copyFile(source, destination);
      if ((await fileIo.stat(destination)).size !== stat.size) throw new Error('安装包复制不完整');
      return name;
    } catch (error) {
      this.removePackage(name);
      throw error as Error;
    }
  }

  writeMaterial(name: string, bytes: ArrayBuffer): void {
    if (!/^[A-Za-z0-9_.-]{1,200}$/.test(name) || bytes.byteLength > 2 * 1024 * 1024) throw new Error('签名材料无效');
    const destination = this.root + '/' + name;
    const temporary = destination + '.part';
    const file = fileIo.openSync(temporary, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
    try {
      let offset = 0;
      while (offset < bytes.byteLength) {
        const count = fileIo.writeSync(file.fd, bytes.slice(offset));
        if (count <= 0) throw new Error('签名材料写入失败');
        offset += count;
      }
      fileIo.fsyncSync(file.fd);
    } finally { fileIo.closeSync(file); }
    fileIo.renameSync(temporary, destination);
  }

  readTextMaterial(name: string, maxBytes: number = 16384): string | undefined {
    if (!/^[A-Za-z0-9_.-]{1,200}$/.test(name) || maxBytes < 1 || maxBytes > 2 * 1024 * 1024) {
      throw new Error('签名材料名称无效');
    }
    const path = this.root + '/' + name;
    if (!fileIo.accessSync(path)) return undefined;
    const stat = fileIo.lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes) return undefined;
    return fileIo.readTextSync(path);
  }

  removeMaterial(name: string): void {
    if (!/^[A-Za-z0-9_.-]{1,200}$/.test(name)) return;
    const path = this.root + '/' + name;
    if (fileIo.accessSync(path) && !fileIo.lstatSync(path).isSymbolicLink()) fileIo.unlinkSync(path);
  }

  removePackage(name: string): void {
    // 只清理本功能生成的包；证书、私钥、Profile 不参与包清理。
    if (!/^package-[A-Za-z0-9-]+(?:-signed)?\.(hap|app)$/.test(name)) return;
    const path = this.root + '/' + name;
    if (fileIo.accessSync(path)) fileIo.unlinkSync(path);
  }
}
