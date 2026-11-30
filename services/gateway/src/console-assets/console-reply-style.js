import { namedColors } from "./console-reply-color-names.js";

export function replyColor(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (Object.hasOwn(namedColors, s)) return namedColors[s];
  if (/^#[a-f\d]{3}(?:[a-f\d]{3})?$/.test(s)) {
    return parseInt(s.length === 4 ? [...s.slice(1)].map(x => x+x).join("") : s.slice(1),16);
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  if (rgb && rgb.slice(1).every(n => Number(n) <= 255)) return (rgb[1]<<16) | (rgb[2]<<8) | +rgb[3];
  return null;
}

function luminance(c) {
  const channels = [16,8,0].map(n => ((c>>n)&255)/255)
    .map(v => v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
  return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
}
export function contrast(a,b) {
  const x=luminance(a), y=luminance(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
export function readableColor(fg,bg) {
  if (contrast(fg,bg)>=4.5) return fg;
  const end=contrast(0,bg)>contrast(0xffffff,bg) ? 0 : 255;
  for (let i=1;i<=32;i++) {
    const c=[16,8,0].reduce((v,n) => (v<<8) | Math.round((((fg>>n)&255)*(32-i)+end*i)/32),0);
    if (contrast(c,bg)>=4.5) return c;
  }
  return end*0x010101;
}

const safeTags = /^(span|font|mark|strong|b|em|i|del|s|u)$/i;
export function replyStyleTag(raw) {
  if (raw.length>256) return null;
  const m=/^<(\/?)([a-z]+)([^<>]*)>$/i.exec(raw);
  if (!m || !safeTags.test(m[2])) return null;
  const tag=m[2].toLowerCase(), attrs=m[3].trim();
  if (m[1]) return attrs ? null : {tag,close:true};
  const result={tag};
  if (!attrs) return result;
  const a=/^(style|color)\s*=\s*(?:"([^"]*)"|'([^']*)')$/i.exec(attrs);
  if (!a || !["span","mark","font"].includes(tag)) return null;
  const value=a[2] ?? a[3];
  if (a[1].toLowerCase()==="color" && tag==="font") result.fg=replyColor(value);
  else if (a[1].toLowerCase()==="style") {
    for (const declaration of value.split(";")) {
      const [prop,v]=declaration.split(":").map(s=>s.trim().toLowerCase());
      if (prop==="color") result.fg=replyColor(v);
      if (prop==="background-color" || prop==="background") result.bg=replyColor(v);
      if (prop==="font-weight" && /^(bold|[6-9]00)$/.test(v)) result.bold=true;
    }
  } else return null;
  return result;
}

const hex = c => "#"+c.toString(16).padStart(6,"0");
// 会话工作区及文件阅读页均使用 --surface-section；主题切换由 light-dark 即时应用。
export const rootInk = { light:[0x20201e,0xffffff], dark:[0xe5edf7,0x111827] };
export function applyReplyStyle(el, style, inherited=rootInk) {
  const ink={};
  for (const mode of ["light","dark"]) {
    const [parent, surface]=inherited[mode];
    const bg=style.bg ?? (style.tag==="mark" ? (mode==="light"?0xffedaa:0x594519) : surface);
    ink[mode]=[readableColor(style.fg ?? parent,bg),bg];
  }
  if (style.fg!=null || style.bg!=null || style.tag==="mark") {
    el.style.color=`light-dark(${hex(ink.light[0])}, ${hex(ink.dark[0])})`;
    if (style.bg!=null || style.tag==="mark") el.style.backgroundColor=`light-dark(${hex(ink.light[1])}, ${hex(ink.dark[1])})`;
  }
  if (style.bold) el.style.fontWeight="700";
  return ink;
}
