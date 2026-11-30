/**
 * WiFi 多网络存储与管理模块
 *
 * 实现：
 * 1. NVS 持久化存储最多 5 组 WiFi 凭据
 * 2. 按优先级排序的自动连接任务（FreeRTOS task）
 * 3. 支持取消连接、断线自动切换
 */

#include "wifi_store.h"
#include "wifi_comm.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include <string.h>
#include <stdlib.h>

static const char *TAG = "wifi_store";

#define NVS_NAMESPACE       "wifi_nets"
#define NVS_KEY_COUNT       "count"

/* 事件组标志位 */
#define EVT_CONNECTED       BIT0
#define EVT_FAILED          BIT1
#define EVT_CANCEL          BIT2

/* 内部存储 */
static wifi_network_t s_networks[WIFI_STORE_MAX_NETWORKS];
static int s_count = 0;
static EventGroupHandle_t s_evt_group = NULL;
static TaskHandle_t s_auto_task = NULL;
static wifi_store_event_cb_t s_event_cb = NULL;
static bool s_initialized = false;

/* ========== NVS 读写辅助 ========== */

static void make_key(char *buf, size_t buf_size, int idx, const char *suffix)
{
    snprintf(buf, buf_size, "w%d_%s", idx, suffix);
}

static esp_err_t load_from_nvs(void)
{
    nvs_handle_t handle;
    char key[16];

    esp_err_t ret = nvs_open(NVS_NAMESPACE, NVS_READONLY, &handle);
    if (ret != ESP_OK) {
        s_count = 0;
        return ESP_OK;
    }

    uint8_t count = 0;
    if (nvs_get_u8(handle, NVS_KEY_COUNT, &count) != ESP_OK) {
        count = 0;
    }
    if (count > WIFI_STORE_MAX_NETWORKS) {
        count = WIFI_STORE_MAX_NETWORKS;
    }

    memset(s_networks, 0, sizeof(s_networks));
    s_count = 0;

    for (int i = 0; i < count; i++) {
        wifi_network_t *net = &s_networks[s_count];
        size_t len;

        make_key(key, sizeof(key), i, "ssid");
        len = sizeof(net->ssid);
        if (nvs_get_str(handle, key, net->ssid, &len) != ESP_OK || net->ssid[0] == '\0') {
            continue;
        }

        make_key(key, sizeof(key), i, "pass");
        len = sizeof(net->password);
        nvs_get_str(handle, key, net->password, &len);

        make_key(key, sizeof(key), i, "prio");
        nvs_get_u8(handle, key, &net->priority);

        make_key(key, sizeof(key), i, "auto");
        uint8_t auto_val = 1;
        nvs_get_u8(handle, key, &auto_val);
        net->auto_connect = (auto_val != 0);

        make_key(key, sizeof(key), i, "last");
        nvs_get_u32(handle, key, &net->last_connected);

        s_count++;
    }

    nvs_close(handle);
    ESP_LOGI(TAG, "从 NVS 加载了 %d 个已保存网络", s_count);
    return ESP_OK;
}

static int compare_by_priority(const void *a, const void *b)
{
    const wifi_network_t *na = (const wifi_network_t *)a;
    const wifi_network_t *nb = (const wifi_network_t *)b;
    return (int)na->priority - (int)nb->priority;
}

static void sort_networks(void)
{
    if (s_count > 1) {
        qsort(s_networks, s_count, sizeof(wifi_network_t), compare_by_priority);
    }
}

static void reassign_priorities(void)
{
    for (int i = 0; i < s_count; i++) {
        s_networks[i].priority = (uint8_t)i;
    }
}

/* ========== 自动连接链路回调 ========== */

static void auto_connect_link_cb(wifi_link_event_t event)
{
    if (!s_evt_group) return;

    switch (event) {
    case WIFI_LINK_EVENT_CONNECTED:
        xEventGroupSetBits(s_evt_group, EVT_CONNECTED);
        break;
    case WIFI_LINK_EVENT_CONNECT_FAILED:
        xEventGroupSetBits(s_evt_group, EVT_FAILED);
        break;
    default:
        break;
    }
}

/* ========== 自动连接任务 ========== */

static void auto_connect_task(void *arg)
{
    wifi_store_event_cb_t cb = (wifi_store_event_cb_t)arg;
    bool connected = false;

    wifi_comm_set_link_callback(auto_connect_link_cb);

    for (int i = 0; i < s_count; i++) {
        wifi_network_t *net = &s_networks[i];

        if (!net->auto_connect || net->ssid[0] == '\0') {
            continue;
        }

        ESP_LOGI(TAG, "尝试连接网络 [%d/%d]: %s", i + 1, s_count, net->ssid);
        if (cb) {
            cb(WIFI_STORE_EVT_TRYING, net->ssid);
        }

        xEventGroupClearBits(s_evt_group, EVT_CONNECTED | EVT_FAILED | EVT_CANCEL);

        esp_err_t ret = wifi_comm_connect(net->ssid, net->password);
        if (ret != ESP_OK) {
            ESP_LOGW(TAG, "发起连接失败: %s", net->ssid);
            continue;
        }

        EventBits_t bits = xEventGroupWaitBits(
            s_evt_group,
            EVT_CONNECTED | EVT_FAILED | EVT_CANCEL,
            pdTRUE,
            pdFALSE,
            pdMS_TO_TICKS(WIFI_STORE_CONNECT_TIMEOUT_MS)
        );

        if (bits & EVT_CANCEL) {
            ESP_LOGI(TAG, "自动连接已取消");
            wifi_comm_disconnect();
            if (cb) {
                cb(WIFI_STORE_EVT_CANCELLED, net->ssid);
            }
            goto done;
        }

        if (bits & EVT_CONNECTED) {
            ESP_LOGI(TAG, "连接成功: %s", net->ssid);
            wifi_store_mark_connected(net->ssid);
            connected = true;
            if (cb) {
                cb(WIFI_STORE_EVT_CONNECTED, net->ssid);
            }
            goto done;
        }

        /* 超时或失败，断开后尝试下一个 */
        ESP_LOGW(TAG, "连接超时或失败: %s", net->ssid);
        wifi_comm_disconnect();
        vTaskDelay(pdMS_TO_TICKS(500));
    }

    if (!connected) {
        ESP_LOGW(TAG, "所有已保存网络均连接失败");
        if (cb) {
            cb(WIFI_STORE_EVT_ALL_FAILED, NULL);
        }
    }

done:
    wifi_comm_set_link_callback(NULL);
    s_auto_task = NULL;
    vTaskDelete(NULL);
}

/* ========== 公开接口 ========== */

esp_err_t wifi_store_init(void)
{
    if (s_initialized) {
        return ESP_OK;
    }

    s_evt_group = xEventGroupCreate();
    if (!s_evt_group) {
        return ESP_ERR_NO_MEM;
    }

    esp_err_t ret = load_from_nvs();
    if (ret == ESP_OK) {
        sort_networks();
    }

    s_initialized = true;
    return ret;
}

int wifi_store_get_count(void)
{
    return s_count;
}

int wifi_store_get_list(wifi_network_t *out_list, int max_count)
{
    int n = (s_count < max_count) ? s_count : max_count;
    if (n > 0 && out_list) {
        memcpy(out_list, s_networks, n * sizeof(wifi_network_t));
    }
    return n;
}

const wifi_network_t *wifi_store_find(const char *ssid)
{
    if (!ssid) return NULL;
    for (int i = 0; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            return &s_networks[i];
        }
    }
    return NULL;
}

esp_err_t wifi_store_add(const char *ssid, const char *password, bool auto_conn)
{
    if (!ssid || !ssid[0]) {
        return ESP_ERR_INVALID_ARG;
    }

    /* 已存在则更新 */
    for (int i = 0; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            if (password) {
                strncpy(s_networks[i].password, password, sizeof(s_networks[i].password) - 1);
                s_networks[i].password[sizeof(s_networks[i].password) - 1] = '\0';
            }
            s_networks[i].auto_connect = auto_conn;
            ESP_LOGI(TAG, "更新已有网络: %s", ssid);
            return wifi_store_save();
        }
    }

    /* 容量检查 */
    if (s_count >= WIFI_STORE_MAX_NETWORKS) {
        ESP_LOGW(TAG, "已保存网络已达上限 (%d)", WIFI_STORE_MAX_NETWORKS);
        return ESP_ERR_NO_MEM;
    }

    /* 追加到末尾 */
    wifi_network_t *net = &s_networks[s_count];
    memset(net, 0, sizeof(wifi_network_t));
    strncpy(net->ssid, ssid, sizeof(net->ssid) - 1);
    if (password) {
        strncpy(net->password, password, sizeof(net->password) - 1);
    }
    net->priority = (uint8_t)s_count;
    net->auto_connect = auto_conn;
    net->last_connected = 0;
    s_count++;

    ESP_LOGI(TAG, "添加新网络: %s (优先级 %d)", ssid, net->priority);
    return wifi_store_save();
}

esp_err_t wifi_store_replace_all(const char *ssid, const char *password)
{
    wifi_network_t backup[WIFI_STORE_MAX_NETWORKS];
    int backup_count;
    esp_err_t ret;

    if (!ssid || !ssid[0]) {
        return ESP_ERR_INVALID_ARG;
    }

    /* 只在新 WiFi 已经拿到 IP 后替换；写入失败时恢复内存中的旧列表。 */
    memcpy(backup, s_networks, sizeof(backup));
    backup_count = s_count;

    memset(s_networks, 0, sizeof(s_networks));
    s_count = 1;
    strncpy(s_networks[0].ssid, ssid, sizeof(s_networks[0].ssid) - 1);
    if (password) {
        strncpy(s_networks[0].password, password, sizeof(s_networks[0].password) - 1);
    }
    s_networks[0].priority = 0;
    s_networks[0].auto_connect = true;
    s_networks[0].last_connected = (uint32_t)(esp_timer_get_time() / 1000000ULL);

    ret = wifi_store_save();
    if (ret != ESP_OK) {
        memcpy(s_networks, backup, sizeof(s_networks));
        s_count = backup_count;
        ESP_LOGE(TAG, "替换 WiFi 列表失败，已恢复旧配置: %s", esp_err_to_name(ret));
        return ret;
    }

    ESP_LOGI(TAG, "WiFi 列表已替换为唯一网络: %s", ssid);
    return ESP_OK;
}

esp_err_t wifi_store_remove(const char *ssid)
{
    if (!ssid) return ESP_ERR_INVALID_ARG;

    for (int i = 0; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            /* 将后面的元素前移 */
            for (int j = i; j < s_count - 1; j++) {
                s_networks[j] = s_networks[j + 1];
            }
            s_count--;
            memset(&s_networks[s_count], 0, sizeof(wifi_network_t));
            reassign_priorities();
            ESP_LOGI(TAG, "已删除网络: %s, 剩余 %d 个", ssid, s_count);
            return wifi_store_save();
        }
    }

    return ESP_ERR_NOT_FOUND;
}

esp_err_t wifi_store_clear_all(void)
{
    memset(s_networks, 0, sizeof(s_networks));
    s_count = 0;
    ESP_LOGI(TAG, "已清除所有保存的网络");
    return wifi_store_save();
}

esp_err_t wifi_store_move_up(const char *ssid)
{
    if (!ssid) return ESP_ERR_INVALID_ARG;

    for (int i = 1; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            wifi_network_t tmp = s_networks[i];
            s_networks[i] = s_networks[i - 1];
            s_networks[i - 1] = tmp;
            reassign_priorities();
            return wifi_store_save();
        }
    }
    return ESP_ERR_NOT_FOUND;
}

esp_err_t wifi_store_move_down(const char *ssid)
{
    if (!ssid) return ESP_ERR_INVALID_ARG;

    for (int i = 0; i < s_count - 1; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            wifi_network_t tmp = s_networks[i];
            s_networks[i] = s_networks[i + 1];
            s_networks[i + 1] = tmp;
            reassign_priorities();
            return wifi_store_save();
        }
    }
    return ESP_ERR_NOT_FOUND;
}

esp_err_t wifi_store_set_auto_connect(const char *ssid, bool enabled)
{
    if (!ssid) return ESP_ERR_INVALID_ARG;

    for (int i = 0; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            s_networks[i].auto_connect = enabled;
            return wifi_store_save();
        }
    }
    return ESP_ERR_NOT_FOUND;
}

esp_err_t wifi_store_auto_connect(wifi_store_event_cb_t cb)
{
    if (s_count == 0) {
        ESP_LOGW(TAG, "没有已保存的网络，跳过自动连接");
        if (cb) {
            cb(WIFI_STORE_EVT_ALL_FAILED, NULL);
        }
        return ESP_OK;
    }

    if (s_auto_task) {
        ESP_LOGW(TAG, "自动连接任务已在运行");
        return ESP_ERR_INVALID_STATE;
    }

    s_event_cb = cb;
    BaseType_t ret = xTaskCreate(
        auto_connect_task,
        "wifi_auto",
        4096,
        (void *)cb,
        5,
        &s_auto_task
    );

    return (ret == pdPASS) ? ESP_OK : ESP_ERR_NO_MEM;
}

void wifi_store_cancel_connect(void)
{
    if (s_evt_group) {
        xEventGroupSetBits(s_evt_group, EVT_CANCEL);
    }
}

void wifi_store_mark_connected(const char *ssid)
{
    if (!ssid) return;

    for (int i = 0; i < s_count; i++) {
        if (strcmp(s_networks[i].ssid, ssid) == 0) {
            s_networks[i].last_connected = (uint32_t)(esp_timer_get_time() / 1000000ULL);
            wifi_store_save();
            return;
        }
    }
}

esp_err_t wifi_store_save(void)
{
    nvs_handle_t handle;
    char key[16];

    esp_err_t ret = nvs_open(NVS_NAMESPACE, NVS_READWRITE, &handle);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "打开 NVS 失败: %s", esp_err_to_name(ret));
        return ret;
    }

    ret = nvs_set_u8(handle, NVS_KEY_COUNT, (uint8_t)s_count);
    if (ret != ESP_OK) {
        nvs_close(handle);
        return ret;
    }

    for (int i = 0; i < WIFI_STORE_MAX_NETWORKS; i++) {
        if (i < s_count) {
            wifi_network_t *net = &s_networks[i];

            make_key(key, sizeof(key), i, "ssid");
            ret = nvs_set_str(handle, key, net->ssid);
            if (ret != ESP_OK) break;

            make_key(key, sizeof(key), i, "pass");
            ret = nvs_set_str(handle, key, net->password);
            if (ret != ESP_OK) break;

            make_key(key, sizeof(key), i, "prio");
            ret = nvs_set_u8(handle, key, net->priority);
            if (ret != ESP_OK) break;

            make_key(key, sizeof(key), i, "auto");
            ret = nvs_set_u8(handle, key, net->auto_connect ? 1 : 0);
            if (ret != ESP_OK) break;

            make_key(key, sizeof(key), i, "last");
            ret = nvs_set_u32(handle, key, net->last_connected);
            if (ret != ESP_OK) break;
        } else {
            /* 清除多余的旧记录 */
            make_key(key, sizeof(key), i, "ssid");
            ret = nvs_erase_key(handle, key);
            if (ret != ESP_OK && ret != ESP_ERR_NVS_NOT_FOUND) break;
            make_key(key, sizeof(key), i, "pass");
            ret = nvs_erase_key(handle, key);
            if (ret != ESP_OK && ret != ESP_ERR_NVS_NOT_FOUND) break;
            make_key(key, sizeof(key), i, "prio");
            ret = nvs_erase_key(handle, key);
            if (ret != ESP_OK && ret != ESP_ERR_NVS_NOT_FOUND) break;
            make_key(key, sizeof(key), i, "auto");
            ret = nvs_erase_key(handle, key);
            if (ret != ESP_OK && ret != ESP_ERR_NVS_NOT_FOUND) break;
            make_key(key, sizeof(key), i, "last");
            ret = nvs_erase_key(handle, key);
            if (ret != ESP_OK && ret != ESP_ERR_NVS_NOT_FOUND) break;
            ret = ESP_OK;
        }
    }

    if (ret == ESP_OK) {
        ret = nvs_commit(handle);
    }
    nvs_close(handle);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "保存 WiFi 列表失败: %s", esp_err_to_name(ret));
        return ret;
    }
    ESP_LOGI(TAG, "已保存 %d 个网络到 NVS", s_count);
    return ESP_OK;
}
