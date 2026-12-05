import { util } from '@kit.ArkTS';

export const AUTH_ORIGIN = 'https://cn.devecostudio.huawei.com';
// 此链接只负责回到已有界面，绝不携带或接收账号令牌。
export const AUTH_RETURN_URI = 'rcoding://harmony-install/authorization';

export class LoginRequest {
  preflight: boolean = false;
  cancelled: boolean = false;
  token: string = '';
}

/** 华为页面实际 POST 到 /callback；code 是页面原样回传的本次授权随机值。 */
export function parseLoginRequest(raw: string, port: number, expectedCode: string): LoginRequest | undefined {
  if (raw.length > 16384) throw new Error('登录回调过大');
  const divider = raw.indexOf('\r\n\r\n');
  if (divider < 0) return undefined;
  const lines = raw.substring(0, divider).split('\r\n');
  const first = /^(POST|GET|OPTIONS) (\/(?:callback)?)(?:\?([^ ]*))? HTTP\/1\.[01]$/.exec(lines.shift() ?? '');
  if (!first) throw new Error('登录回调路径或方法无效');
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 1) throw new Error('登录回调头无效');
    const name = line.substring(0, colon).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(name) || headers[name] !== undefined) throw new Error('登录回调头无效或重复');
    headers[name] = line.substring(colon + 1).trim();
  }
  if (!['127.0.0.1:' + port, 'localhost:' + port, '[::1]:' + port].includes(headers['host'])) {
    throw new Error('登录回调目标无效');
  }
  const origin = headers['origin'];
  if ((origin !== undefined && origin !== 'null' && origin !== AUTH_ORIGIN) ||
    headers['transfer-encoding'] !== undefined) throw new Error('登录回调来源无效');
  const request = new LoginRequest();
  if (first[1] === 'OPTIONS') {
    if (origin !== AUTH_ORIGIN) throw new Error('登录预检来源无效');
    request.preflight = true; return request;
  }
  const length = headers['content-length'] ?? (first[1] === 'GET' ? '0' : '');
  if (!/^\d{1,5}$/.test(length) || Number(length) > 8192) throw new Error('登录回调长度无效');
  const body = raw.substring(divider + 4);
  if (body.length < Number(length)) return undefined;
  if (body.length !== Number(length)) throw new Error('登录回调包含多余正文');
  if (first[1] === 'POST' && (!/^application\/x-www-form-urlencoded(?:;.*)?$/i.test(headers['content-type'] ?? '') || first[3])) {
    throw new Error('登录回调格式无效');
  }
  if (first[1] === 'GET' && Number(length) !== 0) throw new Error('登录回调格式无效');
  const form = first[1] === 'GET' ? (first[3] ?? '') : body;
  if (form.length > 8192) throw new Error('登录回调参数过大');
  const values: Record<string, string> = {};
  for (const item of form.split('&')) {
    const split = item.indexOf('=');
    if (split < 0) continue;
    const key = decodeURIComponent(item.substring(0, split));
    if (values[key] !== undefined) throw new Error('登录回调参数重复');
    values[key] = decodeURIComponent(item.substring(split + 1).replace(/\+/g, ' '));
  }
  // 顶层导航可能不带 Origin；只有本次页面回传的随机 code 匹配才接收凭据。
  if (!/^[a-f0-9]{64}$/.test(expectedCode) || values['code'] !== expectedCode) throw new Error('登录回调已过期或不属于本次授权');
  request.cancelled = values['quit'] !== undefined;
  request.token = values['tempToken'] ?? '';
  if (request.cancelled && request.token.length > 0) throw new Error('登录回调参数冲突');
  if (!request.cancelled && !/^[A-Za-z0-9._~-]{1,8192}$/.test(request.token)) throw new Error('华为授权回执无效');
  return request;
}

/** 页面只有固定文案和无凭据返回链接；浏览器禁止自动拉起时仍可手动返回。 */
export function loginResponse(status: 'success' | 'cancelled' | 'failed'): string {
  const title = status === 'success' ? '华为账号授权成功' : status === 'cancelled' ? '已取消授权' : '授权未完成';
  const detail = status === 'success' ? '正在返回 rCoding，若未自动返回，请点击下方按钮。' :
    status === 'cancelled' ? '请返回 rCoding 继续操作。' : '请返回 rCoding 重新发起授权。';
  const autoReturn = status === 'success' ? `setTimeout(function(){location.href='${AUTH_RETURN_URI}'},200);` : '';
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
    '<style>body{font:18px sans-serif;line-height:1.7;padding:32px;max-width:600px;margin:auto}a{display:inline-block;padding:12px 24px;background:#2563eb;color:white;border-radius:12px;text-decoration:none}</style></head>' +
    '<body><h1>' + title + '</h1><p>' + detail + '</p><a href="' + AUTH_RETURN_URI + '">返回 rCoding</a>' +
    '<p>若浏览器没有打开应用，也可从最近任务切回 rCoding。</p>' +
    '<script>try{history.replaceState(null,"","/callback")}catch(e){}' + autoReturn + '</script></body></html>';
  return 'HTTP/1.1 ' + (status === 'failed' ? '400 Bad Request' : '200 OK') + '\r\n' +
    'Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n' +
    "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n" +
    'X-Content-Type-Options: nosniff\r\nContent-Length: ' + new util.TextEncoder().encodeInto(html).length +
    '\r\nConnection: close\r\n\r\n' + html;
}
