/**
 * 字体加载器
 * 运行时从 SPIFFS 加载 TTF 字体，支持完整中文字符集
 * 终端区域使用 JetBrains Mono 等宽字体
 */

#pragma once

#include "lvgl.h"
#include "esp_err.h"

/* 全局字体指针（运行时加载后赋值） */
extern const lv_font_t *font_cn_text;      /* 思源黑体 16px - UI 正文 */
extern const lv_font_t *font_cn_title;     /* 思源黑体 28px - 中文重点信息 */
extern const lv_font_t *font_mono_term;    /* 内置等宽/辅助文本 fallback */

/**
 * 初始化字体加载器
 * 挂载 SPIFFS 并加载 TTF 字体文件
 * 必须在 display_init() 之后、ui_init() 之前调用
 *
 * @return ESP_OK 成功，ESP_FAIL 失败（将回退到内置 Montserrat）
 */
esp_err_t font_loader_init(void);
