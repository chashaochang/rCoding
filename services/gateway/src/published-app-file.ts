export type PublishedAppFileExtension = "apk" | "ipa";

export interface PublishedAppFileRoute {
  fileName: string;
  extension: PublishedAppFileExtension;
}

const publishedAppFilePattern = /^\/(?:rcoding|rcodex)\/([A-Za-z0-9._-]+\.(apk|ipa))$/;

export function matchPublishedAppFileRoute(url: string): PublishedAppFileRoute | undefined {
  const matched = url.match(publishedAppFilePattern);
  if (!matched) {
    return undefined;
  }

  return {
    fileName: matched[1],
    extension: matched[2] as PublishedAppFileExtension,
  };
}

export function getPublishedAppFileContentType(extension: PublishedAppFileExtension): string {
  if (extension === "apk") {
    return "application/vnd.android.package-archive";
  }

  // IPA 没有通用标准 MIME，下载场景统一按二进制附件处理。
  return "application/octet-stream";
}

export function getPublishedAppFileCacheControl(fileName: string): string {
  return /^(?:rCoding|rCodex)-latest\./.test(fileName)
    ? "no-store"
    : "public, max-age=300";
}

export function getPublishedAppFileNotFoundMessage(extension: PublishedAppFileExtension): string {
  return extension === "apk"
    ? "当前找不到对应的 APK 安装包，请先完成本地打包。"
    : "当前找不到对应的 IPA 安装包，请先完成 iOS 打包。";
}
