export interface RenderedDocument {
  title: string;
  markdown: string;
  sourceUrl: string;
}

function collapseBlankLines(value: string): string {
  return value.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripHtml(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
}

function convertHtmlToMarkdown(html: string): string {
  let content = html;

  // 先去掉与正文无关的脚本和样式，避免污染阅读页。
  content = content.replace(/<script[\s\S]*?<\/script>/gi, "");
  content = content.replace(/<style[\s\S]*?<\/style>/gi, "");
  content = content.replace(/<noscript[\s\S]*?<\/noscript>/gi, "");

  const bodyMatch = content.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    content = bodyMatch[1];
  }

  content = content.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_full, code) => {
    return `\n\n\`\`\`\n${decodeHtmlEntities(String(code).trim())}\n\`\`\`\n\n`;
  });

  content = content.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_full, code) => {
    return `\n\n\`\`\`\n${decodeHtmlEntities(String(code).trim())}\n\`\`\`\n\n`;
  });

  for (let level = 1; level <= 6; level += 1) {
    const pattern = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, "gi");
    content = content.replace(pattern, (_full, text) => {
      return `\n\n${"#".repeat(level)} ${stripHtml(String(text))}\n\n`;
    });
  }

  content = content.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_full, text) => {
    return `\n- ${stripHtml(String(text))}`;
  });

  content = content.replace(/<(ul|ol)[^>]*>/gi, "\n");
  content = content.replace(/<\/(ul|ol)>/gi, "\n");
  content = content.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_full, text) => {
    return `\n\n> ${stripHtml(String(text))}\n\n`;
  });
  content = content.replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_full, href, text) => {
    const label = stripHtml(String(text)) || String(href);
    return `[${label}](${String(href).trim()})`;
  });
  content = content.replace(/<(p|div|section|article|header|footer|main|table|tr)[^>]*>/gi, "\n");
  content = content.replace(/<\/(p|div|section|article|header|footer|main|table|tr)>/gi, "\n");
  content = content.replace(/<br\s*\/?>/gi, "\n");
  content = content.replace(/<td[^>]*>([\s\S]*?)<\/td>/gi, (_full, text) => ` ${stripHtml(String(text))} |`);
  content = content.replace(/<th[^>]*>([\s\S]*?)<\/th>/gi, (_full, text) => ` ${stripHtml(String(text))} |`);

  // 先保留我们前面主动插入的换行，再把剩余 HTML 标签剥掉。
  content = decodeHtmlEntities(content.replace(/<[^>]+>/g, ""));
  content = content
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ");

  return collapseBlankLines(content);
}

function extractTitle(html: string, sourceUrl: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const title = stripHtml(titleMatch[1] ?? "");
    if (title.length > 0) {
      return title;
    }
  }

  const headingMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (headingMatch) {
    const title = stripHtml(headingMatch[1] ?? "");
    if (title.length > 0) {
      return title;
    }
  }

  try {
    const url = new URL(sourceUrl);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] ?? sourceUrl;
  } catch {
    return sourceUrl;
  }
}

function extractMarkdownTitleFromText(sourceUrl: string, markdown: string): string {
  const heading = markdown
    .split("\n")
    .map((line) => line.trim())
    .find((line) => /^#\s+/.test(line));
  if (heading) {
    return heading.replace(/^#\s+/, "").trim();
  }

  try {
    const url = new URL(sourceUrl);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] ?? sourceUrl;
  } catch {
    return sourceUrl;
  }
}

export async function fetchRenderedDocument(
  sourceUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<RenderedDocument> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(sourceUrl);
  } catch {
    throw new Error("文档地址无效");
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("只支持加载 http/https 文档");
  }

  const response = await fetchFn(sourceUrl, {
    headers: {
      Accept: "text/markdown,text/plain,text/html,application/xhtml+xml",
    },
  });
  if (!response.ok) {
    throw new Error(`文档加载失败: HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const rawText = await response.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new Error("文档内容为空");
  }

  if (contentType.includes("application/json")) {
    throw new Error("远端返回的不是可阅读文档");
  }

  // 纯文本或 Markdown 直接透传，避免把正文误处理成奇怪的 HTML 残片。
  if (contentType.includes("text/markdown") || (!trimmed.startsWith("<") && trimmed.includes("\n"))) {
    return {
      title: extractMarkdownTitleFromText(sourceUrl, trimmed),
      markdown: trimmed,
      sourceUrl,
    };
  }

  const markdown = convertHtmlToMarkdown(trimmed);
  if (!markdown) {
    throw new Error("文档提取失败，暂时无法生成可读内容");
  }

  return {
    title: extractTitle(trimmed, sourceUrl),
    markdown,
    sourceUrl,
  };
}
