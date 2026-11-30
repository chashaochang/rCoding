/**
 * 桌面看板本地时钟
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>

void board_time_init(void);
bool board_time_has_synced_time(void);
bool board_time_format_time(char *buf, size_t len);
bool board_time_format_date(char *buf, size_t len);
