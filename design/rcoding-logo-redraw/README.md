# rCoding 图标

`rcoding-mark.svg` 是石墨底、薄荷绿 r 和暖白 C 的矢量原稿，`rcoding-logo-full.svg` 是带字标的横版组合。

`rcoding-logo.png` 是 1024 × 1024 的不透明 RGB 母图。由原稿导出时将两处矩形的 `rx` 设为 0，再以 1024 × 1024 导出。iOS 由系统裁切形状，桌面生成脚本添加圆角和 macOS 安全区。

```sh
python3 apps/desktop/scripts/generate-rounded-icon.py
python3 scripts/generate_mobile_app_icons.py
```

两条命令都支持 `--verify`。修改图形时也要同步 Android 自适应和通知栏矢量、Flutter `AppBrandMark`、Console 和 Relay 栅格图标。

打开 [各端预览](rcoding-platform-preview.html) 查看实际资源的显示效果。
