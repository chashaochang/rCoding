# Third-Party Notices / 第三方组件与资产声明

rCoding is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [LICENSE](LICENSE)). This document summarizes third-party code, fonts, runtime assets, and prebuilt helper binaries included in or referenced by this repository, along with their respective license terms.

---

## 1. Bundled & Adapted Third-Party Software

### OpenMausBot (Gateway Memory Capture Adaptation)
- **Upstream**: https://github.com/milind-soni/OpenMausBot (revision `c444029f3dc97a65caab20b4c9a9f398f435c2f2`)
- **License**: Apache License, Version 2.0 (one-way compatible with GNU AGPL-3.0)
- **Notices**: [services/gateway/third-party-notices/OpenMausBot/LICENSE](services/gateway/third-party-notices/OpenMausBot/LICENSE) and [services/gateway/third-party-notices/OpenMausBot/NOTICE](services/gateway/third-party-notices/OpenMausBot/NOTICE)

### OpenClaw Control UI Background Assets
- **Files**: `services/gateway/src/console-assets/claw-light.webp`, `claw-dark.webp`
- **License**: MIT License (Copyright © 2026 OpenClaw Foundation)
- **License Text**: [services/gateway/src/console-assets/OpenClaw-background-LICENSE.txt](services/gateway/src/console-assets/OpenClaw-background-LICENSE.txt)

### Gateway Console Runtime Vendor Assets
- **Assets**:
  - `@fontsource-variable/inter` 5.2.8 — SIL Open Font License 1.1 (`OFL-1.1`)
  - `marked` 18.0.11 — MIT License
  - CodeMirror 6 (`@codemirror/*`) — MIT License
- **License Summary & Texts**: [services/gateway/src/console-assets/vendor/THIRD_PARTY_LICENSES.txt](services/gateway/src/console-assets/vendor/THIRD_PARTY_LICENSES.txt)

### Relay Admin Fonts
- **Asset**: Inter font under `services/relay/src/admin-assets/fonts/`
- **License**: SIL Open Font License 1.1 (`OFL-1.1`) — [services/relay/src/admin-assets/fonts/INTER-LICENSE.txt](services/relay/src/admin-assets/fonts/INTER-LICENSE.txt)

### Mobile & ESP32 Open-Source Fonts
- **JetBrains Mono** (`apps/mobile/assets/fonts/jetbrains-mono/`, `clients/esp32-board/firmware/fonts/JetBrainsMono-Regular.ttf`): SIL Open Font License 1.1 (`OFL-1.1`) — [apps/mobile/assets/fonts/licenses/JETBRAINS-MONO-OFL.txt](apps/mobile/assets/fonts/licenses/JETBRAINS-MONO-OFL.txt)
- **Source Han Sans CN (思源黑体)** (`clients/esp32-board/firmware/fonts/SourceHanSansCN-Regular.ttf`): SIL Open Font License 1.1 (`OFL-1.1`)

---

## 2. Non-AGPL Font Asset Notice (Alibaba PuHuiTi 2.0 / 阿里巴巴普惠体 2.0)

- **Files**: `apps/mobile/assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-*.ttf`
- **Copyright**: Copyright © 2020-2021 Alibaba (China) Co., Ltd. All rights reserved.
- **Notice Files**: [apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-README.md](apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-README.md), [ALIBABA-PUHUITI-2-package.json](apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-package.json)
- **Important Boundary / 重要边界说明**:
  - Alibaba PuHuiTi 2.0 is **not** licensed under `AGPL-3.0-only`. It is governed by Alibaba's free commercial font license terms and is bundled strictly as a UI font asset.
  - 阿里巴巴普惠体 2.0 版权归阿里巴巴（中国）有限公司所有，遵循其独立免费商用字体协议，**不适用 AGPL-3.0 协议**。若您对本项目进行二次分发或修改打包，须单独遵守该字体的原始授权条款，或在 `apps/mobile/pubspec.yaml` 中替换为系统字体或 SIL OFL 开源字体。

---

## 3. Prebuilt Windows Helper Binaries

- **Files**:
  - `services/gateway/runtime/windows-x64/rcoding-windows-launcher.exe`
  - `services/gateway/runtime/windows-arm64/rcoding-windows-launcher.exe`
- **Corresponding Source Code**: [services/gateway/native/windows-launcher/](services/gateway/native/windows-launcher/) (Go source code, licensed under `AGPL-3.0-only`)
- **Reproducible Build / 源码复现编译**:
  ```bash
  cd services/gateway/native/windows-launcher
  GOOS=windows GOARCH=amd64 go build -o ../../runtime/windows-x64/rcoding-windows-launcher.exe .
  GOOS=windows GOARCH=arm64 go build -o ../../runtime/windows-arm64/rcoding-windows-launcher.exe .
  ```

---

## 4. External & Optional Agent Runtimes

External AI CLI/SDK runtimes (such as Codex CLI, Claude Code, PI Agent, and third-party model APIs) and package registry dependencies installed via `npm`, `pub`, or `idf_component.yml` remain governed by their respective upstream licenses and terms of service.

Key cryptographic dependencies added for Mobile Relay E2EE (`apps/mobile/pubspec.yaml`):
- `cryptography` — Apache License, Version 2.0 (compatible with `AGPL-3.0-only`)
- `pointycastle` — MIT License (compatible with `AGPL-3.0-only`)
- `stream_channel` — BSD-3-Clause License (compatible with `AGPL-3.0-only`)
