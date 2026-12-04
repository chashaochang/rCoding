/**
 * rCoding 看板屏幕电源管理
 *
 * 负责背光亮度、自动息屏、触摸唤醒和物理按键关屏。
 */

#pragma once

#include "esp_err.h"
#include <stdbool.h>
#include <stdint.h>

typedef enum {
    BOARD_POWER_ACTIVE = 0,
    BOARD_POWER_DIM,
    BOARD_POWER_SCREEN_OFF,
} board_power_level_t;

esp_err_t board_power_init(void);
void board_power_activity(void);
bool board_power_consume_wake(void);
void board_power_toggle_screen(void);
void board_power_set_brightness(uint8_t pct);
void board_power_set_screen_off_sec(uint32_t sec);
board_power_level_t board_power_get_level(void);

