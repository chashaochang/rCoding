export const MAX_MARKDOWN_FAVICON_HOSTS = 12;
export const MARKDOWN_LINK_TONE_COUNT = 5;

const PRIVATE_HOST_SUFFIXES = [
  ".local",
  ".localhost",
  ".internal",
  ".lan",
  ".home",
  ".test",
  ".invalid",
];

function normalizedHostName(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return normalized.startsWith("www.") ? normalized.slice(4) : normalized;
}

function isIpv4Host(host) {
  const segments = host.split(".");
  return segments.length === 4
    && segments.every((segment) => /^\d{1,3}$/.test(segment)
      && Number(segment) >= 0
      && Number(segment) <= 255);
}

function isPrivateHost(host) {
  if (!host || !host.includes(".") || host.includes(":")) return true;
  if (isIpv4Host(host) || host === "localhost") return true;
  return PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function stableTone(host) {
  let hash = 0;
  for (const character of host) {
    hash = ((hash * 31) + character.codePointAt(0)) >>> 0;
  }
  return hash % MARKDOWN_LINK_TONE_COUNT;
}

function canLoadFavicon(url, host) {
  return url.protocol === "https:"
    && !url.username
    && !url.password
    && !url.port
    && !isPrivateHost(host);
}

export class MarkdownLinkIconBudget {
  constructor(limit = MAX_MARKDOWN_FAVICON_HOSTS) {
    this.limit = Math.max(0, Number.isFinite(limit) ? Math.trunc(limit) : MAX_MARKDOWN_FAVICON_HOSTS);
    this.hosts = new Set();
  }

  allow(hostValue) {
    const host = normalizedHostName(hostValue);
    if (!host) return false;
    if (this.hosts.has(host)) return true;
    if (this.hosts.size >= this.limit) return false;
    this.hosts.add(host);
    return true;
  }
}

export function markdownExternalLinkView(hrefValue, iconBudget) {
  const href = String(hrefValue || "").trim();
  if (!href) return null;

  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = normalizedHostName(url.hostname);
  if (!host) return null;
  const faviconAllowed = canLoadFavicon(url, host)
    && (!iconBudget || iconBudget.allow(host));
  return {
    href: url.href,
    host,
    tone: stableTone(host),
    faviconUrl: faviconAllowed ? new URL("/favicon.ico", url.origin).href : "",
  };
}
