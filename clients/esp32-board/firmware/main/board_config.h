/**
 * rCoding 看板配置存储
 *
 * 只保存桌面看板真正需要的配置：
 * - Gateway URL
 * - Board 专用只读 token
 * - 设备显示名
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"

#define BOARD_CONFIG_URL_LEN   128
#define BOARD_CONFIG_TOKEN_LEN 96
#define BOARD_CONFIG_NAME_LEN  32
#define BOARD_CONFIG_ID_LEN    40

typedef struct {
    char gateway_url[BOARD_CONFIG_URL_LEN];
    char gateway_token[BOARD_CONFIG_TOKEN_LEN];
    char device_name[BOARD_CONFIG_NAME_LEN];
} board_config_t;

esp_err_t board_config_init(void);
const board_config_t *board_config_get(void);
esp_err_t board_config_save_gateway(const char *gateway_url,
                                    const char *token,
                                    const char *device_name);
void board_config_get_device_id(char *buf, size_t buf_len);
bool board_config_has_gateway(void);
