/**
 * MIPI DSI 显示驱动接口
 * 适配 Waveshare ESP32-P4 4寸触摸屏，初始化 MIPI DSI 并注册 LVGL 显示设备
 */

#pragma once

#include "esp_err.h"
#include "lvgl.h"

esp_err_t display_init(void);
lv_display_t *display_get_handle(void);
