# Gateway 升级

Gateway 1.5.51 配合 Android、iOS 1.5.50（构建 289）使用。升级前请备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@1.5.51
```

安装后按原方式重启 Gateway，再刷新 Console。首次安装运行 `rcodex-gateway setup` 和 `rcodex-gateway start`。已有 Provider 配置继续保留。

使用 DevEco Code Provider 前，需确保宿主机或鸿蒙 PC 环境已安装并登录 `deveco`（Gateway 自动探测 `RCODEX_DEVECO_CODE_COMMAND`、`PATH` 与内置路径）；使用 Antigravity Provider 前，需在 Gateway 主机安装并登录 `agy`。升级到 `1.5.51` 后，Gateway 与 Console 新增 DevEco Code（ACP）支持、鸿蒙 PC 容错探测以及内联执行计划与过程摘要展示。

记忆库会自动升级到 v5。如回退到仅支持旧数据库结构的版本，须同时恢复匹配的数据备份。

[版本说明](https://dl.rcodex.org/rcodex/releases/1.5.51.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
