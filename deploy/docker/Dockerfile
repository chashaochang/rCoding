FROM node:22-bookworm-slim AS base

ARG CODEX_VERSION=0.140.0
ARG GATEWAY_WORKDIR=/app/services/gateway

ENV DEBIAN_FRONTEND=noninteractive
ENV GATEWAY_DATA_DIR=/app/data
ENV GATEWAY_ALLOWED_PATHS=/data
ENV CODEX_APP_SERVER_PORT=8899
ENV CODEX_APP_SERVER_STARTUP_TIMEOUT_MS=60000
ENV CLAUDE_HOME=/root/.claude
ENV GATEWAY_ENABLE_CLAUDE_CODE=false
ENV GATEWAY_PORT=8787

WORKDIR /app

# 这里保持镜像尽量简单，只安装运行 gateway、codex CLI 和 Claude Agent SDK 的必要组件。
# Claude Code 可执行文件由 `@anthropic-ai/claude-agent-sdk` 的可选平台包随 gateway 依赖安装。
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl git openssh-client tini \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g @openai/codex@${CODEX_VERSION}

FROM base AS builder

COPY services/gateway/package*.json ${GATEWAY_WORKDIR}/
WORKDIR ${GATEWAY_WORKDIR}
RUN npm ci

COPY services/gateway ${GATEWAY_WORKDIR}

# 先在 builder 里完成编译，再裁剪为生产依赖。
# 最终 runtime 阶段只复制 dist、生产依赖和运行时需要的版本文档，不再保留 src 源码。
RUN npm run build \
  && npm prune --omit=dev

FROM base AS runtime

WORKDIR ${GATEWAY_WORKDIR}

COPY --from=builder ${GATEWAY_WORKDIR}/package*.json ./
COPY --from=builder ${GATEWAY_WORKDIR}/node_modules ./node_modules
COPY --from=builder ${GATEWAY_WORKDIR}/dist ./dist

# runtime 镜像只保留执行需要的 JS 产物和生产依赖。
# 这里额外裁剪依赖包自带的 TS 源码、声明文件、source map 和测试目录，避免离线包继续携带源码内容。
RUN find ./dist -type f \( -name '*.test.js' -o -name '*.spec.js' \) -delete \
  && find ./node_modules -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.map' -o -name '*.test.js' -o -name '*.spec.js' \) -delete \
  && find ./node_modules -type d \( -name test -o -name tests -o -name __tests__ \) -prune -exec rm -rf '{}' + \
  && find ./node_modules -type d -empty -delete

# 运行时仍需要读取本地版本清单、release notes 和 gateway 升级说明；
# 保留 deploy/version 即可，不需要把整个仓库源码继续塞进最终镜像。
COPY deploy/version /app/deploy/version

ENV NODE_ENV=production

RUN mkdir -p /app/data

EXPOSE 8787

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/index.js"]
