# Gateway 升级

Gateway 1.5.52 配合 Android、iOS 1.5.52（构建 299）使用。由于线上 Relay 已默认启用端到端加密（`rcodex-e2ee-v1`）与严格防降级策略，**使用远程中继访问的用户需同步升级 Gateway 与移动 App 至 1.5.52**。升级前请备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@1.5.52
```

安装后按原方式重启 Gateway，再刷新 Console。首次安装运行 `rcodex-gateway setup` 和 `rcodex-gateway start`。已有 Provider 配置与 `relay-identity.json`（保留原 `gatewayId`）会自动升级并补齐长期 E2EE 身份密钥。

升级到 `1.5.52` 后：
- 经由 Relay 的所有业务 HTTP（含附件上传）与 WebSocket 实时流自动启用端到端加密，局域网直连保持原样零开销。
- 可在 Gateway Console 的「中继服务」面板查看本机 6 组端到端安全码（Safety Number），首次在公网手工访问时核对一致后即可绑定信任；扫码配对与局域网直连会自动完成公钥绑定。
- 使用 DevEco Code Provider 需安装并登录 `deveco`；使用 Antigravity Provider 需安装并登录 `agy`。

记忆库会自动升级到 v5。如回退到仅支持旧数据库结构的版本，须同时恢复匹配的数据备份。

[版本说明](https://dl.rcodex.org/rcodex/releases/1.5.52.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
