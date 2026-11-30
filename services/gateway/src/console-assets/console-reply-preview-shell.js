// 此函数同时嵌入 Flutter WebView 和 Console。只在用户打开预览后运行。
// 模型源码从不会成为外层文档的标记；内层也只收到按允许清单重新构造的静态元素。
export function staticReplyHtml(source, theme) {
    if (source.length > 262144) throw new Error("preview_size");
    let offset = -1, tags = 0;
    while ((offset = source.indexOf("<", offset + 1)) >= 0) {
      if (++tags > 12000) throw new Error("preview_size");
    }
    const template = document.implementation.createHTMLDocument("").createElement("template");
    template.innerHTML = source;
    const set = s => new Set(s.split(" "));
    const elements = set("a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup dd del details dfn div dl dt em fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark meter nav ol optgroup option p pre progress q rp rt ruby s samp section select small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr");
    const svg = set("svg g path circle ellipse line polyline polygon rect text tspan title desc defs linearGradient radialGradient stop clipPath");
    const attrs = set("id class style title lang dir aria-label alt width height align colspan rowspan scope start reversed checked open value min max step low high optimum selected disabled");
    const vectorAttrs = set("viewBox preserveAspectRatio d x y x1 y1 x2 y2 cx cy r rx ry points transform fill stroke stroke-width opacity fill-opacity stroke-opacity fill-rule stroke-linecap stroke-linejoin offset stop-color stop-opacity gradientUnits gradientTransform clip-path text-anchor font-size");
    const skip = set("script link meta base title iframe frame object embed template noscript textarea video audio canvas math");
    const voidTags = set("br hr img input wbr col");
    const escape = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    let count = 0;
    const children = (node, depth) => Array.from(node.childNodes, n => serialize(n, depth + 1)).join("");
    function serialize(node, depth) {
      if (++count > 6000 || depth > 48) throw new Error("preview_size");
      if (node.nodeType === Node.TEXT_NODE) return escape(node.data);
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const tag = node.localName, isSvg = node.namespaceURI === "http://www.w3.org/2000/svg";
      if (isSvg ? !svg.has(tag) : skip.has(tag)) return "";
      if (!isSvg && tag === "style") {
        const css = node.textContent;
        // 不允许原始文本提前关闭 style；样式表的资源读取另由 CSP 禁止。
        return css.includes("<") ? "" : `<style>${css}</style>`;
      }
      if (!isSvg && !elements.has(tag)) return children(node, depth);
      let attributes = "";
      for (const {name, value} of node.attributes) {
        const image = tag === "img" && name === "src" && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=\s]+$/i.test(value);
        const input = tag === "input" && name === "type" && /^(?:checkbox|radio|range)$/i.test(value);
        if (image || input || attrs.has(name) || (isSvg && vectorAttrs.has(name))) attributes += ` ${name}="${escape(value)}"`;
      }
      // 普通按钮没有脚本动作；不在静态预览中提供输入密码、上传文件或提交表单的控件。
      if (tag === "input" && !/^(checkbox|radio|range)$/i.test(node.getAttribute("type") || "")) return "";
      if (tag === "button") attributes += " disabled";
      return `<${tag}${attributes}>${voidTags.has(tag) ? "" : `${children(node, depth)}</${tag}>`}`;
    }
    const body = children(template.content, 0);
    const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'";
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{color-scheme:${theme === 'dark' ? 'dark' : 'light'}}body{font-family:system-ui,sans-serif;line-height:1.5;overflow-wrap:anywhere}img,svg{max-width:100%;height:auto}pre{overflow:auto}</style></head><body>${body}</body></html>`;
}

function renderOfflineReply() {
  try {
    const encoded = document.getElementById("payload").content.textContent.trim();
    const source = new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
    const frame = document.querySelector("iframe");
    frame.srcdoc = staticReplyHtml(source, document.documentElement.dataset.theme);
    frame.hidden = false;
    document.getElementById("error").hidden = true;
  } catch {
    document.getElementById("error").hidden = false;
  }
}

// 动态值仅为 base64、固定主题及语言，不允许模型控制 CSP、脚本或外层标记。
export const replyPreviewTemplate = `<!doctype html><html data-theme="__REPLY_THEME__" lang="__REPLY_LANG__"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-cmNvZGV4LXByZXZpZXc='; style-src 'unsafe-inline'; img-src data:; frame-src about:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}html{color-scheme:__REPLY_THEME__}iframe{display:block}iframe[hidden],:lang(en) .zh,:lang(zh) .en{display:none}p{padding:1rem;font-family:system-ui}</style></head><body><template id="payload">__REPLY_BASE64__</template><p id="error"><span class="zh">无法预览此网页，请查看源码。</span><span class="en">Preview unavailable. View the source instead.</span></p><iframe sandbox="" referrerpolicy="no-referrer" title="HTML" hidden></iframe><script nonce="cmNvZGV4LXByZXZpZXc=">${staticReplyHtml.toString()}\naddEventListener("DOMContentLoaded", ${renderOfflineReply.toString()}, {once:true});</script></body></html>`;
