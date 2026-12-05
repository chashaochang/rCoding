# rCoding Docker 新手部署手册

这份手册面向第一次部署 rCoding 的用户。目标是：在一台自己的电脑或服务器上运行 Gateway，然后用 Android App 连接它。

普通用户可按照[快速开始](../../README.md#快速开始)安装 Gateway。

Docker 仅保留给 NAS、隔离运行、企业镜像和离线容器交付场景。

## 你最终会得到什么

- 一个运行中的 Gateway 容器，默认端口 `8787`。
- 一个持久化数据目录 `gateway-data/`，保存会话、审批、token 账本等数据。
- Android App 可以用 `http://<服务器IP>:8787` 登录 Gateway。

## 关于 Docker 镜像 tag

在仓库根目录构建镜像，使用与部署配置中 `RCODING_GATEWAY_IMAGE` 一致的 tag：

```bash
./scripts/package_gateway_image.sh 1.2.58
```

不要写成 `lastest`，这是拼写错误，Docker 不会自动识别。

`latest` 是可以用的，但必须满足两个条件：

- Docker Hub 上确实推送了 `rcodinglab/rcoding-gateway:latest` 这个 tag。
- 你接受它每次 `docker compose pull` 可能拉到不同版本。

rCoding 默认建议固定版本号，例如 `1.2.5`。这样出问题时能明确知道当前运行的是哪个版本，也方便回滚。

## 部署前准备

在服务器上确认 Docker 可用：

```bash
docker version
docker compose version
```

确认 Codex 已经在宿主机登录过：

```bash
codex --version
ls ~/.codex
```

准备一个工作区目录，例如：

```bash
sudo mkdir -p /data
sudo chown -R "$USER:$USER" /data
```

## 创建部署目录

```bash
mkdir -p ~/rcoding-deploy
cd ~/rcoding-deploy
mkdir -p gateway-data
```

把仓库里的两个文件放到这个目录：

- `deploy/docker/docker-compose.yml`
- `deploy/docker/.env.example`

如果你就在仓库机器上操作，可以直接复制：

```bash
cp /data/remote_vibecoding_app/deploy/docker/docker-compose.yml ./docker-compose.yml
cp /data/remote_vibecoding_app/deploy/docker/.env.example ./.env
```

如果你是在另一台机器部署，把这两个文件传过去后，也把 `.env.example` 改名为 `.env`。

如果你没有拿到现成文件，也可以直接创建下面这个目录结构，然后复制后文的完整文件内容：

```text
rcoding-deploy/
├── .env
├── docker-compose.yml
└── gateway-data/
```

```bash
mkdir -p ~/rcoding-deploy/gateway-data
cd ~/rcoding-deploy
touch .env docker-compose.yml
```

## 完整 `.env` 文件

把下面内容保存为 `~/rcoding-deploy/.env`。至少要把用户名、工作区路径、登录账号、登录密码和 `GATEWAY_AUTH_TOKEN` 改成自己的值。

```bash
# 镜像版本。建议固定版本，便于排查和回滚。
RCODING_GATEWAY_IMAGE=rcodinglab/rcoding-gateway:1.2.5
RCODING_CONTAINER_NAME=rcoding-gateway

# 宿主机 Codex 资料目录。必须换成你机器上真实存在的绝对路径。
# Compose 会用 Docker volume 承载容器内 /root/.codex，只单独挂入登录态和 sessions。
RCODING_CODEX_HOME_HOST_PATH=/home/你的用户名/.codex
RCODING_CLAUDE_HOME_HOST_PATH=/home/你的用户名/.claude

# 宿主机工作区和容器内工作区。Linux 新手建议先保持 `/data`。
RCODING_WORKSPACE_HOST_PATH=/data
RCODING_WORKSPACE_CONTAINER_PATH=/data
RCODING_GATEWAY_DATA_HOST_PATH=./gateway-data

# Gateway 基础配置。
GATEWAY_PORT=8787
GATEWAY_NAME=rcoding-gateway
GATEWAY_VERSION=1.2.5
GATEWAY_ALLOWED_PATHS=/data
GATEWAY_UPDATE_MANIFEST_URL=https://dl.rcoding.hmos.site/rcoding/version.json
CODEX_APP_SERVER_PORT=8899
CODEX_APP_SERVER_STARTUP_TIMEOUT_MS=60000

# App 模型选择列表。留空也可以，Gateway 会尝试读取服务器 Codex 实际可用模型。
CODEX_AVAILABLE_MODELS=

# Claude Code 默认关闭；确认宿主机 Claude 可用后再打开。
GATEWAY_ENABLE_CLAUDE_CODE=false
CLAUDE_COMMAND=claude
CLAUDE_DEFAULT_MODEL=claude-sonnet-4-6
CLAUDE_AVAILABLE_MODELS=claude-fable-5 claude-opus-4-8 claude-opus-4-7 claude-opus-4-6 claude-sonnet-4-6
CLAUDE_PERMISSION_MODE=default
CLAUDE_AUTO_APPROVE=false

# 登录认证。请务必改成自己的账号、强密码和长随机 token。
GATEWAY_AUTH_USERNAME=你的登录账号
GATEWAY_AUTH_PASSWORD=你的登录密码
GATEWAY_AUTH_TOKEN=换成一串很长的随机字符串
```

注意：

- `RCODING_CODEX_HOME_HOST_PATH` 必须指向宿主机真实的 Codex 资料目录。
- Compose 会让 `/root/.codex` 使用 named volume，并把宿主机 `sessions`、`auth.json`、`config.toml` 等单独挂进来；Windows 下不要改回整目录挂载 `/root/.codex`。
- `RCODING_WORKSPACE_HOST_PATH` 是 Gateway 能操作的代码目录。
- `GATEWAY_ALLOWED_PATHS` 要和容器内工作区路径一致，默认 `/data`。
- `GATEWAY_AUTH_TOKEN` 不要用示例值。

如果暂时不用 Claude Code，保持：

```bash
GATEWAY_ENABLE_CLAUDE_CODE=false
```

## 完整 `docker-compose.yml` 文件

把下面内容保存为 `~/rcoding-deploy/docker-compose.yml`。

```yaml
services:
  gateway:
    image: ${RCODING_GATEWAY_IMAGE}
    container_name: ${RCODING_CONTAINER_NAME}
    restart: unless-stopped
    ports:
      - "${GATEWAY_PORT}:${GATEWAY_PORT}"
    environment:
      GATEWAY_HOST: 0.0.0.0
      GATEWAY_PORT: ${GATEWAY_PORT}
      GATEWAY_NAME: ${GATEWAY_NAME}
      GATEWAY_VERSION: ${GATEWAY_VERSION}
      GATEWAY_DATA_DIR: /app/data
      GATEWAY_ALLOWED_PATHS: ${GATEWAY_ALLOWED_PATHS}
      GATEWAY_UPDATE_MANIFEST_URL: ${GATEWAY_UPDATE_MANIFEST_URL}
      GATEWAY_AUTH_USERNAME: ${GATEWAY_AUTH_USERNAME}
      GATEWAY_AUTH_PASSWORD: ${GATEWAY_AUTH_PASSWORD}
      GATEWAY_AUTH_TOKEN: ${GATEWAY_AUTH_TOKEN}
      CODEX_COMMAND: codex
      CODEX_APP_SERVER_PORT: ${CODEX_APP_SERVER_PORT}
      CODEX_APP_SERVER_STARTUP_TIMEOUT_MS: ${CODEX_APP_SERVER_STARTUP_TIMEOUT_MS}
      CODEX_AVAILABLE_MODELS: ${CODEX_AVAILABLE_MODELS}
      GATEWAY_ENABLE_CLAUDE_CODE: ${GATEWAY_ENABLE_CLAUDE_CODE}
      CLAUDE_COMMAND: ${CLAUDE_COMMAND}
      CLAUDE_HOME: /root/.claude
      CLAUDE_DEFAULT_MODEL: ${CLAUDE_DEFAULT_MODEL}
      CLAUDE_AVAILABLE_MODELS: ${CLAUDE_AVAILABLE_MODELS}
      CLAUDE_PERMISSION_MODE: ${CLAUDE_PERMISSION_MODE}
      CLAUDE_AUTO_APPROVE: ${CLAUDE_AUTO_APPROVE}
    volumes:
      - ${RCODING_GATEWAY_DATA_HOST_PATH}:/app/data
      - rcoding-codex-home:/root/.codex
      - ${RCODING_CODEX_HOME_HOST_PATH}/sessions:/root/.codex/sessions
      - ${RCODING_CODEX_HOME_HOST_PATH}/auth.json:/root/.codex/auth.json
      - ${RCODING_CODEX_HOME_HOST_PATH}/config.toml:/root/.codex/config.toml
      - ${RCODING_CODEX_HOME_HOST_PATH}/version.json:/root/.codex/version.json
      - ${RCODING_CODEX_HOME_HOST_PATH}/installation_id:/root/.codex/installation_id
      - ${RCODING_CODEX_HOME_HOST_PATH}/.codex-global-state.json:/root/.codex/.codex-global-state.json
      - ${RCODING_CLAUDE_HOME_HOST_PATH}:/root/.claude
      - ${RCODING_WORKSPACE_HOST_PATH}:${RCODING_WORKSPACE_CONTAINER_PATH}
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://127.0.0.1:${GATEWAY_PORT}/healthz"]
      interval: 15s
      timeout: 5s
      retries: 5

volumes:
  rcoding-codex-home:
```

## 启动 Gateway

```bash
docker compose pull
docker compose up -d
```

查看容器：

```bash
docker compose ps
```

查看日志：

```bash
docker compose logs -f gateway
```

## 验证 Gateway

在服务器上执行：

```bash
curl http://127.0.0.1:8787/healthz
curl http://127.0.0.1:8787/rcoding/version.json
```

在手机所在网络能访问服务器时，App 里填写：

- 网关地址：`http://服务器IP:8787`
- 账号：`.env` 里的 `GATEWAY_AUTH_USERNAME`
- 密码：`.env` 里的 `GATEWAY_AUTH_PASSWORD`

网关地址不要带 `/auth/login`，只填到端口即可。

## 升级

升级到新版本时，编辑 `.env`：

```bash
RCODING_GATEWAY_IMAGE=rcodinglab/rcoding-gateway:<新版本>
GATEWAY_VERSION=<新版本>
```

然后执行：

```bash
docker compose pull
docker compose up -d
```

如果要回滚，把两个版本号改回旧版本，再执行同样命令。

## 常见问题

### App 连不上 Gateway

先在服务器上确认 Gateway 正常：

```bash
curl http://127.0.0.1:8787/healthz
```

再在同一局域网的电脑上访问：

```bash
curl http://服务器IP:8787/healthz
```

如果服务器本机能访问，局域网不能访问，通常是防火墙或路由问题。

### 登录失败

检查 `.env`：

- `GATEWAY_AUTH_USERNAME`
- `GATEWAY_AUTH_PASSWORD`
- `GATEWAY_AUTH_TOKEN`

修改后需要重启：

```bash
docker compose up -d
```

### Gateway 找不到工作区

检查这三项是否匹配：

```bash
RCODING_WORKSPACE_HOST_PATH=/data
RCODING_WORKSPACE_CONTAINER_PATH=/data
GATEWAY_ALLOWED_PATHS=/data
```

如果你的代码在 `/home/me/projects`，可以改成：

```bash
RCODING_WORKSPACE_HOST_PATH=/home/me/projects
RCODING_WORKSPACE_CONTAINER_PATH=/workspace
GATEWAY_ALLOWED_PATHS=/workspace
```

App 里选择目录时看到的是容器内路径，也就是 `/workspace`。

### Gateway 不能使用 Codex

确认宿主机已经登录 Codex，并且 `.env` 挂载路径正确：

```bash
ls ~/.codex
```

容器里会把这个目录下的 `sessions`、`auth.json`、`config.toml` 等挂到 `/root/.codex`。如果路径写错，Gateway 能启动，但 Codex 会没有登录态。

### 想用 latest

可以，但不建议新手默认使用。正确拼写是：

```bash
RCODING_GATEWAY_IMAGE=rcodinglab/rcoding-gateway:latest
```

前提是维护者已经推送了 `latest` tag。否则 `docker compose pull` 会提示找不到镜像。

固定版本更稳：

```bash
RCODING_GATEWAY_IMAGE=rcodinglab/rcoding-gateway:1.2.5
```
