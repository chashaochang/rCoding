# 上游来源

- Dart 与 Android/iOS/macOS 实现：`file_picker 10.3.10`
- HarmonyOS 原生实现：<https://gitcode.com/CPF-Flutter/fluttertpc_file_picker.git>
- HarmonyOS 稳定参考：`10.3.8-ohos-1.0.0`，分支头
  `98af21560ef18e2bc428389e07c12ab7c17b98fb`

本地仅维护 HarmonyOS 平台接入和必要的稳定性修复。更新上游时应保留
`saveFile` 直接透传本次 Dart 字节、不重复缓存已选附件、正确关闭文件描述符，
以及取消选择返回空结果的行为。社区稳定参考版尚未把 Dart 保存字节传入原生层。
