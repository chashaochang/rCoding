/**
 * WiFi 多网络存储与管理模块
 *
 * 功能：
 * 1. 支持保存最多 5 组 WiFi 网络凭据到 NVS
 * 2. 按优先级自动尝试连接已保存网络
 * 3. 提供增删改查接口供设置页和配网模块调用
 * 4. 断线后自动切换到下一优先级网络
 */

#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

/* 最大保存网络数量 */
#define WIFI_STORE_MAX_NETWORKS  5

/* 单个网络连接超时（毫秒） */
#define WIFI_STORE_CONNECT_TIMEOUT_MS  60000

/* 单条 WiFi 网络记录 */
typedef struct {
    char ssid[33];          /* 网络名称，最大 32 字符 + '\0' */
    char password[65];      /* 网络密码，最大 64 字符 + '\0' */
    uint8_t priority;       /* 优先级，数值越小越优先（0 = 最高） */
    bool auto_connect;      /* 是否参与自动连接 */
    uint32_t last_connected;/* 上次成功连接的时间戳（秒级 epoch） */
} wifi_network_t;

/* 自动连接状态回调 */
typedef enum {
    WIFI_STORE_EVT_TRYING,      /* 正在尝试连接某个网络 */
    WIFI_STORE_EVT_CONNECTED,   /* 连接成功 */
    WIFI_STORE_EVT_ALL_FAILED,  /* 所有网络均连接失败 */
    WIFI_STORE_EVT_CANCELLED,   /* 用户取消了连接 */
} wifi_store_event_t;

/* 自动连接进度回调，ssid 为当前正在尝试的网络名 */
typedef void (*wifi_store_event_cb_t)(wifi_store_event_t event, const char *ssid);

/**
 * 初始化 WiFi 存储模块，从 NVS 加载已保存网络列表
 * 应在 NVS 初始化后调用
 */
esp_err_t wifi_store_init(void);

/**
 * 获取已保存网络数量
 */
int wifi_store_get_count(void);

/**
 * 获取已保存网络列表（按优先级排序）
 * @param out_list  输出数组，调用者提供
 * @param max_count 数组容量
 * @return 实际填充的网络数量
 */
int wifi_store_get_list(wifi_network_t *out_list, int max_count);

/**
 * 根据 SSID 查找已保存网络
 * @return 找到返回指向内部记录的指针，未找到返回 NULL
 */
const wifi_network_t *wifi_store_find(const char *ssid);

/**
 * 添加或更新一个网络
 * - 若 SSID 已存在则更新密码和配置
 * - 若不存在且未满则追加到末尾（最低优先级）
 * - 若已满返回 ESP_ERR_NO_MEM
 * @param ssid      网络名称
 * @param password  网络密码
 * @param auto_conn 是否参与自动连接
 */
esp_err_t wifi_store_add(const char *ssid, const char *password, bool auto_conn);

/**
 * 原子替换为唯一网络。
 * 仅应在新网络已经验证连接成功后调用，避免错误凭据导致设备失联。
 */
esp_err_t wifi_store_replace_all(const char *ssid, const char *password);

/**
 * 删除指定 SSID 的网络记录
 * @return ESP_OK 成功，ESP_ERR_NOT_FOUND 未找到
 */
esp_err_t wifi_store_remove(const char *ssid);

/**
 * 清除所有已保存网络
 */
esp_err_t wifi_store_clear_all(void);

/**
 * 调整网络优先级（上移）
 * @param ssid 要上移的网络
 */
esp_err_t wifi_store_move_up(const char *ssid);

/**
 * 调整网络优先级（下移）
 * @param ssid 要下移的网络
 */
esp_err_t wifi_store_move_down(const char *ssid);

/**
 * 设置某个网络的自动连接开关
 */
esp_err_t wifi_store_set_auto_connect(const char *ssid, bool enabled);

/**
 * 按优先级自动尝试连接已保存网络（异步）
 * 每个网络尝试 WIFI_STORE_CONNECT_TIMEOUT_MS 后超时切换下一个
 * @param cb 进度回调，可为 NULL
 */
esp_err_t wifi_store_auto_connect(wifi_store_event_cb_t cb);

/**
 * 取消正在进行的自动连接流程
 */
void wifi_store_cancel_connect(void);

/**
 * 标记某个网络连接成功（更新 last_connected 时间戳并持久化）
 */
void wifi_store_mark_connected(const char *ssid);

/**
 * 将当前内存中的网络列表持久化到 NVS
 */
esp_err_t wifi_store_save(void);
