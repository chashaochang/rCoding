#include "board_config.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "nvs.h"
#include <string.h>
#include <stdio.h>

static const char *TAG = "board_config";
static const char *NVS_NAMESPACE = "rcoding_board";

static board_config_t s_config;

esp_err_t board_config_init(void)
{
    nvs_handle_t handle;
    memset(&s_config, 0, sizeof(s_config));
    strncpy(s_config.device_name, "rCoding Board", sizeof(s_config.device_name) - 1);

    esp_err_t ret = nvs_open(NVS_NAMESPACE, NVS_READONLY, &handle);
    if (ret != ESP_OK) {
        ESP_LOGW(TAG, "未找到看板配置，等待 App 扫码配对");
        return ESP_OK;
    }

    size_t len = sizeof(s_config.gateway_url);
    nvs_get_str(handle, "gw_url", s_config.gateway_url, &len);
    len = sizeof(s_config.gateway_token);
    nvs_get_str(handle, "gw_token", s_config.gateway_token, &len);
    len = sizeof(s_config.device_name);
    nvs_get_str(handle, "name", s_config.device_name, &len);
    nvs_close(handle);

    ESP_LOGI(TAG, "看板配置加载完成: gateway=%s", s_config.gateway_url);
    return ESP_OK;
}

const board_config_t *board_config_get(void)
{
    return &s_config;
}

esp_err_t board_config_save_gateway(const char *gateway_url,
                                    const char *token,
                                    const char *device_name)
{
    nvs_handle_t handle;
    board_config_t previous;
    esp_err_t ret;

    if (!gateway_url || !gateway_url[0] || !token || !token[0]) {
        return ESP_ERR_INVALID_ARG;
    }

    previous = s_config;
    memset(&s_config, 0, sizeof(s_config));
    strncpy(s_config.gateway_url, gateway_url, sizeof(s_config.gateway_url) - 1);
    strncpy(s_config.gateway_token, token, sizeof(s_config.gateway_token) - 1);
    strncpy(s_config.device_name,
            (device_name && device_name[0]) ? device_name : "rCoding Board",
            sizeof(s_config.device_name) - 1);

    ret = nvs_open(NVS_NAMESPACE, NVS_READWRITE, &handle);
    if (ret != ESP_OK) {
        s_config = previous;
        return ret;
    }

    ret = nvs_set_str(handle, "gw_url", s_config.gateway_url);
    if (ret == ESP_OK) ret = nvs_set_str(handle, "gw_token", s_config.gateway_token);
    if (ret == ESP_OK) ret = nvs_set_str(handle, "name", s_config.device_name);
    if (ret == ESP_OK) ret = nvs_commit(handle);
    nvs_close(handle);

    if (ret != ESP_OK) {
        s_config = previous;
        ESP_LOGE(TAG, "保存 Gateway 配置失败，已恢复旧配置: %s", esp_err_to_name(ret));
        return ret;
    }
    ESP_LOGI(TAG, "看板 Gateway 配置已保存");
    return ESP_OK;
}

void board_config_get_device_id(char *buf, size_t buf_len)
{
    uint8_t mac[6] = {0};

    if (!buf || buf_len == 0) {
        return;
    }

    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(buf, buf_len, "esp32p4-%02x%02x%02x%02x%02x%02x",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

bool board_config_has_gateway(void)
{
    return s_config.gateway_url[0] != '\0' && s_config.gateway_token[0] != '\0';
}
