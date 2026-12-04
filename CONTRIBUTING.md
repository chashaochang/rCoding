# Contributing to rCoding / 参与贡献

感谢你关注并为 rCoding 做出贡献！在提交代码或文档前，请阅读以下说明。

Thank you for your interest in contributing to rCoding! Please read the guidelines below before submitting changes.

---

## 1. License Agreement / 贡献许可协议

本项目采用 **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**（见 [LICENSE](LICENSE)）。提交 Pull Request 即表示你确认你的贡献属于你本人有权提交的原创内容（或兼容的开源代码），并同意按 `AGPL-3.0-only` 合并和分发。

This project is licensed under **GNU AGPL-3.0-only** ([LICENSE](LICENSE)). By submitting a pull request, you agree that your contributions will be licensed under `AGPL-3.0-only`.

---

## 2. Development Prerequisites / 开发环境要求

- **Gateway / Relay / Desktop / Feishu Plugin**: Node.js `>= 22.13.0`, npm
- **Mobile App (`apps/mobile`)**: Flutter `3.44.0` (Dart `^3.12.0`), Android SDK (API / NDK matching Flutter) or macOS + Xcode (for iOS)
- **ESP32 Board (`clients/esp32-board`)**: ESP-IDF `>= 5.5` (targeting `ESP32-P4`)

---

## 3. Local Verification / 本地开发与验证

提交 PR 前，请只修改与任务相关的模块，并确保受影响模块构建与测试全部通过：

```bash
# Gateway
cd services/gateway && npm ci && npm run typecheck && npm run build && npm test

# Relay
cd services/relay && npm ci && npm run typecheck && npm test

# Desktop (Electron)
cd apps/desktop && npm ci && npm run check

# Feishu Plugin
cd plugins/feishu && npm ci && npm run build && npm test

# Mobile (Flutter)
cd apps/mobile && flutter pub get && flutter analyze && flutter test

# Open-source compliance & leak check
node --test scripts/audit_opensource_readiness.test.mjs
node scripts/audit_opensource_readiness.mjs --mode repo
```

---

## 4. Coding & PR Guidelines / 代码与提交流程规范

详细架构红线、多端规范与性能边界请必读 [agents-dev.md](agents-dev.md)。

1. **Focus on one issue / 聚焦单一问题**: 每次 PR 尽量只解决一个明确缺陷或功能，避免混入无关格式化或大范围重构。
2. **Performance & Boundaries / 关注性能边界**: 处理会话消息、文件树或日志流时注意分页、体积上限与内存/定时器清理。
3. **Never commit secrets or private endpoints / 禁止提交凭据与私有配置**:
   - 请勿提交真实 API Key、Token、密码、签名证书、`.env` / `*.local.env` 或个人/内网地址。
   - iOS 本地签名请复制 `apps/mobile/ios/Flutter/LocalSigning.xcconfig.example` 为 `LocalSigning.xcconfig`（已 gitignore）。
   - Android 本地发行签名请使用 `apps/mobile/android/key.properties`（已 gitignore）。
4. **Documentation sync / 文档同步**: 修改安装步骤、配置项或支持平台时，请同步更新 [README.md](README.md) 与 [README.en.md](README.en.md)。
5. **Code of Conduct / 行为准则**: 请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
