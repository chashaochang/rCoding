import { Lexer } from "./vendor/marked-18.0.11.mjs";
import { applyReplyStyle, replyStyleTag, rootInk } from "./console-reply-style.js";

const replyStrongEnd = /[。，、！？；：…）】》」』”’](?=\*\*[\p{L}\p{N}])/gu;
const options = {
  gfm: true, breaks: true,
  hooks: {
    emStrongMask(mask) {
      // 仅在配对用的等长掩码里将句末标点视为普通字，允许“**完成。**下一句”闭合。
      // Marked 已屏蔽代码、转义及链接目标；实际 token 的正文和位置仍取自原文。
      return mask.includes("**") ? mask.replace(replyStrongEnd, "a") : mask;
    },
  },
};

export function lexReplyMarkdown(source) {
  return Lexer.lex(source, options);
}
const alerts = { NOTE:"提示", TIP:"建议", IMPORTANT:"重要", WARNING:"警告", CAUTION:"注意" };
const alertSymbols = { NOTE:"ⓘ", TIP:"◇", IMPORTANT:"!", WARNING:"△", CAUTION:"!" };
const maxNodes=6000;
// Lexer 会把每个表格行补齐为表头宽度，先约束矩形大小，再分配 token。
export function withinReplyBudget(source) {
  if (source.length>262144) return false;
  let lines=0, rows=0, width=0, priorCells=0;
  for (const line of source.split("\n")) {
    if (++lines>4096 || /^(?: {0,3}>[ \t]?){49}/.test(line)) return false;
    if (line.includes("|")) {
      width=Math.max(width,line.split("|",66).length-1);
      if (priorCells + ++rows*width>maxNodes || width>64) return false;
    } else {priorCells+=rows*width;rows=0; width=0;}
  }
  return true;
}

export function renderReplyTokens(root, source, actions) {
  const fallback=()=>{ const p=document.createElement("pre"); p.className="markdown-plain"; p.textContent=source; root.replaceChildren(p); };
  if (!withinReplyBudget(source)) { fallback(); return; }
  let used=0, codeIndex=0, decoder;
  const el=(tag, parent)=>{const n=document.createElement(tag); parent.append(n); return n;};
  function decode(text) {
    if (!/&(?:#\w+|[a-z]\w*);/i.test(text)) return text;
    decoder??=document.createElement("textarea");
    decoder.innerHTML=text.replaceAll("<","&lt;");
    return decoder.value;
  }
  function visit(parent,tokens,ink=rootInk,depth=0) {
    if (depth>48) throw new RangeError();
    const stack=[{node:parent,ink,tag:""}];
    for (const token of tokens) {
      if (++used>maxNodes) throw new RangeError();
      const current=stack.at(-1), target=current.node;
      const nested=(node,children=token.tokens)=>visit(node,children||[],current.ink,depth+1);
      switch(token.type) {
        case "space": case "def": break;
        case "paragraph": case "heading": case "em": case "strong": case "del": {
          nested(el(token.type==="heading" ? "h"+token.depth : token.type==="paragraph" ? "p" : token.type,target)); break;
        }
        case "text": if(token.tokens) nested(target); else target.append(document.createTextNode(decode(token.text))); break;
        case "escape": target.append(document.createTextNode(token.text)); break;
        case "codespan": el("code",target).textContent=token.text; break;
        case "hr": case "br": el(token.type,target); break;
        case "code": actions.code(target,token.lang?.split(/\s/)[0]||"",token.text,codeIndex++,token.raw); break;
        case "image": target.append(actions.image(decode(token.href),decode(token.text||""))); break;
        case "link": {
          const label=document.createDocumentFragment(); nested(label);
          target.append(actions.link(decode(token.href),label)); break;
        }
        case "checkbox": {const box=el("input",target); box.type="checkbox"; box.checked=token.checked; box.disabled=true; target.append(" "); break;}
        case "list": {
          const list=el(token.ordered?"ol":"ul",target);
          if (token.ordered && token.start!==1) list.start=token.start;
          for (const item of token.items) {
            if (++used>maxNodes) throw new RangeError();
            const li=el("li",list); if (item.task) li.className="markdown-task";
            nested(li,item.tokens);
          }
          break;
        }
        case "blockquote": {
          const q=el("blockquote",target);
          const marker=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(token.text);
          if (!marker) {nested(q); break;}
          const type=marker[1].toUpperCase();
          q.className="markdown-alert"; q.dataset.tone=type.toLowerCase();
          const label=el("strong",q), symbol=el("span",label);
          symbol.className="reply-alert-symbol";
          symbol.setAttribute("aria-hidden","true");
          symbol.textContent=alertSymbols[type];
          label.append(actions.translate(alerts[type]));
          nested(q,lexReplyMarkdown(token.text.slice(marker[0].length))); break;
        }
        case "table": {
          const wrap=el("div",target); wrap.className="markdown-table-wrap";
          const table=el("table",wrap), head=el("thead",table), body=el("tbody",table);
          const row=(group,cells,tag)=>{
            used += 1 + cells.length;
            if (used>maxNodes) throw new RangeError();
            const tr=el("tr",group);
            for (const cell of cells) {const td=el(tag,tr); if(cell.align) td.style.textAlign=cell.align; nested(td,cell.tokens);}
          };
          row(head,token.header,"th"); for (const r of token.rows) row(body,r,"td"); break;
        }
        case "html": {
          const raw=token.text;
          if (token.block && actions.html?.(target,raw,codeIndex)) {codeIndex++; break;}
          const first=token.block && /^\s*(<[^<>\n]{1,240}>)/.exec(raw);
          if (first && replyStyleTag(first[1])) {nested(target,Lexer.lexInline(raw.trimEnd(),options)); break;}
          if (/^<br\s*\/?>$/i.test(raw)) {el("br",target); break;}
          const style=replyStyleTag(raw);
          if (style?.close && stack.length>1 && current.tag===style.tag) {stack.pop(); break;}
          if (style && !style.close && stack.length<17) {
            const span=el(style.tag==="font"?"span":style.tag,target);
            stack.push({node:span,tag:style.tag,ink:applyReplyStyle(span,style,current.ink)}); break;
          }
          target.append(document.createTextNode(raw)); break;
        }
        default: target.append(document.createTextNode(token.raw||""));
      }
    }
  }
  try {visit(root,lexReplyMarkdown(source));} catch {fallback();}
}
