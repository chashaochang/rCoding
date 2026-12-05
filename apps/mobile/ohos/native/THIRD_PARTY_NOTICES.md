# 鸿蒙本地安装组件来源

本目录的原生组件用于本地签名与本机无线调试，不使用远端签名服务。

## hapsigner

- 来源：`https://github.com/harmony-contrib/hapsigner-rs`
- 固定提交：`519783fd0002603bf518ff8f96a757517fccc00d`
- MIT；许可证和上游第三方声明见 `third_party/hapsigner/`。
- 禁用默认 CLI/development 功能；不打包上游开发测试证书及私钥。
- 本地安全补丁：解码单文件及实际解压量有界；签名块数量、总长先校验再分配。

## HDC 传输

- 来源：`https://github.com/thx853068675-dev/QSStore`
- 固定提交：`2b50460a9847a85ec385c56b4891bbcf77f71200`
- 其传输实现源于 Muka Rust HDC：`https://github.com/Attect/muka_rust_hdc`，
  基准提交 `4a2d9c42059b3ff346f4d3f533cf781a5fbe70ba`，MIT。
- 保留双方 MIT 许可证；本项目的安全边界和改动另在接入说明中记录。
- 不接入第三方商店、账号、私钥备份或自动卸载/删除证书流程。

## DeepSeek 鲸鱼娘桌宠素材

- 资源：`entry/src/main/resources/rawfile/pet/deepseek_whale_idle.png`、`deepseek_whale_wave.png`。
- 来源：`Yelloooooow/dsh-whale-pet` 的 `assets/shrunk_codex_180.png`、`assets/codex_wave.png`，对应上游角色项目 `YunYueSama/codex-deepseek-pet`。
- 处理：仅调整本地文件名并接入 ArkUI PNG 帧播放，没有把带文字气泡的参考海报打进应用。
- 分发时保留来源项目署名和许可说明；上游仓库对社区参考图的再授权范围以其随附许可文件为准。
