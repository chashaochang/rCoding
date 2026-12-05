# rCoding Gateway

rCoding Gateway 是运行在用户自己电脑或服务器上的连接层。它把本地 Codex、研发目录和会话数据安全地提供给 rCoding Console 与移动端，让用户可以在浏览器、手机和通知渠道中继续同一项工作，同时保留对模型、目录和运行权限的控制。

## 核心能力

- 远程查看、创建、继续和管理 Codex 研发会话，并同步模型输出、命令、文件改动、授权请求和子 Agent 状态。
- 支持无需项目目录的日常助手会话，以及保留原 Codex thread 的历史会话导入和继续执行。
- 提供会话级模型、推理强度、Fast 模式和访问权限控制，权限仍由 Gateway 服务端校验。
- 支持定时任务、LLM 执行和出站通知；微信 iLink 可直接配置，飞书通过可选插件按需安装。
- 内置 Gateway Console、健康检查、后台服务管理、版本更新和诊断命令。

Gateway 运行在用户自己的设备上，工作区、会话历史、Provider、Codex 登录态和通知渠道凭据都由该 Gateway 管理；是否开放公网访问取决于用户自己的部署方式。

## 可选远程访问

Gateway 可以通过项目方内测 Relay 建立出站连接，让移动 App 在外网访问本机 Gateway。该能力默认关闭：配置服务地址或升级 Gateway 都不会自动连接，用户必须在 Gateway Console 的“远程访问”中主动开启。

配置项：

```bash
GATEWAY_RELAY_URL=wss://relay.example.com/relay/gateway
```

公网地址必须使用 `wss://`；只有本机开发地址允许 `ws://`。用户开启后，Gateway 自动生成本机身份、向 Relay 注册并连接，不需要管理员创建或发放凭据。身份保存在 Gateway 数据目录的 `relay-identity.json`，权限为 `0600`；用户开关保存在 `relay-preference.json`。关闭远程访问后会立即断开并停止重试，但保留身份供下次直接恢复，扫码连接继续使用局域网地址。

旧版四项 Relay 配置仍兼容一个迁移周期：当 Gateway ID、Token 和公网地址完整存在时，会迁入身份文件，不会重新注册。Console 和日志不会返回或显示 Token、安装密钥。

当前 Relay 仅供受控内测，尚未提供端到端加密和设备级绑定，不应开放为公共生产服务。Relay 运行与 PostgreSQL 要求见 `docs/deploy/relay-internal-beta.md`。

## 安装与升级

### 模型能力

Gateway 的 npm 包内置模型推理与速度规则，安装后直接使用；后续升级会自动补充新型号并更新未手工修改的规则，普通用户无需自行维护 JSON。内置规则覆盖 Codex、Claude Code 和远端 DeepSeek Harness 的已核对型号；没有可靠规则的型号使用固定三档推理和标准速度。

如需调整，可在 Console 的“Provider”页面打开“模型能力”，搜索、添加、编辑或删除型号规则，也可切换到 JSON 编辑。规则按运行方式和完整型号精确匹配，不推断别名、前缀或大小写。Codex 官方与 OpenAI 兼容共用 Codex 规则；账号、API Key、模型名单与运行实例仍各自隔离，修改规则不会增加 Provider 的可用模型。

```json
{
  "schemaVersion": 1,
  "fallback": { "efforts": ["low", "medium", "high"], "serviceTiers": ["standard"] },
  "models": [
    { "protocol": "codex", "model": "your-exact-model", "efforts": ["low", "high"], "defaultEffort": "high", "serviceTiers": ["standard", "fast"] },
    { "protocol": "claude-code", "model": "your-other-model", "efforts": [], "serviceTiers": ["standard"] }
  ]
}
```

`protocol` 支持 `codex`、`claude-code`、`pi-agent`、`deepseek-harness`。未匹配型号固定提供 `low / medium / high`；`efforts: []` 关闭推理设置；只有明确填写 `defaultEffort` 才使用该默认档位，它必须属于对应档位列表。Codex 与 Claude Code 使用各自允许的档位，PI Agent 与远端 DeepSeek Harness 可以填写原生档位；本地 Harness 不展示其无法发送的参数。

速度分标准与 Fast 两档。`serviceTiers` 只接受 `["standard"]` 或 `["standard", "fast"]`，缺省就是仅标准，fallback 也只能标准；当前只有 `codex` 协议有 Fast 执行通道，其他运行方式只允许标准。此列表只是可选能力，没有默认 Fast 字段：新会话默认标准，必须在会话中主动选择 Fast 才发送 `priority`；切回标准会清除该选择。推理默认档位、上游速度字段和相似型号都不能自动开启 Fast。Fast 可能增加用量，OpenAI 兼容端点是否实际提供加速取决于该服务。

保存后，后续任务使用新规则，正在执行或等待审批的任务不会被中断。若 Codex 实例仍在忙，新执行请求可能提示稍后重试，空闲后会自动应用新规则。多人维护的保存冲突和校验失败会保留草稿，不覆盖现有规则。

包内 `dist/model-reasoning-policy.json` 是发版基础，实际配置保存在 Gateway 数据目录的 `model-reasoning-policy.json`，其中 `policy` 是页面与执行使用的唯一策略，其他字段仅记录升级基础和人工维护标记。升级更新未维护的基础条目，并保留人工修改、自定义型号和显式删除；无效文件不会被覆盖。需要自定义时请优先通过页面维护。如需直接编辑文件，先停止 Gateway、备份文件，只修改 `policy`，校验后再启动；运行期间的外部修改会阻止旧页面覆盖文件。

规则上限为 4096 条，每型号最多 32 个推理档位、2 个速度档位，有效 JSON 最多 1 MiB；表格每页 50 行。构建和启动都会校验规则，聊天请求只做内存查表，不为推理或速度档位请求上游接口。

### Gateway 安装

Linux and macOS one-command install:

```bash
curl -fsSL https://dl.rcoding.hmos.site/rcoding/install.sh | sh
```

Manual npm install:

```bash
npm install -g @rcoding-lab/gateway
rcoding-gateway setup
rcoding-gateway service install
rcoding-gateway service start
```

已安装用户可执行：

```bash
rcoding-gateway service update
rcoding-gateway service status
```

### Antigravity CLI

1. 在 Gateway 主机上[安装 Google 官方 Antigravity CLI](https://antigravity.google/docs/install?tab=cli)，以运行 Gateway 的系统用户执行 `agy acp --help`，确认已支持 ACP。
2. 使用同一系统用户运行 `agy` 完成交互登录。已有的 CLI 登录可直接复用，Console 和 App 不需要填写 Google 凭据。后台服务的 `PATH` 找不到 `agy` 时，在 Gateway 的服务环境中将 `RCODING_ANTIGRAVITY_COMMAND` 设为 CLI 可执行文件的绝对路径，不附加参数。
3. 在 Console 或 App 的 Provider 页面新增「Antigravity CLI」，保存后用它创建研发会话。模型使用 CLI 默认值；「测试连接」只检查 CLI 能否启动并握手，是否已登录以实际首轮为准。

Gateway 启动的是[原生 `agy acp` 子进程](https://antigravity.google/docs/cli/acp)。这个 Provider 不导入终端会话，也不会改变现有 Codex Provider 的默认设置。

## 运行要求与安全边界

Console 的“记忆”入口可管理跨会话的个人偏好、服务器资料和项目背景，查看提供给模型的次数、后台整理记录与 Token 消耗。统一记忆默认关闭；在“记忆设置”中选择模式、整理 Provider/模型和允许使用记忆的 Provider 后启用。整理目前使用支持 Responses API 的 OpenAI-compatible Provider；召回接入日常助手 API 与 Codex。各引擎的原生记忆仍由各自配置管理。

记忆按需检索，默认每轮保守估算额度 1,200、Codex 会话累计 4,000，不随记忆总量全部加入上下文。项目资料需登记目录或绑定会话；密码、令牌只记录位置或变量名。使用次数表示内容已提供给模型，不等同实际采纳；未返回用量的整理任务显示未知，并按预留额度保护月预算。新版本首次启用前建议先用少量非敏感资料核对召回与整理效果。

Requires Node.js 22.13 or later. Automatic Node.js installation on Linux requires
glibc 2.28 or newer; older systems may provide their own working Node.js 22.13+.
The Gateway package includes the official
`@openai/codex` runtime, so a separate global Codex CLI installation is not
required. Codex still needs a valid ChatGPT login, API key, or configured
provider credential for actual model requests.

Use `rcoding-gateway start` for foreground debugging. The `service` commands manage a user-level background service.

On OpenHarmony, the service uses a detached process, a PID file, and health checks. Run `rcoding-gateway service install`, then `rcoding-gateway service start`. After a device reboot, run `rcoding-gateway service start` again. Logs are stored in the Gateway data directory under `logs/service.log`.

On Windows, new installations store configuration and data under `%LOCALAPPDATA%\rCoding\Gateway`. Existing `C:\ProgramData\rCoding\Gateway\gateway.env` installations remain supported. The background task runs after the current user logs in, uses that user's home directory and Codex credentials, creates no CMD or PowerShell window, and continues running after the terminal closes. Installation does not require administrator privileges or the Windows account password.

Use `rcoding-gateway service status` to check the scheduled task, Gateway process, HTTP health, and log paths. After upgrading an older Windows installation, run `rcoding-gateway service install` again before restarting so the latest task definition is applied.

Use `rcoding-gateway service update` to update the same npm prefix that contains
the running Gateway package, refresh the service definition, restart it, and
print the final status. The command never invokes sudo automatically.

通知渠道插件不会随 Gateway 自动安装。用户在 Console 中主动安装并配置后，插件才会以隔离子进程运行；插件异常不会终止 Gateway 主进程。

PI Agent 是可选运行组件，不会随 Gateway 启动或普通 Provider 配置检查自动安装。首次真正启动 PI Agent 会话时，Gateway 才会在用户目录下的隔离运行时目录中安装固定版本并动态加载；安装失败不会把 npm 输出、临时路径或环境细节展示给用户。默认目录为 `~/.rcoding/gateway/plugins/pi-agent`，也可通过 `GATEWAY_PI_AGENT_RUNTIME_DIR` 指定其他目录。该运行时不写入 Gateway 的 `package.json`、`package-lock.json` 或 `node_modules`。

Use `rcoding-gateway config` to print the effective configuration after the local
`gateway.env`, process environment, and built-in defaults are merged. Passwords,
tokens, URL credentials, and sensitive command arguments are always hidden. The
command is read-only and does not start or modify the Gateway.

Gateway always uses the `@openai/codex` runtime bundled with the installed npm
package. Legacy `CODEX_COMMAND` values are ignored, including system commands,
enterprise-managed paths, and versioned executables from the VS Code
`openai.chatgpt-*` extension. Upgrade the Gateway package to upgrade Codex.
