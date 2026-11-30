/**
 * ESP32 看板配网与 Gateway 绑定协调器
 *
 * UI 和 HTTP handler 只提交动作；本模块在独立任务中完成 SoftAP、
 * WiFi 验证、旧网络回退与绑定页生命周期管理。
 */

#pragma once

#include <stdbool.h>
#include "esp_err.h"

esp_err_t board_provisioning_init(void);
esp_err_t board_provisioning_start_initial_wifi_setup(void);
esp_err_t board_provisioning_request_wifi_switch(void);
esp_err_t board_provisioning_request_gateway_switch(void);
esp_err_t board_provisioning_submit_wifi(const char *ssid, const char *password);
void board_provisioning_gateway_configured(void);
void board_provisioning_cancel_active(void);
bool board_provisioning_gateway_switch_active(void);
