# 字体文件目录

本目录存放 TTF 字体文件，用于烧录到 ESP32-P4 的 SPIFFS `fonts` 分区。

## 所需字体文件

将以下字体文件放入本目录：

- `SourceHanSansCN-Regular.ttf` — 思源黑体（常规）
- `SourceHanSansCN-Bold.ttf` — 思源黑体（粗体，可选）

## 获取字体

推荐使用 Google Fonts 提供的思源黑体子集版本（约 5-8MB）：

```bash
# 方式一：从 Google Fonts 下载 Noto Sans SC（思源黑体简体中文版）
# https://fonts.google.com/noto/specimen/Noto+Sans+SC

# 方式二：使用 pyftsubset 裁剪字体（保留 GB2312 + ASCII）
pip install fonttools
pyftsubset NotoSansSC-Regular.ttf --output-file=SourceHanSansCN-Regular.ttf \
    --text-file=../font_chars.txt --layout-features='*'
```

注意：Noto Sans SC 和 Source Han Sans CN 是同一字体的不同发行名称，
下载后重命名为 `SourceHanSansCN-Regular.ttf` 即可。

## 烧录到设备

```bash
cd firmware

# 生成 SPIFFS 镜像并烧录
python -m spiffsgen 10485760 ../firmware/fonts fonts.bin --page-size 256 --block-size 4096
esptool.py --port COMx write_flash 0x810000 fonts.bin
```

或使用项目提供的一键脚本：

```bash
python tools/flash_fonts.py --port COMx
```
