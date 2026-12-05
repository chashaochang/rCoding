import { common } from '@kit.AbilityKit';
import { socket } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { HuaweiHttp, HuaweiSession } from './HuaweiHttp';
import { AUTH_ORIGIN, parseLoginRequest, loginResponse } from './HuaweiLoginCallback';
export { parseLoginRequest } from './HuaweiLoginCallback';

const AUTH_API = 'https://cn.devecostudio.huawei.com/authrouter/auth/api';
// DevEco 浏览器授权兼容入口；第三方应用可用性需随华为服务和真机复核。
const AUTH_PAGE = AUTH_ORIGIN + '/console/DevEcoIDE/apply?appid=1007';

export class HuaweiAuthorization {
  private cancelled: (() => void) | undefined;

  cancel(): void { this.cancelled?.(); }

  private async exchange(token: string): Promise<HuaweiSession> {
    const data = await HuaweiHttp.json(AUTH_API + '/temptoken/check?site=CN&tempToken=' +
      encodeURIComponent(token) + '&appid=1007&version=0.0.0', {}, undefined, true);
    const ret = data['ret'] as Record<string, Object> | undefined;
    const jwt = String(data['token'] ?? ret?.['msg'] ?? '');
    if (jwt.length < 16 || jwt.length > 16384) throw new Error('华为授权回执无效');
    const verified = await HuaweiHttp.json(AUTH_API + '/jwToken/check', { 'jwtToken': jwt, 'refresh': 'false' });
    const info = verified['userInfo'] as Record<string, Object> | undefined;
    if (!info || verified['status'] === false ||
      String(verified['status'] ?? '').toLowerCase() === 'false') {
      throw new Error('无法核对华为账号身份，请重新授权');
    }
    const session = new HuaweiSession();
    session.jwtToken = jwt;
    session.accessToken = String(info['accessToken'] ?? '');
    session.userId = String(info['userId'] ?? '');
    session.teamId = String(info['teamId'] ?? session.userId);
    session.displayName = String(info['nickName'] ?? '华为开发者');
    session.accessTokenExpiresAt = HuaweiHttp.epochMillis(
      info['accessTokenExpiresAt'] ?? info['accessTokenExpireTime'] ??
      info['expiresAt'] ?? info['expireTime'] ?? verified['expiresAt'] ?? 0);
    session.lastRefreshAt = Date.now();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(session.userId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(session.teamId) || !/^\S{16,16384}$/.test(session.accessToken)) {
      throw new Error('华为账号信息不完整');
    }
    return session;
  }

  async login(context: common.UIAbilityContext): Promise<HuaweiSession> {
    if (this.cancelled) throw new Error('正在等待华为授权');
    const server = socket.constructTCPSocketServerInstance();
    const port = 20000 + Math.floor(Math.random() * 40000);
    const code = Array.from(cryptoFramework.createRandom().generateRandomSync(32).data)
      .map((byte: number) => byte.toString(16).padStart(2, '0')).join('');
    await server.listen({ address: '127.0.0.1', family: 1, port: port });
    const servers: socket.TCPSocketServer[] = [server];
    // localhost 在部分设备上先解析为 IPv6；只补充 ::1，绝不监听所有网络接口。
    const ipv6 = socket.constructTCPSocketServerInstance();
    try { await ipv6.listen({ address: '::1', family: 2, port: port }); servers.push(ipv6); }
    catch (_) { try { await ipv6.close(); } catch (_) {} }
    const connections: socket.TCPSocketConnection[] = [];
    const connectionTimers: number[] = [];
    let done = false;
    let exchanging = false;
    let resolveLogin: (session: HuaweiSession) => void = () => {};
    let rejectLogin: (error: Error) => void = () => {};
    const result = new Promise<HuaweiSession>((resolve, reject) => { resolveLogin = resolve; rejectLogin = reject; });
    let timer = 0;
    const finish = async (session?: HuaweiSession, error?: Error): Promise<void> => {
      if (done) return;
      done = true; clearTimeout(timer); this.cancelled = undefined;
      for (const deadline of connectionTimers) clearTimeout(deadline);
      for (const connection of connections) { try { await connection.close(); } catch (_) {} }
      for (const listener of servers) { try { await listener.close(); } catch (_) {} }
      if (session) resolveLogin(session); else rejectLogin(error ?? new Error('华为授权已取消'));
    };
    this.cancelled = () => { finish(); };
    const accept = (connection: socket.TCPSocketConnection): void => {
      if (done || connections.length >= 16) { connection.close().catch(() => {}); return; }
      connections.push(connection);
      let received = '';
      let receivedBytes = 0;
      let handled = false;
      const connectionTimer = setTimeout(() => {
        handled = true; connection.close().catch(() => {});
      }, 10000);
      connectionTimers.push(connectionTimer);
      connection.on('message', async (message: socket.SocketMessageInfo) => {
        if (done || handled || exchanging) return;
        try {
          // 先按实际字节数限流，再解码和拼接，避免大分片或多字节字符绕过内存边界。
          receivedBytes += message.message.byteLength;
          if (receivedBytes > 16384) throw new Error('登录回调过大');
          received += new util.TextDecoder('utf-8').decodeToString(new Uint8Array(message.message));
          const request = parseLoginRequest(received, port, code);
          if (!request) return;
          handled = true; clearTimeout(connectionTimer);
          const cors = 'Access-Control-Allow-Origin: ' + AUTH_ORIGIN + '\r\n' +
            'Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: content-type\r\n' +
            'Access-Control-Allow-Private-Network: true\r\n';
          if (request.preflight) {
            await connection.send({ data: 'HTTP/1.1 204 No Content\r\n' + cors + 'Content-Length: 0\r\nConnection: close\r\n\r\n' });
            await connection.close(); return;
          }
          if (request.cancelled) {
            try { await connection.send({ data: loginResponse('cancelled') }); } catch (_) {}
            await finish(); return;
          }
          exchanging = true;
          const session = await this.exchange(request.token);
          if (done) return;
          // 账号核验成功后，浏览器关闭/响应发送失败不能回滚已经完成的授权。
          try { await connection.send({ data: loginResponse('success') }); } catch (_) {}
          await finish(session);
        } catch (_) {
          if (done) return;
          handled = true; clearTimeout(connectionTimer);
          try { await connection.send({ data: loginResponse('failed') }); } catch (_) {}
          try { await connection.close(); } catch (_) {}
          if (exchanging) await finish(undefined, new Error('华为授权未完成，请返回应用重试'));
        }
      });
    };
    for (const listener of servers) listener.on('connect', accept);
    timer = setTimeout(() => { finish(undefined, new Error('等待华为授权超时，请重试')); }, 180000);
    try {
      await context.startAbility({ action: 'ohos.want.action.viewData', entities: ['entity.system.browsable'],
        uri: AUTH_PAGE + '&port=' + port + '&code=' + code });
    } catch (_) { await finish(undefined, new Error('无法打开华为授权页面')); }
    return result;
  }
}
