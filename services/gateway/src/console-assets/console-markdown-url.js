/**
 * 校验 markdown 中的链接/图片地址，只放行 http/https/mailto 与同源相对路径。
 * 注意 `//host/x` 与 `/\host/x` 会被浏览器当作协议相对地址跳到外站，
 * 因此相对路径必须解析后仍与当前 origin 一致才原样返回。
 */
export function safeMarkdownUrl(value, origin) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw, origin);
    if (raw.startsWith("/")) {
      if (raw.startsWith("//") || raw.startsWith("/\\")) return "";
      return parsed.origin === new URL(origin).origin ? raw : "";
    }
    return ["http:", "https:", "mailto:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

const SESSION_IMAGE_ROUTE_PATTERN = /(?:^|\/)sessions\/[^/]+\/images$/;
const NO_IMAGE = Object.freeze({ kind: "none", value: "" });

function decodePathSafely(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function sessionImageRoutePath(parsed) {
  if (!SESSION_IMAGE_ROUTE_PATTERN.test(parsed.pathname)) return null;
  const imagePath = parsed.searchParams.get("path") || "";
  return imagePath ? { kind: "session-path", value: imagePath } : NO_IMAGE;
}

/**
 * 判断 Markdown 图片地址应该怎么加载：
 * - external：浏览器直接加载的 http/https 外链（`//host` 只对图片升级为 https，普通链接仍拦截）；
 * - session-path：会话工作区内的相对路径或 Gateway 图片代理地址，必须带认证经 /images 读取；
 * - session-href：绝对路径、file:// 或 Windows 路径，需要先经 /files/resolve 换算成工作区相对路径；
 * - none：不安全或无法识别，只显示替代文字。
 * 助手会话没有公开 workspacePath，因此这里不依赖工作区路径做判断，越界由服务端拒绝。
 */
export function classifyMarkdownImageSource(value, origin) {
  const raw = String(value || "").trim();
  if (!raw || raw.startsWith("#") || raw.startsWith("?") || raw.startsWith("/\\")) return NO_IMAGE;
  if (raw.startsWith("//")) {
    try {
      const parsed = new URL(`https:${raw}`);
      return parsed.hostname ? { kind: "external", value: parsed.href } : NO_IMAGE;
    } catch {
      return NO_IMAGE;
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(raw) || /^file:/i.test(raw)) return { kind: "session-href", value: raw };
  const scheme = raw.match(/^([A-Za-z][A-Za-z\d+.-]*):/);
  if (scheme) {
    const protocol = scheme[1].toLowerCase();
    if (protocol !== "http" && protocol !== "https") return NO_IMAGE;
    try {
      const parsed = new URL(raw);
      const sameOrigin = parsed.origin === new URL(origin).origin;
      return (sameOrigin && sessionImageRoutePath(parsed)) || { kind: "external", value: parsed.href };
    } catch {
      return NO_IMAGE;
    }
  }
  if (raw.startsWith("/")) {
    // Gateway 图片代理地址直接作为 img src 会因缺少认证头返回 401，改走认证读取。
    try {
      return sessionImageRoutePath(new URL(raw, origin)) || { kind: "session-href", value: raw };
    } catch {
      return NO_IMAGE;
    }
  }
  if (raw.includes("\\")) return { kind: "session-href", value: raw };
  const relativePath = decodePathSafely(raw.replace(/[?#].*$/, "")).replace(/^(?:\.\/)+/, "");
  return relativePath ? { kind: "session-path", value: relativePath } : NO_IMAGE;
}

/**
 * 文件阅读器渲染工作区内的 .md 时，把相对链接和图片换算成以该文件所在目录为基准的工作区路径。
 * 绝对路径、带协议的地址、锚点和查询保持原样；越过工作区根目录的 ../ 原样保留，交给服务端拒绝。
 */
export function rebaseMarkdownRelativeHref(value, baseDirectory) {
  const raw = String(value || "");
  const base = String(baseDirectory || "").replaceAll("\\", "/").replace(/\/+$/g, "");
  if (!base || !raw || /^[/\\#?]/.test(raw)
    || /^[A-Za-z]:[\\/]/.test(raw)
    || (/^[A-Za-z][A-Za-z\d+.-]*:/.test(raw) && !/^[^/\\]+\.[\w.-]+:\d+(?::\d+)?$/.test(raw))) {
    return raw;
  }
  const segments = base.split("/").filter(Boolean);
  for (const segment of raw.replaceAll("\\", "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length > 0 && segments.at(-1) !== "..") {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return (base.startsWith("/") ? "/" : "") + segments.join("/");
}
