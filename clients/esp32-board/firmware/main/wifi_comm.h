/**
 * WiFi 通信模块接口
 * 通过 ESP32-C6 协处理器实现 WiFi 6 连接，
 * 运行 TCP 服务端接收主机端下发的 UI 更新和状态消息
 */

#pragma once

#include <stdbool.h>
#include "esp_err.h"

/* 预留回调：当前可爱看板固件只主动轮询 Gateway，不再接收旧主机端 UI 消息。 */
typedef void (*wifi_msg_cb_t)(void);

/* WiFi 链路状态回调 */
typedef enum {
    WIFI_LINK_EVENT_IDLE = 0,
    WIFI_LINK_EVENT_CONNECTING,
    WIFI_LINK_EVENT_CONNECTED,
    WIFI_LINK_EVENT_DISCONNECTED,
    WIFI_LINK_EVENT_CONNECT_FAILED,
} wifi_link_event_t;

typedef void (*wifi_link_cb_t)(wifi_link_event_t event);

/* 初始化 WiFi 通信（连接 AP + 启动 TCP 服务端） */
void wifi_comm_init(wifi_msg_cb_t callback);

/* 注册链路状态回调（配网/UI 状态展示会用到） */
void wifi_comm_set_link_callback(wifi_link_cb_t callback);

/* 检查 WiFi 是否已连接且有客户端接入 */
bool wifi_comm_is_connected(void);

/* 主动连接到指定路由器 */
esp_err_t wifi_comm_connect(const char *ssid, const char *password);

/* 断开当前 STA 连接 */
esp_err_t wifi_comm_disconnect(void);

/* 启动 / 停止 SoftAP 配网热点 */
esp_err_t wifi_comm_start_softap(const char *ssid, const char *password);
esp_err_t wifi_comm_stop_softap(void);

/* 当前链路信息查询 */
const char *wifi_comm_get_ip(void);
const char *wifi_comm_get_ssid(void);

/* 旧审批链路已移除，保留空实现避免驱动层接口大范围震荡。 */
void wifi_comm_send_decision(void *msg);
