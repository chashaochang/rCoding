# Relay 内测运行说明

本文适用于通过自建或内测 Relay 提供远程访问的环境。当前 Relay 已启用 **`rcodex-e2ee-v1` 端到端加密（E2EE）** 与严格防降级策略，Relay 节点仅负责按 `gatewayId` 路由密文信封，无法读取业务请求路径、`Authorization` 凭据、提示词、代码 Diff、文件内容或 WebSocket 实时流消息。

## 端到端加密架构（`rcodex-e2ee-v1`）

- **长期身份密钥（Anti-MITM）**：Gateway 在首次启用 Relay 时于 `relay-identity.json`（权限 `0600`）中生成并持久化 ECDSA P-256 长期身份密钥对，私钥绝不离开宿主机；每次握手对双方临时公钥与随机 Nonce 的 Transcript 签名。
- **信任锚定（Key Pinning）**：
  - 移动端扫描 Gateway 二维码配对时通过带外 `e2eePk` 参数直接绑定公钥；
  - 局域网直连 `/healthz` 探活时自动绑定公钥；
  - 首次手工输入 Relay 地址访问（Web Console / Desktop / Mobile）时需核对 6 组安全码（Safety Number）确认后绑定；后续公钥突变将触发硬拦截告警。
- **前向保密与对称加密**：ECDH P-256 临时密钥协商 + HKDF-SHA256 双向密钥派生 + AES-256-GCM 认证加密；HTTP RPC 统一走 `POST /e2ee/rpc`（64 位滑动防重放窗口支持并发请求），WebSocket 统一走 `WSS /e2ee/ws`（每条流独立 `streamNonce` 派生专属子密钥 + 严格递增序号）。
- **严格防降级（默认开启）**：Relay（`RELAY_REQUIRE_E2EE`，默认 `true`）与 Gateway 双侧默认拒绝经由 Relay 传入的明文业务路由（HTTP 返回 `426 Upgrade Required` / `relay_e2ee_required`，WebSocket 返回关闭码 `4426`），仅放行 `/healthz`、`/e2ee/*` 以及 Web Console 静态壳资源（`/`、`/console/*`）。局域网直连自动跳过 E2EE，保持零开销。
- **剩余边界**：通过公网 Relay 打开 Web Console 时，静态 HTML/JS 壳资源本身经 Relay 下发（移动端 App 与本机桌面端不受此边界影响）；对极高安全要求场景，仍建议优先使用移动 App 或自建可信 Relay。

## 架构边界

```text
移动 App -- HTTPS/WSS --> Relay <-- WSS 出站长连接 -- Gateway
                              |
                         PostgreSQL
```

- Gateway 默认关闭远程访问，配置服务地址不代表用户同意开启。
- 用户必须在 Gateway Console 的“远程访问”中主动开启；关闭后立即停止 Relay 连接。
- 一个 Gateway 计为一个用户，App 连接只用于活跃度和并发统计。
- Relay 不保存请求正文、响应正文、会话内容、Authorization、App IP 或工作区信息。
- PostgreSQL 是唯一持久化后端，不提供 JSON、SQLite 或内存降级。
- Relay 公网入口使用独立单域名，例如 `relay.rcodex.org`（不要与既有其他服务共用站点或反向代理）。

## 前置条件

- Node.js 22 或更高版本。
- PostgreSQL 15 或更高版本。
- 单个 Relay 域名，例如 `relay.rcodex.org`，DNS A/AAAA 记录指向 Relay 公网服务器。
- 由反向代理终止 HTTPS/WSS。公网 Relay 与远程 PostgreSQL 都必须使用 TLS。
- 独立数据库账号，允许创建表、索引并执行迁移锁。

建议为内测创建独立数据库：

```sql
CREATE USER rcoding_relay WITH PASSWORD 'replace-with-a-strong-password';
CREATE DATABASE rcoding_relay OWNER rcoding_relay;
```

资源受限的单机内测环境可以复用同一 PostgreSQL 实例，但必须继续使用独立账号和独立数据库，不能把 Relay 表写入其他业务数据库或 schema。切换前先做可恢复备份并核对表数、行数；既有 PostgreSQL 容器不应为 Relay 重建或重启。若 Relay 运行在宿主机、PostgreSQL 只存在于 Docker 网络，可用只监听宿主机 loopback 的轻量 TCP 桥连接 Docker 服务名，不能把 PostgreSQL 端口暴露到公网，也不能据此放宽远程数据库 TLS 规则。

## Relay 配置

最小环境变量：

```bash
RELAY_HOST=127.0.0.1
RELAY_PORT=8790
RELAY_PUBLIC_BASE_DOMAIN=relay.rcodex.org
RELAY_PUBLIC_GATEWAY_URL=wss://relay.rcodex.org/relay/gateway
RELAY_ADMIN_TOKEN=replace-with-a-long-random-token
RELAY_DATABASE_URL=postgresql://rcoding_relay:password@127.0.0.1:5432/rcoding_relay
RELAY_DATABASE_POOL_MAX=10
RELAY_REQUIRE_E2EE=true
```

远程 PostgreSQL 默认启用 TLS，显式设置 `RELAY_DATABASE_SSL=false` 会被拒绝。只有 `127.0.0.1`、`localhost` 和 `::1` 开发数据库允许关闭 TLS。

构建和前台启动：

```bash
cd services/relay
npm install
npm run build
npm start
```

Relay 会先连接 PostgreSQL、执行迁移并加载最多 `100` 个 Gateway 到鉴权缓存，完成后才监听端口。数据库不可用时启动失败是预期行为。

公网反向代理只需覆盖单域名。以 Caddy 为例：

```caddyfile
relay.rcodex.org {
  reverse_proxy 127.0.0.1:8790
}
```

Nginx 单层本机反向代理示例：

```nginx
server {
  listen 443 ssl;
  server_name relay.rcodex.org;

  client_max_body_size 20m;

  location / {
    proxy_pass http://127.0.0.1:8790;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
  }
}
```

Relay 只在 TCP 对端是 loopback 时信任单个、合法的 `X-Forwarded-For` 地址；代理链、非法值和非本机直连请求均使用 socket 来源。Nginx 必须像上例一样覆盖该请求头，不能透传客户端自带值，避免伪造来源绕过自动注册限流。多层代理不在当前内测范围内。

控制面固定使用 `/healthz`、`/admin`、`/relay/enrollments` 和 `/relay/gateway`。Gateway 数据面地址为 `https://relay.rcodex.org/<gatewayId>`，其中首段必须匹配 `gw-[a-f0-9]{16}`；HTTP、App WebSocket 和 Console WebSocket 都由同一个反向代理入口转发，不需要通配 DNS 或通配证书。

## Gateway 自动注册

Relay 不再由管理员创建或发放 Gateway 凭据。用户在 Gateway Console 主动开启远程访问后，Gateway 会创建本机身份并调用根域的 `POST /relay/enrollments` 自动注册；注册成功后立即建立长连接。

自动注册控制面默认边界：

- 请求正文最大 `8 KiB`。
- 每来源每小时最多 `5` 次尝试，来源只以 SHA-256 哈希存在进程内存。
- 来源表最多 `2,000` 项，过期后清理；达到上限时拒绝新来源。
- 一个安装身份只映射一个 Gateway，重复申请返回同一 `gatewayId`。
- 管理员禁用后，同一安装身份不能通过重新申请绕过。
- Relay 仅保存安装 ID、安装密钥和 Gateway Token 的 SHA-256 哈希。

## Gateway 配置和用户开关

用户 Gateway 只需要配置 Relay 服务地址：

```bash
GATEWAY_RELAY_URL=wss://relay.rcodex.org/relay/gateway
```

配置完成后 Gateway 仍保持远程访问关闭；用户需要进入 Gateway Console 主动开启。首次开启会生成权限为 `0600` 的 `relay-identity.json`，网络失败或响应丢失后继续复用同一身份草稿，避免重复计为多个用户。`relay-preference.json` 只保存版本号和 `enabled` 布尔值。

用户关闭后立即取消注册或重连任务并断开现有连接，但不会删除身份；下次开启直接复用。旧版完整四项配置会迁入身份文件，作为一个兼容周期内的过渡方案。

## 健康和管理检查

```bash
curl 'https://relay.rcodex.org/healthz'
curl 'https://relay.rcodex.org/admin/api/summary' \
  -H 'Authorization: Bearer <admin-token>'
curl 'https://relay.rcodex.org/admin/api/analytics?range=24h' \
  -H 'Authorization: Bearer <admin-token>'
```

趋势范围只支持 `24h`、`7d` 和 `30d`。管理后台每 30 秒刷新，不允许任意时间范围或无界明细导出。

## 数据规模和保留

- 默认注册 Gateway 上限 `100`，在线 Gateway 上限 `50`。
- 自动注册请求上限 `8 KiB`，每来源每小时 `5` 次，来源表最多 `2,000` 项。
- 默认 App WebSocket 总上限 `100`、每 Gateway `5`。
- 默认在途 HTTP 请求总上限 `500`、每 Gateway `20`。
- 请求体上限 `20 MiB`，慢连接待发送数据上限 `8 MiB`。
- PostgreSQL 连接池默认 `10`。
- 小时趋势保留 `48` 小时；日趋势和唯一活跃记录保留 `90` 天。
- 高频事件在内存聚合，最多每 `5` 秒写入；管理查询最多返回 `30` 个趋势点。

## 内测验收

先完成 Relay 与 Gateway 构建，再运行真实 PostgreSQL 冒烟：

```bash
cd services/relay && npm run build
cd ../gateway && npm run build
cd ../..
RELAY_TEST_DATABASE_URL='postgresql://relay_test:password@127.0.0.1:5432/relay_test' \
node scripts/relay_internal_beta_smoke.mjs
```

脚本为每次运行创建随机 schema，从用户开启动作验证自动注册、幂等、路径 HTTP、路径 `/ws`、路径 `/console-ws`、关闭保留身份、管理员禁用防绕过和趋势统计，验证结束后删除。未设置 `RELAY_TEST_DATABASE_URL` 时脚本直接失败，不会切换到 JSON 或内存存储。

## 暂不开放公网正式服务

正式开放前至少还需要完成：

- App、Gateway 和用户关系的设备级绑定、撤销与轮换流程。
- TLS 证书、密钥轮换、备份恢复、告警、容量压测和故障演练。
- 管理面访问控制、审计和独立网络边界。

在这些条件完成前，只允许受控内测，不得把当前实现描述为公开生产能力。
