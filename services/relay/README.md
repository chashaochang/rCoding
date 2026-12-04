# rCoding Relay

rCoding Relay 是仅供内测的独立公网转发服务。Gateway 主动建立出站 WebSocket，移动 App 使用 `https://relay.rcodex.org/<gatewayId>` 访问既有 HTTP 和 WebSocket 接口。

公网入口使用独立单域名（例如 `relay.rcodex.org`），请勿与其他服务共用域名、别名或反向代理入口。

当前版本不提供端到端加密，Relay 进程在转发时技术上可接触明文，因此只允许部署在项目方控制的内测环境；请求正文、响应正文和认证凭据不得写入日志或持久化。

## 存储要求

PostgreSQL 是唯一持久化后端。`RELAY_DATABASE_URL` 缺失、迁移失败或数据库不可用时，Relay 会拒绝监听端口；没有 JSON 文件、内存数据库或自动降级模式。

启动时会自动执行幂等迁移，创建 Gateway 注册、累计计数、趋势桶和唯一活跃记录。Gateway 在用户主动开启远程访问后自动注册；数据库只保存安装 ID、安装密钥和 Gateway Token 的 SHA-256 哈希。

## 本地启动

```bash
cd services/relay
npm install
npm run build

RELAY_PUBLIC_BASE_DOMAIN=relay.rcodex.org \
RELAY_PUBLIC_GATEWAY_URL=wss://relay.rcodex.org/relay/gateway \
RELAY_ADMIN_TOKEN='replace-with-a-long-random-token' \
RELAY_DATABASE_URL='postgresql://relay:password@127.0.0.1:5432/relay' \
npm start
```

常用配置：

- `RELAY_HOST`：监听地址，默认 `127.0.0.1`。
- `RELAY_PORT`：监听端口，默认 `8790`。
- `RELAY_PUBLIC_BASE_DOMAIN`：Relay 单域名，例如 `relay.rcodex.org`，不带协议和路径。
- `RELAY_PUBLIC_GATEWAY_URL`：返回给 Gateway 的 WebSocket 地址，默认 `wss://<根域>/relay/gateway`；`ws://` 仅允许 loopback。
- `RELAY_ADMIN_TOKEN`：管理后台 Bearer Token，至少 12 个字符。
- `RELAY_DATABASE_URL`：必填 PostgreSQL URL。
- `RELAY_DATABASE_POOL_MAX`：连接池上限，默认 `10`。
- `RELAY_DATABASE_SSL`：远程数据库必须为 `true`；loopback 开发数据库默认关闭 TLS。
- `RELAY_MAX_REGISTERED_GATEWAYS`：注册用户上限，默认 `100`。
- `RELAY_MAX_ONLINE_GATEWAYS`：同时在线 Gateway 上限，默认 `50`。
- `RELAY_MAX_APP_WEBSOCKETS`：App WebSocket 总上限，默认 `100`。
- `RELAY_ENROLLMENT_BODY_BYTES`：自动注册请求正文上限，默认 `8 KiB`。
- `RELAY_ENROLLMENT_ATTEMPTS_PER_HOUR`：每来源每小时注册尝试上限，默认 `5`。
- `RELAY_ENROLLMENT_MAX_SOURCES`：进程内注册限流来源表上限，默认 `2,000`。

`/admin` 是内置管理后台，提供注册、启用、停用、在线、活跃、新增、请求、错误率、上下行流量和连接峰值趋势。Gateway 由用户开启后自动注册，后台不创建或展示明文凭据，只负责查看、停用、恢复和断开。趋势 API 只接受 `24h`、`7d`、`30d`，页面每 30 秒刷新一次。

Relay 控制面固定使用 `/healthz`、`/admin`、`/relay/enrollments` 和 `/relay/gateway`。Gateway 数据面只接受首段匹配 `gw-[a-f0-9]{16}` 的路径，例如 `/gw-1234567890abcdef/console`、`/gw-1234567890abcdef/ws`；无需通配 DNS 或通配 TLS 证书。

## 验证

单元测试和构建：

```bash
npm test
npm run build
```

真实 PostgreSQL 冒烟必须显式提供隔离测试数据库：

```bash
RELAY_TEST_DATABASE_URL='postgresql://relay_test:password@127.0.0.1:5432/relay_test' \
node ../../scripts/relay_internal_beta_smoke.mjs
```

脚本会创建随机 schema，从用户开启动作验证自动注册、重复幂等、路径 HTTP、`/ws`、`/console-ws`、用户关闭后保留身份、管理员禁用防绕过、管理趋势和敏感信息边界，结束后删除该 schema。不要指向包含重要业务表且不允许创建/删除 schema 的数据库账号。

## 数据与性能边界

- 一个 Gateway 计为一个用户；App WebSocket 只计连接活跃度，不重复计用户。
- 自动注册请求最大 `8 KiB`，每来源每小时默认最多 `5` 次；来源表最多 `2,000` 项且只保存来源哈希。
- Gateway 鉴权使用最多 `100` 项内存缓存，业务转发热路径不逐请求查询 PostgreSQL。
- 高频累计计数和趋势最多每 `5` 秒批量落库。
- 待写趋势桶、活跃记录和 Gateway 更新均有固定上限，数据库异常时不会无限占用内存。
- 小时桶保留 `48` 小时；日桶和唯一活跃记录保留 `90` 天；清理最多每 `6` 小时执行一次，每表每次最多删除 `1000` 行。
- 24 小时、7 天、30 天趋势最多分别返回 `24`、`7`、`30` 个点。

内测运行与部署说明见 `docs/deploy/relay-internal-beta.md`。
