# rCoding ESP32 Cute Board

这是 rCoding 专用的 ESP32-P4 桌面小看板固件。它不再兼容旧 VibeCoding Keyboard 的 CLI 审批、USB HID、PTY launcher 或多项目终端业务，只保留旧项目里已经验证过的硬件经验：MIPI DSI 屏幕、LVGL、中文字体、WiFi、HTTP 和音频提示。

## 功能

- 首次联网后显示配对二维码。
- rCoding App 扫码后，Gateway 生成 Board 专用只读 token。
- App 把 Gateway 地址和 token 写入 Board。
- Board 自己轮询 `GET /widget/summary`，显示可爱的运行状态、待处理提醒和 token 能量。

## 目录

| 路径 | 说明 |
|------|------|
| `firmware/` | ESP32-P4 看板固件 |
| `firmware/fonts/` | TTF 中文字体资源 |
| `firmware/main/` | 新看板业务代码与硬件基础模块 |

## 固件编译

ESP-IDF 固件可使用 Windows 原生 CMD 或标准 ESP-IDF 工具链编译：

```cmd
cmd.exe /C "set MSYSTEM= && set MSYSTEM_PREFIX= && set MSYSTEM_CHOST= && set MSYSTEM_CARCH= && cd /d <repo>\clients\esp32-board\firmware && call <ESP_IDF_PATH>\export.bat && idf.py build"
```

目标硬件：Waveshare `ESP32-P4-WIFI6-Touch-LCD-4B`，WiFi 通过 ESP32-C6 协处理器。
