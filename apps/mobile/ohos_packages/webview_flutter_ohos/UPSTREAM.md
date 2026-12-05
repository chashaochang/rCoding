# 上游来源

- HarmonyOS 实现：<https://gitcode.com/openharmony-tpc/flutter_packages.git>
- 上游分支：`br_webview_flutter-v4.13.0_ohos`
- 上游提交：`4c55cac26756e0a3e74098e837f598587e2e8e83`
- 插件版本：`webview_flutter_ohos 4.7.0`

本地仅将 `webview_flutter_platform_interface` 从上游仓库内相对路径改为
兼容的 hosted 版本约束，并补齐源码直接使用的 `meta` 依赖，使其能与项目
现有 `webview_flutter 4.14.1` 共存。
更新上游时应继续保留现有内联可视化安全边界：仅加载 `data:` 和
`about:blank`，不注册 JavaScript Channel，也不预创建常驻 WebView。
