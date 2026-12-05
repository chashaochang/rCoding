<p align="center">
  <img src="docs/assets/rcoding-logo-mark.svg" width="80" alt="rCoding 标志" />
</p>

# rCoding

**在手机、桌面和浏览器中，继续同一项 AI 编程任务。**

**简体中文** · [English](README.en.md)

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![CI](https://github.com/chashaochang/rCoding/actions/workflows/ci.yml/badge.svg)](https://github.com/chashaochang/rCoding/actions/workflows/ci.yml)

[官网](https://rcoding.hmos.site/) · [快速开始](#快速开始) · [下载客户端](#下载客户端) · [更新说明](https://dl.rcoding.hmos.site/rcoding/releases/latest.html)

rCoding 基于 [rCodex](https://github.com/liu-x-x-lab/rcodex) 定制。当前版本从本仓库构建，`@rcoding-lab/*` 为定制包名。客户端安装包、Gateway 版本清单与发行说明使用 rCoding 的公共发布地址。

rCoding 是一个自托管的 AI 开发控制台。把 Gateway 安装在你的电脑或服务器上，就能从其他设备发起任务、查看执行过程、处理审批，并继续已有会话。

默认情况下，任务在 Gateway 所在的机器上执行，使用那里的项目目录和工具链；接入远端运行服务时，使用对应服务的执行环境。客户端负责查看和操作，模型请求由你配置的 Provider 处理。

<table>
  <tr>
    <th>浏览器 / 桌面 Console</th>
    <th>移动端 App</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/assets/desktop-console-hero-small.webp" width="640" alt="Console 中的会话列表、执行过程与文件改动" /></td>
    <td valign="top"><img src="docs/assets/mobile-session-current-small.webp" width="220" alt="手机上的任务进度、对话与模型选择" /></td>
  </tr>
</table>

## 核心功能

- **跨设备继续工作**：在 Android、iOS、HarmonyOS（手机、平板与 PC）、Windows、macOS 和浏览器中连接同一个 Gateway，查看、创建和继续会话。
- **查看执行过程**：流式阅读回复、命令输出、文件改动和子 Agent 状态，按需补充输入或中断任务。
- **选择模型与运行方式**：管理多个 Provider，并按其能力选择模型、推理强度、Fast 模式和访问权限。
- **保留工作上下文**：管理多个空间与项目工作区，导入已有 Codex 会话；支持无需项目目录的日常助手会话。
- **处理审批与扩展**：响应权限审批和交互式输入，管理 MCP、Skills 等扩展及支持的授权流程。
- **安排任务与通知**：创建定时任务，配置微信 iLink 通知，或按需安装飞书渠道插件。

会话操作、扩展、推理强度和速度选项取决于所选 Provider 与模型；界面会按实际能力显示可用操作。

## 快速开始

### 1. 安装 Gateway

准备一台 Windows、macOS 或 Linux 电脑，安装 **Node.js 22.13.0 或更高版本**及 npm，然后以日常使用的系统用户执行。鸿蒙 PC 的安装步骤见下方[鸿蒙 PC 运行 Gateway](#鸿蒙-pc-运行-gateway)。

```bash
git clone https://github.com/chashaochang/rCoding.git
cd rCoding/services/gateway
npm ci
npm run build
npm pack
npm install -g ./rcoding-lab-gateway-*.tgz
rcoding-gateway setup
rcoding-gateway service install
rcoding-gateway service start
rcoding-gateway service status
```

Gateway 可在 Console 的 Provider 页面管理可选运行时，也可用 `rcoding-gateway runtime status` 查看安装状态。执行模型任务需要所选运行时支持当前系统，并具备有效的账号登录态或 Provider 凭据。使用已发布的客户端不需要 Flutter、Android SDK 或源码构建环境。

Linux 和 macOS 也可使用[安装脚本与详细部署指南](docs/deploy/npm-gateway-deployment.md)。后台服务分别使用 Windows 当前用户计划任务、macOS LaunchAgent 和 Linux 用户级 systemd。

### 2. 打开 Console

在 Gateway 所在电脑的浏览器中打开：

```text
http://localhost:8787/console
```

`setup` 会生成随机管理员账号、密码和访问 token，并输出配置文件路径。使用该文件中的 `GATEWAY_AUTH_USERNAME` 和 `GATEWAY_AUTH_PASSWORD` 登录。

新安装的默认配置位置：

| 系统 | 配置文件 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\rCoding\Gateway\gateway.env` |
| macOS / Linux / OpenHarmony（鸿蒙 PC） | `~/.rcoding/gateway/gateway.env` |

升级时会迁移旧的 `~/.rcodex` 默认目录并保留兼容链接，显式配置的自定义目录继续生效。实际路径可用 `rcoding-gateway config` 查看。

### 3. 配置模型并创建会话

1. 在 Console 的 **Provider** 页面选择运行方式，完成登录或填写服务地址、模型和凭据。
2. 创建研发会话，选择 Gateway 主机上的项目目录和模型，再发送任务。
3. 在其他设备的客户端中添加同一 Gateway 地址并登录，即可继续操作。

从手机或另一台电脑连接时，使用可访问的 Gateway IP 或域名，例如 `https://gateway.example.com`。`localhost` 只指当前设备。项目编译、测试所需的依赖和工具链应安装在 Gateway 主机上。

### 鸿蒙 PC 运行 Gateway

鸿蒙 PC 使用 OpenHarmony 版 Node.js，需预先安装 **Node.js 22.13.0 或更高版本**及 npm。以日常使用的系统用户在终端运行以下命令。

```bash
node --version
npm --version
npm install -g @rcoding-lab/gateway@latest
rcoding-gateway setup
rcoding-gateway service install
rcoding-gateway service start
rcoding-gateway service status
```

启动后，在本机浏览器打开 `http://127.0.0.1:8787/console`，或从鸿蒙客户端连接该 Gateway。默认配置目录为 `~/.rcoding/gateway`，可在 Console 中选择 DevEco Code 等运行方式，具体可用性取决于设备上的运行时与授权。

鸿蒙后台服务使用分离进程、PID 文件和启动健康检查。关闭启动命令所在的终端后可继续运行。设备重启或后台进程退出后，执行 `rcoding-gateway service start` 恢复运行。

遇到连接中断时，先保存服务状态和日志，再重启。默认端口和数据目录下的检查命令如下。

```bash
rcoding-gateway --version
rcoding-gateway service status
curl --max-time 5 http://127.0.0.1:8787/healthz
tail -n 150 ~/.rcoding/gateway/data/logs/service.log
```

日志路径以 `service start` 的输出为准。旧版本可能使用 `~/.rcodex/gateway/data/logs/service.log`。自定义数据目录或端口时，请相应调整命令。反馈问题时附上上述输出、故障发生时间，以及是否发生在关闭终端、锁屏或休眠之后，并隐去日志中的凭据和私人项目内容。

## 下载客户端

桌面及移动端的定制版构建命令见下方「开发」。这里列出 rCoding 公共发布入口。

| 平台 | 入口 | 说明 |
| --- | --- | --- |
| Android | [下载 APK](https://dl.rcoding.hmos.site/rcoding/rCoding-latest.apk) | 仅支持 `arm64-v8a` 设备 |
| iOS | [获取 IPA](https://dl.rcoding.hmos.site/rcoding/rCoding-latest.ipa) | App Store / TestFlight 签名包，不能直接扫码或拖入手机安装 |
| HarmonyOS | [鸿蒙客户端构建](#鸿蒙客户端) | 手机、平板与 PC（`2in1`），`arm64-v8a`，使用按设备配置签名的 HAP |
| Windows | [下载安装程序](https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-windows-x64-setup.exe) | Windows 10 / 11，x64 |
| macOS | [下载 DMG](https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-macos-arm64.dmg) | Apple Silicon，arm64 |
| Web | 打开你的 Gateway 地址下的 `/console` | 无需安装客户端 |

Windows 和 macOS 桌面客户端基于 Electron，安装、签名与系统验证状态分别见[Windows 使用说明](docs/deploy/windows-desktop-client.md)和[macOS 使用说明](docs/deploy/macos-desktop-client.md)。鸿蒙客户端基于 Flutter / ArkTS，提供手机、平板与 PC 适配。各端均连接已有 Gateway。

## 模型与运行方式

| Provider | 用途 |
| --- | --- |
| Codex | 使用 Codex 账号与运行时执行任务 |
| OpenAI 兼容服务 | 通过 Codex 运行时连接兼容的 API 服务，自行配置地址、模型和凭据 |
| Claude Code | 使用 Claude Code 的会话与工具执行能力 |
| Antigravity (`agy`) | 通过 ACP 协议接入 Antigravity CLI，支持账号授权/切号、实时额度与交互式选择提问 |
| DevEco Code | 通过 ACP 协议接入 DevEco Code，支持运行中插话、审批策略与工具归档 |
| PI Agent | 使用独立的可选 Agent 运行时，首次启动对应会话时按需安装 |
| DeepSeek Harness | 接入本地命令或远端 Harness 服务 |

Provider 在 Console 中集中管理。模型是否可用、是否支持某个推理档位或 Fast 模式，取决于运行方式、能力配置和上游服务。配置细节见[Gateway 文档](services/gateway/README.md)。

## 工作方式

```mermaid
flowchart LR
  Mobile["Android / iOS App"] --> Gateway["rCoding Gateway"]
  Harmony["HarmonyOS 手机 / 平板 / PC"] --> Gateway
  Desktop["Windows / macOS Desktop"] --> Gateway
  Web["浏览器 Console"] --> Gateway
  Gateway --> Runtime["Agent 运行时"]
  Runtime --> Workspace["项目目录与本地工具链"]
  Runtime --> Models["配置的模型服务"]
```

Gateway 负责认证、会话状态、历史记录、审批和实时消息。客户端通过 HTTP 与 WebSocket 访问它，任务由所选的 Agent 运行时执行。

### 数据与访问

- Gateway 在本机保存会话记录与 Provider 配置。模型请求会发往配置的服务；自托管 Gateway 并不意味着模型推理完全离线。
- 可访问目录与任务权限由 Gateway 和对应运行时控制。配置 `GATEWAY_ALLOWED_PATHS` 可限定工作区根目录，审批行为由所选权限模式决定。
- 跨公网连接应使用 HTTPS 或受控私有网络，并妥善保管登录凭据。
- 可选 Relay 远程访问默认关闭；启用后所有经 Relay 转发的业务 HTTP 与 WebSocket 流量均默认启用 **`rcodex-e2ee-v1` 端到端加密**（ECDH P-256 + ECDSA P-256 身份签名 + AES-256-GCM，支持安全码核对与公钥变更拦截，Relay 无法读取业务内容）。启用前请阅读[Relay 说明](docs/deploy/relay-internal-beta.md)。
- **匿名使用统计**：Gateway 与移动端默认每日最多上报一次脱敏的运行与版本元数据（包括随机生成的匿名安装 ID、Gateway/App 版本、系统平台/设备型号、是否启用 Relay 及近 24 小时是否活跃），用于统计版本分布；**绝不上报代码、提示词、对话内容、文件路径、Token 用量或登录凭据**。可通过设置环境变量 `GATEWAY_USAGE_REPORT=off`，或在 Console 与 App 的设置开关中随时关闭。

## 升级与日常管理

在任务空闲后，从本仓库的新版本重新构建并安装 Gateway，再刷新后台服务：

```bash
rcoding-gateway service install
rcoding-gateway service restart
rcoding-gateway service status
```

升级会保留现有配置与会话数据。

| 命令 | 用途 |
| --- | --- |
| `rcoding-gateway config` | 查看生效配置与来源，凭据会隐藏 |
| `rcoding-gateway service status` | 查看后台进程状态，鸿蒙 PC 同时检查 HTTP 健康状态 |
| `rcoding-gateway service restart` | 修改配置后重启后台服务 |
| `rcoding-gateway service stop` | 停止后台服务 |
| `rcoding-gateway --version` | 查看已安装的 Gateway 版本 |
| `rcoding-gateway start` | 在前台运行，关闭终端后停止 |

App 下载使用上方固定入口。[App 更新说明](https://dl.rcoding.hmos.site/rcoding/releases/latest.html)与[Gateway 升级说明](https://dl.rcoding.hmos.site/rcoding/deploy.html)随发布更新。

## 开发

以下命令面向已有源码的开发者，每组命令均从仓库根目录开始。普通用户按快速开始安装即可。

### Gateway · Node.js / TypeScript

```bash
cd services/gateway
npm ci
npm run build
npm test
```

从源码运行时可使用 `node dist/cli.js setup` 和 `node dist/cli.js start`，沿用上方配置与登录流程。运行前确认端口没有被另一个 Gateway 实例占用。

### 移动端 · Flutter

需要支持 Dart 3.12 的 Flutter SDK，以及目标平台的开发工具链。

```bash
cd apps/mobile
flutter pub get
flutter analyze
flutter test
```

Android 开发运行使用 `flutter run --flavor dev`；iOS 开发需要 macOS、Xcode 和适用的设备签名配置。

### 鸿蒙客户端

鸿蒙客户端代码位于 [`apps/mobile/ohos`](apps/mobile/ohos)，与 Android / iOS 共用 Flutter 业务界面，通过 ArkTS 接入鸿蒙窗口、通知、文件与 HAP 安装能力。工程声明支持手机、平板和 PC（`2in1`），原生组件目标架构为 `arm64-v8a`。

构建前准备以下环境。

- 支持 OHOS 目标、且满足项目 Dart `^3.12.0` 约束的 Flutter SDK。
- DevEco Studio 与匹配的 HarmonyOS SDK，当前工程配置为 `6.1.0(23)`。
- Rust `1.90.0` 及 `aarch64-unknown-linux-ohos` 目标，用于构建原生安装组件。
- 本机签名配置与目标设备的调试授权。

在 `apps/mobile` 中使用上述 Flutter SDK 获取依赖，再在 DevEco Studio 中打开 `ohos` 工程，配置本机签名，使用鸿蒙 Flutter 工具链构建 HAP 并安装到目标设备。工程的签名配置、证书与授权信息应保存在本机。

鸿蒙平台桥接逻辑可在仓库根目录执行以下 Node.js 测试。完整 HAP 构建和真机联调需要上述鸿蒙工具链。

```bash
node --experimental-vm-modules --test apps/mobile/test/native/ohos_*.cjs
```

### 桌面端 · Electron

```bash
cd apps/desktop
npm ci
npm run check
npm start
```

更多开发与构建说明见[桌面客户端文档](apps/desktop/README.md)。

### 仓库结构

```text
apps/
  mobile/          Flutter Android / iOS / HarmonyOS 客户端
    ohos/          鸿蒙手机、平板与 PC 的 ArkTS / 原生工程
    ohos_packages/ 鸿蒙适配插件
  desktop/         Electron Windows / macOS 客户端
services/
  gateway/         Gateway、Console 与 Agent 集成
  relay/           可选远程访问服务（内测）
plugins/feishu/    可选飞书渠道插件
clients/esp32-board/  ESP32-P4 状态看板
deploy/version/   版本清单与更新说明
scripts/          构建、校验与发布工具
docs/deploy/      用户部署、客户端使用与运维文档
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [协作者研发约定](agents-dev.md) | 各端工程红线、性能边界、文案与校验规范 |
| [Gateway 部署](docs/deploy/npm-gateway-deployment.md) | npm 安装、配置、后台服务与升级 |
| [Gateway 能力与配置](services/gateway/README.md) | 模型能力、扩展和可选运行时 |
| [鸿蒙 PC Gateway](#鸿蒙-pc-运行-gateway) | 安装、后台运行、配置路径与日志排查 |
| [鸿蒙客户端](#鸿蒙客户端) | 手机、平板与 PC 工程、构建环境与平台测试 |
| [Windows 客户端](docs/deploy/windows-desktop-client.md) | 安装、连接与常见问题 |
| [macOS 客户端](docs/deploy/macos-desktop-client.md) | 安装、连接与签名状态 |
| [Relay 远程访问](docs/deploy/relay-internal-beta.md) | 内测范围与访问边界 |
| [飞书插件](plugins/feishu/README.md) | 可选通知与助手渠道 |
| [ESP32 看板](clients/esp32-board/README.md) | 硬件配对、任务状态与提醒 |

## 反馈与贡献

欢迎提交 Issue、文档改进和代码贡献！参与贡献前请阅读[协作者研发约定](agents-dev.md)、[贡献指南](CONTRIBUTING.md)与[行为准则](CODE_OF_CONDUCT.md)。

- 使用问题与功能建议可通过[官网](https://rcoding.hmos.site/)的“联系”入口或仓库 Issue 反馈；请附上客户端平台、Gateway 版本、复现步骤和脱敏后的日志。
- 若发现安全漏洞，**请勿在公开 Issue 披露**，请遵循[安全政策](SECURITY.md)通过私密通道报告。
- 提交改动时，请聚焦一个问题，说明改动目的与验证结果。涉及安装、功能或平台支持的文档更新，请同步维护中英文 README。

## 许可证

本项目采用 **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** 强开源协议发布，全文见 [LICENSE](LICENSE)。如果你对本软件进行了修改并通过网络对外提供交互式服务，须按 AGPL-3.0 条款向用户提供对应的完整修改源码。

仓库内包含或适配的第三方开源组件与字体（以及移动端内置字体的单独商用授权边界）详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 友情链接

- [LINUX DO 社区](https://linux.do/) —— 真诚、友善、团结、专业，共建你我引以为荣之社区。
