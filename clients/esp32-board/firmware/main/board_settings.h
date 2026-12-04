/**
 * rCoding 看板本地设置
 *
 * 保存只属于小屏自己的体验设置，不影响 Gateway 配对信息。
 */

#pragma once

#include "esp_err.h"
#include <stdint.h>

typedef struct {
    uint8_t brightness;
    uint16_t screen_off_sec;
} board_settings_t;

esp_err_t board_settings_init(void);
const board_settings_t *board_settings_get(void);
esp_err_t board_settings_save(const board_settings_t *settings);
void board_settings_apply_runtime(void);
uint16_t board_settings_set_screen_off(uint16_t sec);
uint8_t board_settings_set_brightness(uint8_t pct);
uint16_t board_settings_cycle_screen_off(void);
uint8_t board_settings_cycle_brightness(void);
const char *board_settings_screen_off_label(uint16_t sec);
