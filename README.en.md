<p align="center">
  <img src="docs/assets/rcoding-logo-mark.svg" width="80" alt="rCoding logo" />
</p>

# rCoding

**Continue the same AI coding task from your phone, desktop, or browser.**

[简体中文](README.md) · **English**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![CI](https://github.com/chashaochang/rCoding/actions/workflows/ci.yml/badge.svg)](https://github.com/chashaochang/rCoding/actions/workflows/ci.yml)

[Website](https://rcoding.hmos.site/) · [Quick start](#quick-start) · [Downloads](#downloads) · [Release notes](https://dl.rcoding.hmos.site/rcoding/releases/latest.html)

rCoding is a customized fork of [rCodex](https://github.com/liu-x-x-lab/rcodex). Build this version from this repository. The `@rcoding-lab/*` names identify the customized packages. Client downloads, the Gateway update manifest, and release notes use rCoding's public release endpoints.

rCoding is a self-hosted console for AI development. Install the Gateway on your computer or server, then start tasks, follow execution, respond to approvals, and resume conversations from your other devices.

By default, tasks run on the Gateway host using its project directories and toolchain. Remote runtimes use their own execution environments. Clients provide the interface; model requests go to the provider you configure.

<table>
  <tr>
    <th>Browser / desktop Console</th>
    <th>Mobile app</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/assets/desktop-console-hero-small.webp" width="640" alt="Console showing sessions, execution progress, and file changes" /></td>
    <td valign="top"><img src="docs/assets/mobile-session-current-small.webp" width="220" alt="Task progress, conversation, and model controls on a phone" /></td>
  </tr>
</table>

## Features

- **Continue across devices.** Connect to the same Gateway from Android, iOS, HarmonyOS (phones, tablets, and PCs), Windows, macOS, or a browser to view, create, and resume sessions.
- **Follow execution.** Stream responses, command output, file changes, and sub-agent activity. Provide additional input or interrupt a task when needed.
- **Choose your models and runtimes.** Manage multiple providers and select available models, reasoning levels, Fast mode, and access permissions.
- **Keep your context.** Manage Gateway connections and project workspaces, import existing Codex sessions, or use an everyday assistant without a project directory.
- **Handle approvals and extensions.** Respond to permission requests and interactive prompts, manage MCP servers and skills, and complete supported authorization flows.
- **Schedule tasks and notifications.** Create scheduled tasks, configure WeChat iLink notifications, or install the optional Feishu channel plugin.

Session actions, extensions, reasoning levels, and speed options depend on the selected provider and model. The interface exposes the capabilities available for that configuration.

## Quick start

### 1. Install the Gateway

On a Windows, macOS, or Linux computer with **Node.js 22.13.0 or later** and npm, run these commands as your regular system user. For HarmonyOS PCs, follow [Run the Gateway on a HarmonyOS PC](#run-the-gateway-on-a-harmonyos-pc) below.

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

Manage optional runtimes on the Console's Provider page, or inspect their installation status with `rcoding-gateway runtime status`. Model tasks require a runtime that supports the host system and valid account credentials or provider settings. Using the distributed clients does not require Flutter, the Android SDK, or a source build environment.

Linux and macOS users can also use the installation script in the [deployment guide](docs/deploy/npm-gateway-deployment.md). Background services use a current-user scheduled task on Windows, a LaunchAgent on macOS, and user-level systemd on Linux.

### 2. Open the Console

In a browser on the Gateway host, open:

```text
http://localhost:8787/console
```

`setup` generates a random administrator username, password, and access token, then prints the configuration file path. Sign in with the values of `GATEWAY_AUTH_USERNAME` and `GATEWAY_AUTH_PASSWORD` in that file.

Default configuration paths for new installations:

| System | Configuration file |
| --- | --- |
| Windows | `%LOCALAPPDATA%\rCoding\Gateway\gateway.env` |
| macOS / Linux / OpenHarmony (HarmonyOS PC) | `~/.rcoding/gateway/gateway.env` |

Upgrades migrate the old default `~/.rcodex` directory and preserve a compatibility link. Explicitly configured custom directories remain in use. Check the actual path with `rcoding-gateway config`.

### 3. Configure a provider and start a session

1. Open **Provider** in the Console, choose a runtime, and sign in or enter the service URL, models, and credentials.
2. Create a development session, select a project directory on the Gateway host and a model, then send your task.
3. Add the same Gateway address in a client on another device and sign in to continue working.

When connecting from a phone or another computer, use a reachable Gateway IP address or domain, such as `https://gateway.example.com`. `localhost` refers to the device you are currently using. Install any project dependencies and build tools on the Gateway host.

### Run the Gateway on a HarmonyOS PC

Install an OpenHarmony build of **Node.js 22.13.0 or later** and npm on your HarmonyOS PC first. Run the following commands in a terminal as your regular system user.

```bash
node --version
npm --version
npm install -g @rcoding-lab/gateway@latest
rcoding-gateway setup
rcoding-gateway service install
rcoding-gateway service start
rcoding-gateway service status
```

After startup, open `http://127.0.0.1:8787/console` in a local browser, or connect from the HarmonyOS client. The default configuration directory is `~/.rcoding/gateway`. Select a runtime such as DevEco Code in the Console, according to the runtimes and authorization available on the device.

The HarmonyOS background service uses a detached process, a PID file, and startup health checks. It continues running after the terminal that started it closes. After a device reboot or a background process exit, run `rcoding-gateway service start` to restore the service.

If a connection drops, capture service status and logs before restarting. Use these commands with the default port and data directory.

```bash
rcoding-gateway --version
rcoding-gateway service status
curl --max-time 5 http://127.0.0.1:8787/healthz
tail -n 150 ~/.rcoding/gateway/data/logs/service.log
```

Use the log path printed by `service start`. Older versions may use `~/.rcodex/gateway/data/logs/service.log`. Adjust the commands for a custom data directory or port. When reporting a problem, include these outputs, the time of the failure, and whether it followed closing the terminal, locking the screen, or suspending the device. Remove credentials and private project content from shared logs.

## Downloads

| Platform | Download | Details |
| --- | --- | --- |
| Android | [APK](https://dl.rcoding.hmos.site/rcoding/rCoding-latest.apk) | `arm64-v8a` devices only |
| iOS | [IPA](https://dl.rcoding.hmos.site/rcoding/rCoding-latest.ipa) | App Store / TestFlight distribution signature; cannot be installed directly by scanning a code or dragging it onto a phone |
| HarmonyOS | [Build the HarmonyOS client](#harmonyos-client) | Phones, tablets, and PCs (`2in1`), `arm64-v8a`, using a HAP signed for the target device |
| Windows | [Installer](https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-windows-x64-setup.exe) | Windows 10 / 11, x64 |
| macOS | [DMG](https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-macos-arm64.dmg) | Apple Silicon, arm64 |
| Web | Open `/console` on your Gateway | No client installation required |

The Windows and macOS desktop clients use Electron. See the [Windows guide](docs/deploy/windows-desktop-client.md) and [macOS guide](docs/deploy/macos-desktop-client.md) for installation, signing, and platform verification status. The HarmonyOS client uses Flutter / ArkTS with phone, tablet, and PC adaptations. All clients connect to an existing Gateway.

## Models and runtimes

| Provider | Purpose |
| --- | --- |
| Codex | Run tasks using a Codex account and runtime |
| OpenAI-compatible service | Connect the Codex runtime to a compatible API with your own endpoint, models, and credentials |
| Claude Code | Use Claude Code sessions and tool execution |
| Antigravity (`agy`) | Connect Antigravity CLI over ACP with account authorization/switching, live quota, and interactive choice prompts |
| DevEco Code | Connect DevEco Code over ACP with mid-turn steering, approval policies, and tool archiving |
| PI Agent | Use an optional, separate agent runtime, installed on demand when its first session starts |
| DeepSeek Harness | Connect a local command or a remote Harness service |

Manage providers in the Console. Model availability, reasoning levels, and Fast mode depend on the runtime, capability configuration, and upstream service. See the [Gateway documentation](services/gateway/README.md) for details.

## How it works

```mermaid
flowchart LR
  Mobile["Android / iOS App"] --> Gateway["rCoding Gateway"]
  Harmony["HarmonyOS phones / tablets / PCs"] --> Gateway
  Desktop["Windows / macOS Desktop"] --> Gateway
  Web["Browser Console"] --> Gateway
  Gateway --> Runtime["Agent runtime"]
  Runtime --> Workspace["Project files and local toolchain"]
  Runtime --> Models["Configured model service"]
```

The Gateway manages authentication, session state, history, approvals, and real-time messages. Clients connect over HTTP and WebSocket, while the selected agent runtime executes tasks.

### Data and access

- Your Gateway host stores session history and provider configuration. Model requests go to your configured services; hosting the Gateway yourself does not make inference fully offline.
- The Gateway and the selected runtime control directory access and task permissions. `GATEWAY_ALLOWED_PATHS` defines workspace roots, and the selected permission mode determines approval behavior.
- Use HTTPS or a controlled private network for remote connections, and protect your login credentials.
- Optional Relay access is disabled by default. When enabled, all business HTTP and WebSocket traffic traversing Relay uses **`rcodex-e2ee-v1` end-to-end encryption** by default (ECDH P-256 + ECDSA P-256 identity signatures + AES-256-GCM with Safety Number pinning and key-change blocking; Relay cannot read business payloads). Read the [Relay guide](docs/deploy/relay-internal-beta.md) before enabling it.
- **Anonymous usage statistics**: Gateway and mobile clients report minimal version and platform metadata up to once per day by default (random anonymous installation ID, Gateway/app version, OS/platform/device model, Relay toggle state, and whether sessions were active in the past 24 hours). **No source code, prompts, conversations, file paths, token payloads, or credentials are ever sent.** Disable it anytime via `GATEWAY_USAGE_REPORT=off` or the toggle in Console and mobile settings.

## Updates and management

Wait for active tasks to finish, rebuild and install the Gateway from the updated checkout, then refresh the background service:

```bash
rcoding-gateway service install
rcoding-gateway service restart
rcoding-gateway service status
```

The upgrade preserves configuration and session data.

| Command | Purpose |
| --- | --- |
| `rcoding-gateway config` | Inspect effective configuration and its source, with credentials hidden |
| `rcoding-gateway service status` | Inspect the background process, including HTTP health on HarmonyOS PCs |
| `rcoding-gateway service restart` | Restart after configuration changes |
| `rcoding-gateway service stop` | Stop the background service |
| `rcoding-gateway --version` | Show the installed Gateway version |
| `rcoding-gateway start` | Run in the foreground; closing the terminal stops it |

App downloads use the stable URLs above. [App release notes](https://dl.rcoding.hmos.site/rcoding/releases/latest.html) and the [Gateway upgrade guide](https://dl.rcoding.hmos.site/rcoding/deploy.html) are updated with each release.

## Development

These commands are for developers with a source checkout. Start each command group at the repository root. To use rCoding, follow the quick start instead.

### Gateway · Node.js / TypeScript

```bash
cd services/gateway
npm ci
npm run build
npm test
```

To run from source, use `node dist/cli.js setup` followed by `node dist/cli.js start`, then follow the configuration and login steps above. Make sure another Gateway instance is not already using the same port.

### Mobile · Flutter

Use a Flutter SDK that supports Dart 3.12 and the development tools for your target platform.

```bash
cd apps/mobile
flutter pub get
flutter analyze
flutter test
```

For Android development, run `flutter run --flavor dev`. iOS development requires macOS, Xcode, and appropriate device signing configuration.

### HarmonyOS client

The HarmonyOS client lives in [`apps/mobile/ohos`](apps/mobile/ohos). It shares Flutter application screens with Android and iOS and uses ArkTS for HarmonyOS windows, notifications, files, and HAP installation. The project declares support for phones, tablets, and PCs (`2in1`), with native components targeting `arm64-v8a`.

Prepare the following build environment.

- A Flutter SDK with OHOS target support that satisfies the project's Dart `^3.12.0` constraint.
- DevEco Studio and a matching HarmonyOS SDK. The project currently specifies `6.1.0(23)`.
- Rust `1.90.0` with the `aarch64-unknown-linux-ohos` target for native installation components.
- Local signing configuration and debugging authorization for the target device.

Use this Flutter SDK to fetch dependencies in `apps/mobile`, then open its `ohos` project in DevEco Studio. Configure local signing and use the HarmonyOS Flutter toolchain to build a HAP and install it on the target device. Keep signing configuration, certificates, and authorization details on your local machine.

Run the following Node.js tests from the repository root to check HarmonyOS platform bridge logic. Full HAP builds and device testing require the HarmonyOS toolchain described above.

```bash
node --experimental-vm-modules --test apps/mobile/test/native/ohos_*.cjs
```

### Desktop · Electron

```bash
cd apps/desktop
npm ci
npm run check
npm start
```

See the [desktop documentation](apps/desktop/README.md) for development and build instructions.

### Repository layout

```text
apps/
  mobile/          Flutter Android / iOS / HarmonyOS client
    ohos/          ArkTS / native project for HarmonyOS phones, tablets, and PCs
    ohos_packages/ HarmonyOS platform plugins
  desktop/         Electron Windows / macOS client
services/
  gateway/         Gateway, Console, and agent integrations
  relay/           Optional remote access service (internal beta)
plugins/feishu/    Optional Feishu channel plugin
clients/esp32-board/  ESP32-P4 status display
deploy/version/   Version manifest and release notes
scripts/          Build, verification, and release tools
docs/deploy/      Deployment, client, and operations manuals
```

## Documentation

Detailed guides are currently maintained in Chinese.

| Guide | Topics |
| --- | --- |
| [Development guidelines](agents-dev.md) | Cross-platform engineering rules, performance bounds, and checks |
| [Gateway deployment](docs/deploy/npm-gateway-deployment.md) | npm installation, configuration, background services, and updates |
| [Gateway capabilities and configuration](services/gateway/README.md) | Model capabilities, extensions, and optional runtimes |
| [HarmonyOS PC Gateway](#run-the-gateway-on-a-harmonyos-pc) | Installation, background service, configuration paths, and log diagnostics |
| [HarmonyOS client](#harmonyos-client) | Phone, tablet, and PC project, build environment, and platform tests |
| [Windows client](docs/deploy/windows-desktop-client.md) | Installation, connections, and troubleshooting |
| [macOS client](docs/deploy/macos-desktop-client.md) | Installation, connections, and signing status |
| [Relay access](docs/deploy/relay-internal-beta.md) | Beta scope and access boundaries |
| [Feishu plugin](plugins/feishu/README.md) | Optional notification and assistant channel |
| [ESP32 display](clients/esp32-board/README.md) | Hardware pairing, task status, and alerts |

## Feedback and contributions

Issues, documentation improvements, and pull requests are welcome! Please read the [Development Guidelines](agents-dev.md), [Contributing Guide](CONTRIBUTING.md), and [Code of Conduct](CODE_OF_CONDUCT.md) before contributing.

- For usage questions and bug reports, open an issue or use the contact menu on the [website](https://rcoding.hmos.site/). Include your client platform, Gateway version, reproduction steps, and logs with credentials removed.
- **Do not report security vulnerabilities publicly.** Follow [SECURITY.md](SECURITY.md) for private disclosure.
- Keep changes focused on one issue and explain their purpose and validation. Update both READMEs when changing installation instructions, features, or platform support.

## License

This project is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](LICENSE) for the full text. If you modify this software and make it accessible to users over a network, you must make the corresponding source code of your modified version available under AGPL-3.0.

Third-party open-source components, bundled fonts (including the separate non-AGPL font license notice for Alibaba PuHuiTi 2.0 on mobile), and helper binaries are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Community Links

- [LINUX DO Community](https://linux.do/) — Sincere, friendly, united, and professional community.
