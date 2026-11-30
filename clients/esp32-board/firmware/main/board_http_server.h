/**
 * 看板本地 HTTP 服务
 *
 * App 扫码后会访问这些接口完成绑定：
 * - GET  /
 * - GET  /status
 * - GET  /wifi/status
 * - GET  /wifi/configure?ssid=...&password=...
 * - GET  /pairing-info
 * - POST /pairing/configure
 */

#pragma once

#include "esp_err.h"

esp_err_t board_http_server_start(void);
