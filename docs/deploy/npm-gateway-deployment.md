# Gateway npm 安装部署

rCoding Gateway 的定制版通过[源码构建](../../README.md#1-安装-gateway)安装。Linux 和 macOS 的在线脚本从 rCoding 公共发布地址获取。使用本仓库构建的安装包时，请使用 `rcoding-gateway` 命令。

## 安装

Linux 和 macOS 普通用户推荐直接执行一键安装。脚本会复用已有 Node.js 22，或把经过 SHA256 校验的官方 Node.js 安装到当前用户目录，然后完成 Gateway 初始化和后台服务启动：

```bash
curl -fsSL https://dl.rcoding.hmos.site/rcoding/install.sh | sh
```

没有 curl 时可以使用：

```bash
wget -qO- https://dl.rcoding.hmos.site/rcoding/install.sh | sh
```

脚本不使用 sudo，不覆盖已有 `gateway.env`、认证信息、Provider 配置和会话数据；默认用 7 个编号阶段显示环境检查、Node.js、npm、配置、服务安装、启动和状态结果。完成后会显示随机管理员账号和密码，登录 token 与 Provider Key 不会输出，请把安装日志作为敏感信息保管。Linux 服务步骤失败时会同时显示原始错误、systemd 状态和最近日志。系统需要提供常见的 `tar`、`gzip`，以及 curl/wget 之一。Linux 还需要当前用户可使用 `systemctl --user`，自动安装官方 Node.js 要求 glibc 2.28 或更高版本；较旧系统可以先自行准备能正常运行的 Node.js 22，再执行同一脚本。Windows 或需要自行管理 Node.js/npm 前缀的用户继续使用手工安装：

```bash
npm install -g ./rcoding-lab-gateway-*.tgz
rcoding-gateway setup
rcoding-gateway service install
rcoding-gateway service start
rcoding-gateway service status
```

`setup` 会在本机创建 `gateway.env` 和数据目录，并生成随机的管理员密码和访问 token。默认配置路径：

- Windows 新安装：`%LOCALAPPDATA%\rCoding\Gateway\gateway.env`
- macOS / Linux：`~/.rcoding/gateway/gateway.env`

升级时会将旧的 `~/.rcodex` 或 Windows `rCodex\Gateway` 默认目录迁移到新目录，并保留旧路径的兼容链接。账号、会话和运行时数据随目录一起迁移。显式设置的自定义目录继续生效。

Gateway npm 包已直接依赖官方 `@openai/codex`，安装 Gateway 时 npm 会同时安装当前平台的 Codex 运行时，普通用户不再需要单独执行 `npm install -g @openai/codex`。内置运行时只解决程序安装；首次使用仍需在当前 Windows 用户下完成 ChatGPT 登录，或在 Provider 配置中保存可用的 API 地址、模型和凭据。

新配置默认不写入 `CODEX_COMMAND`。该变量已经废弃：旧配置中的 `CODEX_COMMAND=codex`、企业统一安装路径、系统 PATH 命令，以及 VS Code `openai.chatgpt-*` 扩展内的版本化 `codex.exe` 都不会再覆盖 Gateway 内置 Codex，也不需要用户手工删除。需要升级 Codex 时直接升级 Gateway npm 包，避免 app-server 协议版本不一致。

## 查看生效配置

需要核对 Gateway 实际采用的监听地址、目录、Codex、Claude Code 或认证状态时，执行：

```bash
rcoding-gateway config
```

该命令会合并当前进程环境、`gateway.env` 和内置默认值后输出最终生效配置，同时显示实际配置文件路径及加载状态。密码、访问 Token、URL 凭据和命令参数中的 API Key 等敏感值只显示配置状态，不输出原文。命令只读取本地小型配置文件，不启动 Gateway、不修改文件，也不访问网络。

## 后台常驻

`rcoding-gateway start` 是前台调试命令，关闭终端后 Gateway 会停止。普通用户建议使用服务命令：

```bash
rcoding-gateway service install
rcoding-gateway service start
rcoding-gateway service status
rcoding-gateway service restart
```

停止或移除服务：

```bash
rcoding-gateway service stop
rcoding-gateway service uninstall
```

各平台实现：

- Windows：当前用户计划任务，登录后无窗口运行，工作目录固定为当前用户目录，能读取当前用户 Codex 登录态；不要求管理员权限或 Windows 账户密码，关闭执行安装命令的终端不会停止服务。
- macOS：LaunchAgent，登录后自动启动。
- Linux：user-level systemd；如需未登录也自动启动，可额外配置 `loginctl enable-linger <用户名>`。
- OpenHarmony：分离后台进程，使用 PID 文件与健康检查管理。设备需已有 Node.js 22.13.0 或更高版本。关闭终端后继续运行，设备重启后执行 `rcoding-gateway service start`。默认日志为 `~/.rcoding/gateway/data/logs/service.log`。

Windows 的 `service start` 会等待后台进程和 `/healthz` 同时就绪；若任务启动后立即退出，命令会返回失败并显示日志路径。`service status` 会同时显示计划任务、Gateway PID、HTTP 健康状态、配置目录和日志目录。默认日志为：

```text
%LOCALAPPDATA%\rCoding\Gateway\data\logs\service.log
%LOCALAPPDATA%\rCoding\Gateway\data\logs\service-error.log
```

旧 `ProgramData` 安装的日志继续位于原数据目录。单个日志达到 5 MiB 后会轮转并保留一个 `.1` 备份。

## 升级

已安装后台服务的用户直接执行：

```bash
rcoding-gateway service update
```

该命令会更新当前 Gateway 所在的 npm 前缀，然后使用新版 CLI 重新安装服务定义、重启并显示状态。它不会自动使用 sudo；当前 npm 目录不可写时会在停止服务前报错。

需要手工升级时仍可执行：

```bash
npm install -g @rcoding-lab/gateway@latest
rcoding-gateway --version
rcoding-gateway service install
rcoding-gateway service restart
rcoding-gateway service status
```

Windows 从旧计划任务定义升级时，重新执行 `service install` 会覆盖任务定义并移除旧 PowerShell 启动文件，但不会覆盖已有 `gateway.env`、会话数据或 Provider 配置。后台配置只保存 Node、Gateway CLI、工作目录和日志路径，不包含密码、token 或 Provider 凭据。

升级 Gateway 时会随包更新内置 Codex 依赖；所有历史 `CODEX_COMMAND` 配置均被忽略，运行时不会从 PATH、VS Code 扩展或其他外部位置回退。

如果没有安装后台服务，只是用 `rcoding-gateway start` 前台调试，升级后停止旧进程，再重新执行：

```bash
rcoding-gateway start
```

修改 `gateway.env` 后同样执行：

```bash
rcoding-gateway service restart
```

## 发版

Gateway 发版使用：

```bash
pwsh -ExecutionPolicy Bypass -File .\scripts\package_gateway_npm.ps1
```

需要正式发布 npm 时：

```bash
pwsh -ExecutionPolicy Bypass -File .\scripts\package_gateway_npm.ps1 -Publish
```

Linux / Ubuntu 发布机可使用：

```bash
./scripts/package_gateway_npm.sh --publish
```

发布前脚本会重新构建 Gateway、执行 `npm pack`，并扫描 npm 包内容。包内只能包含 `dist/`、`package.json`、`README.md` 等运行必需内容，不得包含源码、测试、`.env`、内部文档或 Git 元数据。

本项目不再维护公开 GitHub 分发仓库；Gateway 发布只走 npm，App 安装包继续按官网/Gateway 稳定下载入口维护。
