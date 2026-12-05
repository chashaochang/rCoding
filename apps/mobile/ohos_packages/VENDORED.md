# 鸿蒙插件源码来源

这些目录同时保存 Dart 注册接口和鸿蒙原生实现，通过 `pubspec_overrides.yaml` 的相对路径引用。不能只保留 `ohos/`，否则 Flutter 会按下载包中的插件路径重写 OHPM 配置，绕过仓库中的修改。

| 插件 | Dart 接口基线 |
| --- | --- |
| camera_ohos 0.10.10+3 | openharmony-tpc/flutter_packages，提交 `4d4d157cab5a894c1af5e81298577bb9925f1600` |
| image_picker_ohos 0.8.7+4 | openharmony-tpc/flutter_packages，提交 `881e0dbe8fbf67faf541574f93557f826f3ceb3e` |
| sqflite_ohos 2.4.2 | CPF-Flutter/flutter_sqflite，提交 `8cc162bdd90adad2e8c8054b52fc14c1e86000ee` |
| package_info_plus_ohos 0.0.7 | 原锁文件中的 pub 包，归档 SHA256 `8a22a6e393630fbf0231e9d2a9e313160230a8ae71c977070a305ec5241cd77e` |
| shared_preferences_harmonyos 0.0.1 | 原锁文件中的 pub 包，归档 SHA256 `5399d76ecd16c23354f861c2d4fd747871b0e1ccd2e70160eab00c5bbe085acd` |
| url_launcher_harmonyos 0.0.1 | 原锁文件中的 pub 包，归档 SHA256 `10541d26ababec6086c3166b4f3cc4e80153e4bc854b5a4af5786bbaf94a7ddc` |

各目录保留上游许可证。原生部分沿用此前已提交的 SDK 兼容修改，包括 camera 和 sqflite 的 ArkTS 适配。其余三个完整本地包为 file_picker、flutter_zxing、webview_flutter_ohos，沿用各自已有的说明和许可证。

`build-profile.json5` 只提交 entry 模块；Flutter 构建时按当前 Dart 依赖图添加插件模块并生成 HAR。不要提交本机生成的 Pub Cache 路径、HAR、OHPM 锁文件或 `oh_modules/`。
