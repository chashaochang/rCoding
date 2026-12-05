#include "board_gateway_client.h"
#include "audio.h"
#include "board_config.h"
#include "board_ui.h"
#include "cJSON.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_crt_bundle.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "wifi_comm.h"
#include "wifi_store.h"
#include <stdio.h>
#include <string.h>

static const char *TAG = "board_gateway";

#define POLL_INTERVAL_MS 60000
#define GATEWAY_HTTP_TIMEOUT_MS 20000
#define HTTP_BODY_CAP    8192
#define TOKEN_HOUR_HOT   20000000
#define WIFI_WAIT_INTERVAL_MS 2000

static const uint32_t RETRY_DELAYS_MS[] = {2000, 5000, 15000, 30000, 60000};

typedef enum {
    GATEWAY_POLL_OK = 0,
    GATEWAY_POLL_NO_WIFI,
    GATEWAY_POLL_NO_CONFIG,
    GATEWAY_POLL_TRANSIENT,
    GATEWAY_POLL_AUTH,
    GATEWAY_POLL_NOT_FOUND,
    GATEWAY_POLL_PROTOCOL,
} gateway_poll_result_t;

typedef struct {
    char *buf;
    int len;
    int cap;
    bool overflow;
} http_capture_t;

static bool s_started = false;
static TaskHandle_t s_poll_task = NULL;
static char s_http_body[HTTP_BODY_CAP];
static bool s_sound_has_snapshot = false;
static bool s_gateway_online = false;
static bool s_has_good_snapshot = false;
static board_ui_snapshot_t s_last_good_snapshot;
static board_ui_state_t s_last_state = BOARD_UI_STATE_BOOT;
static int s_last_pending = 0;
static int s_last_running = 0;
static int s_last_completed = 0;
static int s_last_failed = 0;

static esp_err_t capture_http_event(esp_http_client_event_t *evt)
{
    http_capture_t *capture = (http_capture_t *)evt->user_data;

    if (evt->event_id != HTTP_EVENT_ON_DATA || !capture || !evt->data || evt->data_len <= 0) {
        return ESP_OK;
    }

    int remaining = capture->cap - capture->len - 1;
    int copy_len = evt->data_len < remaining ? evt->data_len : remaining;
    if (copy_len <= 0) {
        capture->overflow = true;
        return ESP_OK;
    }

    memcpy(capture->buf + capture->len, evt->data, copy_len);
    capture->len += copy_len;
    capture->buf[capture->len] = '\0';
    if (copy_len < evt->data_len) {
        capture->overflow = true;
    }
    return ESP_OK;
}

static int json_int(cJSON *obj, const char *key)
{
    if (!obj) {
        return 0;
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsNumber(node)) ? node->valueint : 0;
}

static const char *json_str(cJSON *obj, const char *key)
{
    if (!obj) {
        return "";
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsString(node)) ? node->valuestring : "";
}

static cJSON *json_obj(cJSON *obj, const char *key)
{
    if (!obj) {
        return NULL;
    }
    cJSON *node = cJSON_GetObjectItem(obj, key);
    return (node && cJSON_IsObject(node)) ? node : NULL;
}

static void fill_hourly_tokens(board_ui_snapshot_t *snapshot, cJSON *trend)
{
    cJSON *points = cJSON_GetObjectItem(trend, "points");
    int size;
    int count;
    int start;
    int offset;

    if (!snapshot || !points || !cJSON_IsArray(points)) {
        return;
    }

    size = cJSON_GetArraySize(points);
    count = size < BOARD_UI_TOKEN_HOURS ? size : BOARD_UI_TOKEN_HOURS;
    start = size > BOARD_UI_TOKEN_HOURS ? size - BOARD_UI_TOKEN_HOURS : 0;
    offset = BOARD_UI_TOKEN_HOURS - count;

    for (int i = 0; i < count; i++) {
        cJSON *point = cJSON_GetArrayItem(points, start + i);
        snapshot->hourly_tokens[offset + i] = json_int(point, "tokens");
    }
}

static void copy_text(char *dst, size_t dst_len, const char *src)
{
    if (!dst || dst_len == 0) {
        return;
    }
    snprintf(dst, dst_len, "%s", src && src[0] ? src : "");
}

static void fill_local_info(board_ui_snapshot_t *snapshot)
{
    const board_config_t *config = board_config_get();

    if (!snapshot) {
        return;
    }

    copy_text(snapshot->gateway_url, sizeof(snapshot->gateway_url), config->gateway_url);
    copy_text(snapshot->wifi_ssid, sizeof(snapshot->wifi_ssid), wifi_comm_get_ssid());
    copy_text(snapshot->ip, sizeof(snapshot->ip), wifi_comm_get_ip());

    /*
     * Gateway 摘要成功时会返回真实 gatewayName。
     * 离线/请求失败时仍显示本地已保存的设备名，避免配置页退回“未命名”。
     */
    if (!snapshot->gateway_name[0]) {
        copy_text(snapshot->gateway_name, sizeof(snapshot->gateway_name),
                  config->device_name[0] ? config->device_name : "rCoding Board");
    }
}

static void mark_gateway_offline(void)
{
    if (s_gateway_online) {
        audio_play(AUDIO_DISCONNECTED);
    }
    s_gateway_online = false;
}

static void show_connection_issue(const char *title, const char *subtitle)
{
    board_ui_snapshot_t snapshot = {0};

    if (s_has_good_snapshot) {
        snapshot = s_last_good_snapshot;
    }
    snapshot.state = BOARD_UI_STATE_ERROR;
    copy_text(snapshot.title, sizeof(snapshot.title), title);
    copy_text(snapshot.subtitle, sizeof(snapshot.subtitle), subtitle);
    copy_text(snapshot.activity, sizeof(snapshot.activity), subtitle);
    fill_local_info(&snapshot);
    board_ui_show_snapshot(&snapshot);
}

static void play_state_change_sound(const board_ui_snapshot_t *snapshot)
{
    int pending;

    if (!snapshot) {
        return;
    }

    pending = snapshot->waiting_approval + snapshot->pending_input;
    if (!s_sound_has_snapshot) {
        audio_play(AUDIO_CONNECTED);
        s_sound_has_snapshot = true;
        s_gateway_online = true;
    } else if (!s_gateway_online) {
        audio_play(AUDIO_CONNECTED);
        s_gateway_online = true;
    } else if (snapshot->failed > s_last_failed ||
               (snapshot->state == BOARD_UI_STATE_ERROR && snapshot->state != s_last_state)) {
        audio_play(AUDIO_DANGER);
    } else if (pending > s_last_pending ||
               (snapshot->state == BOARD_UI_STATE_WAITING && snapshot->state != s_last_state)) {
        audio_play(AUDIO_NEW_ACTION);
    } else if (s_last_running > 0 && snapshot->running == 0 && snapshot->completed > s_last_completed) {
        audio_play(AUDIO_CONFIRM);
    } else if (snapshot->state != s_last_state) {
        if (snapshot->state == BOARD_UI_STATE_DONE) {
            audio_play(AUDIO_CONFIRM);
        } else if (snapshot->state == BOARD_UI_STATE_RUNNING) {
            audio_play(AUDIO_CONNECTED);
        }
    }

    s_last_state = snapshot->state;
    s_last_pending = pending;
    s_last_running = snapshot->running;
    s_last_completed = snapshot->completed;
    s_last_failed = snapshot->failed;
}

static esp_http_client_handle_t create_http_client(const char *url,
                                                   http_capture_t *capture)
{
    esp_http_client_config_t http_config = {
        .url = url,
        .event_handler = capture_http_event,
        .user_data = capture,
        /*
         * 公网 Gateway 偶尔会在 Cloudflare/TLS 后超过 5 秒才返回摘要。
         * 这里给小看板更长等待时间，避免把慢响应误判成 Gateway 失联。
         */
        .timeout_ms = GATEWAY_HTTP_TIMEOUT_MS,
        .buffer_size = 1024,
        .buffer_size_tx = 512,
        .crt_bundle_attach = esp_crt_bundle_attach,
    };

    return esp_http_client_init(&http_config);
}

static bool apply_summary(const char *body)
{
    cJSON *root = cJSON_Parse(body);
    cJSON *counts;
    cJSON *trend;
    cJSON *primary;
    cJSON *primary_usage;
    board_ui_snapshot_t snapshot = {0};
    int pending;
    int token_load;

    if (!root) {
        ESP_LOGW(TAG, "Gateway 摘要 JSON 解析失败");
        return false;
    }

    counts = cJSON_GetObjectItem(root, "counts");
    trend = cJSON_GetObjectItem(root, "tokenTrend");
    primary = cJSON_GetObjectItem(root, "primarySession");
    primary_usage = primary ? json_obj(primary, "tokenUsage") : NULL;

    snapshot.sessions = json_int(counts, "sessions");
    snapshot.running = json_int(counts, "running");
    snapshot.waiting_approval = json_int(counts, "waitingApproval");
    snapshot.pending_input = json_int(counts, "pendingInput");
    snapshot.completed = json_int(counts, "completed");
    snapshot.failed = json_int(counts, "failed");
    snapshot.cancelled = json_int(counts, "cancelled");
    snapshot.resumable = json_int(counts, "resumable");
    snapshot.today_tokens = json_int(trend, "todayTokens");
    snapshot.seven_day_tokens = json_int(trend, "sevenDayTokens");
    snapshot.last_hour_tokens = json_int(trend, "lastHourTokens");
    snapshot.peak_hourly_tokens = json_int(trend, "peakHourlyTokens");
    snapshot.total_tokens = json_int(trend, "totalTokens");
    snapshot.current_session_tokens = json_int(primary_usage, "totalTokens");
    snapshot.last_turn_tokens = json_int(primary_usage, "lastTokens");
    snapshot.state = BOARD_UI_STATE_IDLE;
    snapshot.energy_percent = 6;
    fill_hourly_tokens(&snapshot, trend);

    copy_text(snapshot.gateway_name, sizeof(snapshot.gateway_name), json_str(root, "gatewayName"));
    copy_text(snapshot.gateway_version, sizeof(snapshot.gateway_version), json_str(root, "gatewayVersion"));
    fill_local_info(&snapshot);
    if (primary) {
        copy_text(snapshot.workspace, sizeof(snapshot.workspace), json_str(primary, "workspaceName"));
        copy_text(snapshot.activity, sizeof(snapshot.activity), json_str(primary, "activitySummary"));
    }

    pending = snapshot.waiting_approval + snapshot.pending_input;
    /*
     * 顶部细条只表达最近一小时热度，不再表达“预算百分比”。
     * TOKEN 页会用最近 12 小时格子展示具体强度。
     */
    token_load = (snapshot.last_hour_tokens * 100) / TOKEN_HOUR_HOT;
    if (snapshot.last_hour_tokens > 0 && token_load < 1) token_load = 1;
    if (token_load > 100) token_load = 100;
    snapshot.energy_percent = token_load;

    if (pending > 0) {
        snapshot.state = BOARD_UI_STATE_WAITING;
        snprintf(snapshot.title, sizeof(snapshot.title), "等你一下");
        snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "叮！有 %d 件小事等你点头", pending);
        if (!snapshot.activity[0]) {
            copy_text(snapshot.activity, sizeof(snapshot.activity), json_str(primary, "pendingSummary"));
        }
    } else if (snapshot.running > 0) {
        snapshot.state = BOARD_UI_STATE_RUNNING;
        snprintf(snapshot.title, sizeof(snapshot.title), "正在干活");
        snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "%s 正在认真敲键盘",
                 snapshot.workspace[0] ? snapshot.workspace : "AI");
    } else if (primary && strcmp(json_str(primary, "status"), "completed") == 0) {
        snapshot.state = BOARD_UI_STATE_DONE;
        snprintf(snapshot.title, sizeof(snapshot.title), "刚刚收工");
        snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "成果已经躺在 App 里");
    } else if (primary && strcmp(json_str(primary, "status"), "failed") == 0) {
        snapshot.state = BOARD_UI_STATE_ERROR;
        snprintf(snapshot.title, sizeof(snapshot.title), "摔了一跤");
        snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "去 App 看看哪里卡住了");
    } else {
        snapshot.state = BOARD_UI_STATE_IDLE;
        snprintf(snapshot.title, sizeof(snapshot.title), "可以派活");
        snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "今天很安静，小 Codex 待命中");
    }

    if (!snapshot.activity[0]) {
        if (snapshot.sessions > 0) {
            snprintf(snapshot.activity, sizeof(snapshot.activity), "共有 %d 个任务，%d 个可继续", snapshot.sessions, snapshot.resumable);
        } else {
            snprintf(snapshot.activity, sizeof(snapshot.activity), "还没有任务，适合发起一个新想法");
        }
    }

    play_state_change_sound(&snapshot);
    s_last_good_snapshot = snapshot;
    s_has_good_snapshot = true;
    board_ui_show_snapshot(&snapshot);
    ESP_LOGI(TAG, "Gateway 摘要已更新: running=%d waiting=%d todayTokens=%d ip=%s",
             snapshot.running, pending, snapshot.today_tokens, snapshot.ip);
    cJSON_Delete(root);
    return true;
}

static void build_board_url(char *buf, size_t buf_len)
{
    snprintf(buf, buf_len, "http://%s:9876", wifi_comm_get_ip());
}

static void build_pairing_uri(char *buf, size_t buf_len)
{
    char board_id[BOARD_CONFIG_ID_LEN] = {0};

    board_config_get_device_id(board_id, sizeof(board_id));
    snprintf(buf, buf_len,
             "rcoding-board://pair?boardId=%s&boardUrl=http%%3A%%2F%%2F%s%%3A9876&name=rCoding%%20Cute%%20Board",
             board_id, wifi_comm_get_ip());
}

static const char *reconnect_title(int failure_number)
{
    return failure_number >= 3 ? "Gateway 重连中" : "Gateway 暂时失联";
}

static gateway_poll_result_t poll_once(int failure_number)
{
    const board_config_t *config = board_config_get();
    char url[BOARD_CONFIG_URL_LEN + 24];
    char auth[BOARD_CONFIG_TOKEN_LEN + 16];
    http_capture_t capture = {
        .buf = s_http_body,
        .len = 0,
        .cap = sizeof(s_http_body),
        .overflow = false,
    };
    esp_http_client_handle_t client;
    esp_err_t ret;
    int status;

    s_http_body[0] = '\0';

    if (!wifi_comm_is_connected()) {
        if (wifi_store_get_count() == 0) {
            return GATEWAY_POLL_NO_WIFI;
        } else {
            mark_gateway_offline();
            show_connection_issue("还没联网", "小屏在等 WiFi，连接后会自动恢复");
        }
        return GATEWAY_POLL_NO_WIFI;
    }

    if (!board_config_has_gateway()) {
        char board_url[80];
        char pairing_uri[260];
        build_board_url(board_url, sizeof(board_url));
        build_pairing_uri(pairing_uri, sizeof(pairing_uri));
        board_ui_show_pairing(pairing_uri, board_url);
        return GATEWAY_POLL_NO_CONFIG;
    }

    snprintf(url, sizeof(url), "%s/widget/summary", config->gateway_url);
    snprintf(auth, sizeof(auth), "Bearer %s", config->gateway_token);
    client = create_http_client(url, &capture);
    if (!client) {
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "网络请求暂时无法启动");
        return GATEWAY_POLL_TRANSIENT;
    }

    esp_http_client_set_header(client, "Authorization", auth);
    esp_http_client_set_header(client, "Accept", "application/json");
    esp_http_client_set_header(client, "Connection", "close");
    ret = esp_http_client_perform(client);
    status = esp_http_client_get_status_code(client);

    if (ret != ESP_OK) {
        ESP_LOGW(TAG, "Gateway 请求失败: ret=%s status=%d", esp_err_to_name(ret), status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "网络暂时不可用，正在自动重试");
        return GATEWAY_POLL_TRANSIENT;
    }

    if (status == 401 || status == 403) {
        ESP_LOGW(TAG, "Gateway 认证失败: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("需要重新绑定", "请在 CFG 中切换 Gateway");
        return GATEWAY_POLL_AUTH;
    }

    if (status == 404) {
        ESP_LOGW(TAG, "Gateway 摘要接口不存在: HTTP 404 url=%s", url);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 地址不匹配", "请检查地址或升级 Gateway");
        return GATEWAY_POLL_NOT_FOUND;
    }

    if (status >= 500) {
        ESP_LOGW(TAG, "Gateway 服务暂时不可用: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue(reconnect_title(failure_number), "Gateway 暂时忙碌，正在自动重试");
        return GATEWAY_POLL_TRANSIENT;
    }

    if (status != 200) {
        ESP_LOGW(TAG, "Gateway 返回未支持状态: HTTP %d", status);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 配置异常", "请在 CFG 中重新绑定 Gateway");
        return GATEWAY_POLL_PROTOCOL;
    }

    if (capture.overflow) {
        ESP_LOGW(TAG, "Gateway 摘要超过缓冲上限: cap=%d", capture.cap);
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 数据过大", "请升级 Gateway 后重试");
        return GATEWAY_POLL_PROTOCOL;
    }

    if (!apply_summary(s_http_body)) {
        esp_http_client_cleanup(client);
        mark_gateway_offline();
        show_connection_issue("Gateway 数据异常", "收到的数据无法识别，正在重试");
        return GATEWAY_POLL_PROTOCOL;
    }

    esp_http_client_cleanup(client);
    return GATEWAY_POLL_OK;
}

static uint32_t retry_delay_ms(int failure_count)
{
    size_t count = sizeof(RETRY_DELAYS_MS) / sizeof(RETRY_DELAYS_MS[0]);
    size_t index = failure_count > 0 ? (size_t)(failure_count - 1) : 0;

    if (index >= count) {
        index = count - 1;
    }
    return RETRY_DELAYS_MS[index];
}

static void poll_task(void *arg)
{
    int failure_count = 0;
    uint32_t delay_ms;
    (void)arg;

    while (true) {
        gateway_poll_result_t result = poll_once(failure_count + 1);

        switch (result) {
        case GATEWAY_POLL_OK:
            failure_count = 0;
            delay_ms = POLL_INTERVAL_MS;
            break;
        case GATEWAY_POLL_TRANSIENT:
        case GATEWAY_POLL_PROTOCOL:
            failure_count++;
            delay_ms = retry_delay_ms(failure_count);
            break;
        case GATEWAY_POLL_NO_WIFI:
            delay_ms = WIFI_WAIT_INTERVAL_MS;
            break;
        case GATEWAY_POLL_NO_CONFIG:
        case GATEWAY_POLL_AUTH:
        case GATEWAY_POLL_NOT_FOUND:
        default:
            failure_count = 0;
            delay_ms = POLL_INTERVAL_MS;
            break;
        }

        /* 配网或绑定成功会发送任务通知，立即打断等待并刷新。 */
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(delay_ms));
    }
}

void board_gateway_client_start(void)
{
    if (s_started) {
        return;
    }
    s_started = true;
    if (xTaskCreatePinnedToCore(poll_task, "board_gateway", 12288,
                                NULL, 3, &s_poll_task, 1) != pdPASS) {
        s_started = false;
        s_poll_task = NULL;
        ESP_LOGE(TAG, "创建 Gateway 轮询任务失败");
    }
}

void board_gateway_client_request_refresh(void)
{
    if (s_poll_task) {
        xTaskNotifyGive(s_poll_task);
    }
}
