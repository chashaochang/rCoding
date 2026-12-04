#include "board_ui.h"
#include "audio.h"
#include "board_power.h"
#include "board_provisioning.h"
#include "board_settings.h"
#include "font_loader.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include "lvgl.h"
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static const char *TAG = "board_ui";

#define TOKEN_HOUR_WARM 10000000
#define TOKEN_HOUR_HOT  20000000
#define CONFIG_ROW_H 34
#define PET_ANIM_PERIOD_MS 700
#define MEMORY_LOG_PERIOD_MS 60000

typedef enum {
    CONFIG_ACTION_SLEEP = 1,
    CONFIG_ACTION_BRIGHTNESS = 2,
    CONFIG_ACTION_WIFI_SWITCH = 3,
    CONFIG_ACTION_GATEWAY_SWITCH = 4,
} config_action_t;

typedef enum {
    BOARD_PAGE_HOME = 0,
    BOARD_PAGE_TASKS,
    BOARD_PAGE_TOKENS,
    BOARD_PAGE_CONFIG,
    BOARD_PAGE_COUNT,
} board_page_t;

static lv_obj_t *s_root;
static lv_obj_t *s_dashboard;
static lv_obj_t *s_pair_layer;
static lv_obj_t *s_pair_face;
static lv_obj_t *s_pair_title;
static lv_obj_t *s_pair_subtitle;
static lv_obj_t *s_qr;
static lv_obj_t *s_pair_text;
static lv_obj_t *s_pair_cancel;

static lv_obj_t *s_confirm_layer;
static lv_obj_t *s_confirm_title;
static lv_obj_t *s_confirm_body;
static config_action_t s_confirm_action;

static lv_obj_t *s_pet_area;
static lv_obj_t *s_pet_halo;
static lv_obj_t *s_pet_body;
static lv_obj_t *s_pet_left_eye;
static lv_obj_t *s_pet_right_eye;
static lv_obj_t *s_pet_mouth;
static lv_obj_t *s_pet_badge;

static lv_obj_t *s_page_title;
static lv_obj_t *s_page_hint;
static lv_obj_t *s_headline;
static lv_obj_t *s_headline_shadow;
static lv_obj_t *s_subtitle;
static lv_obj_t *s_activity;
static lv_obj_t *s_energy;
static lv_obj_t *s_energy_text;
static lv_obj_t *s_content;
static lv_obj_t *s_nav_items[BOARD_PAGE_COUNT];
static lv_obj_t *s_nav_labels[BOARD_PAGE_COUNT];

static board_page_t s_page = BOARD_PAGE_HOME;
static board_ui_snapshot_t s_snapshot;
static bool s_has_snapshot = false;
static bool s_pair_pinned = false;
static bool s_pet_eyes_closed = false;
static uint32_t s_anim_tick = 0;
static char s_last_render_signature[1536];

static void render_page_locked(void);

static bool ui_lock(void)
{
    return bsp_display_lock(1000);
}

static void ui_unlock(void)
{
    bsp_display_unlock();
}

static const lv_font_t *text_font(void)
{
    return font_cn_text ? font_cn_text : LV_FONT_DEFAULT;
}

static const lv_font_t *title_font(void)
{
    return font_cn_title ? font_cn_title : LV_FONT_DEFAULT;
}

static const lv_font_t *metric_font(void)
{
    return &lv_font_montserrat_28;
}

static const lv_font_t *nav_font(void)
{
    return &lv_font_montserrat_16;
}

static lv_color_t state_color(board_ui_state_t state)
{
    switch (state) {
    case BOARD_UI_STATE_RUNNING:
        return lv_color_hex(0x3B82F6);
    case BOARD_UI_STATE_WAITING:
        return lv_color_hex(0xF59E0B);
    case BOARD_UI_STATE_DONE:
        return lv_color_hex(0x22C55E);
    case BOARD_UI_STATE_ERROR:
        return lv_color_hex(0xEF4444);
    case BOARD_UI_STATE_PAIRING:
        return lv_color_hex(0x8B5CF6);
    case BOARD_UI_STATE_IDLE:
    case BOARD_UI_STATE_BOOT:
    default:
        return lv_color_hex(0x14B8A6);
    }
}

static lv_color_t state_soft_color(board_ui_state_t state)
{
    switch (state) {
    case BOARD_UI_STATE_RUNNING:
        return lv_color_hex(0xDCEBFF);
    case BOARD_UI_STATE_WAITING:
        return lv_color_hex(0xFFF3D6);
    case BOARD_UI_STATE_DONE:
        return lv_color_hex(0xDCFCE7);
    case BOARD_UI_STATE_ERROR:
        return lv_color_hex(0xFEE2E2);
    case BOARD_UI_STATE_PAIRING:
        return lv_color_hex(0xEDE9FE);
    case BOARD_UI_STATE_IDLE:
    case BOARD_UI_STATE_BOOT:
    default:
        return lv_color_hex(0xCCFBF1);
    }
}

static const char *state_mouth(board_ui_state_t state)
{
    switch (state) {
    case BOARD_UI_STATE_RUNNING:
        return "w";
    case BOARD_UI_STATE_WAITING:
        return "o";
    case BOARD_UI_STATE_DONE:
        return "v";
    case BOARD_UI_STATE_ERROR:
        return "x";
    case BOARD_UI_STATE_PAIRING:
        return "?";
    case BOARD_UI_STATE_IDLE:
    case BOARD_UI_STATE_BOOT:
    default:
        return "-";
    }
}

static const char *state_label(board_ui_state_t state)
{
    switch (state) {
    case BOARD_UI_STATE_RUNNING:
        return "RUNNING";
    case BOARD_UI_STATE_WAITING:
        return "WAITING";
    case BOARD_UI_STATE_DONE:
        return "DONE";
    case BOARD_UI_STATE_ERROR:
        return "ERROR";
    case BOARD_UI_STATE_PAIRING:
        return "PAIRING";
    case BOARD_UI_STATE_BOOT:
        return "BOOT";
    case BOARD_UI_STATE_IDLE:
    default:
        return "IDLE";
    }
}

static const char *page_name(board_page_t page)
{
    switch (page) {
    case BOARD_PAGE_TASKS:
        return "TASK";
    case BOARD_PAGE_TOKENS:
        return "TOKEN";
    case BOARD_PAGE_CONFIG:
        return "CFG";
    case BOARD_PAGE_HOME:
    default:
        return "HOME";
    }
}

static const char *page_hint(board_page_t page)
{
    switch (page) {
    case BOARD_PAGE_TASKS:
        return "run / wait / done";
    case BOARD_PAGE_TOKENS:
        return "today token load";
    case BOARD_PAGE_CONFIG:
        return "tap WiFi / Gateway";
    case BOARD_PAGE_HOME:
    default:
        return "session / token / status";
    }
}

static void format_int(char *buf, size_t len, int value)
{
    if (value >= 1000000) {
        snprintf(buf, len, "%d.%dM", value / 1000000, (value % 1000000) / 100000);
    } else if (value >= 10000) {
        snprintf(buf, len, "%dk", value / 1000);
    } else if (value >= 1000) {
        snprintf(buf, len, "%d.%dk", value / 1000, (value % 1000) / 100);
    } else {
        snprintf(buf, len, "%d", value);
    }
}

static void format_compact_token(char *buf, size_t len, int value)
{
    if (value >= 1000000000) {
        snprintf(buf, len, "%dB", value / 1000000000);
    } else if (value >= 1000000) {
        snprintf(buf, len, "%dM", value / 1000000);
    } else if (value >= 1000) {
        snprintf(buf, len, "%dk", value / 1000);
    } else {
        snprintf(buf, len, "%d", value);
    }
}

static int clamp_percent(int value)
{
    if (value < 0) return 0;
    if (value > 100) return 100;
    return value;
}

static lv_color_t token_heat_color(int tokens)
{
    if (tokens >= TOKEN_HOUR_HOT) {
        return lv_color_hex(0xEF4444);
    }
    if (tokens >= TOKEN_HOUR_WARM) {
        return lv_color_hex(0xF59E0B);
    }
    if (tokens > 0) {
        return lv_color_hex(0x14B8A6);
    }
    return lv_color_hex(0xCBD5E1);
}

static void copy_ascii_compact(char *dst, size_t dst_len, const char *src, const char *fallback)
{
    size_t out = 0;
    bool last_space = false;

    if (!dst || dst_len == 0) {
        return;
    }

    dst[0] = '\0';
    if (!src || !src[0]) {
        snprintf(dst, dst_len, "%s", fallback ? fallback : "");
        return;
    }

    for (size_t i = 0; src[i] && out + 1 < dst_len; i++) {
        unsigned char ch = (unsigned char)src[i];
        if (ch >= 0x20 && ch <= 0x7E) {
            char mapped = (char)ch;
            if (mapped == '\\' || mapped == '/') {
                mapped = ' ';
            }
            if (mapped == ' ') {
                if (last_space) {
                    continue;
                }
                last_space = true;
            } else {
                last_space = false;
            }
            dst[out++] = mapped;
        }
    }

    while (out > 0 && dst[out - 1] == ' ') {
        out--;
    }
    dst[out] = '\0';
    if (out == 0 && fallback) {
        snprintf(dst, dst_len, "%s", fallback);
    }
}

static void build_status_line(char *buf, size_t len, const board_ui_snapshot_t *snapshot)
{
    int waiting = snapshot->waiting_approval + snapshot->pending_input;

    if (waiting > 0) {
        snprintf(buf, len, "WAIT %d  RUN %d  DONE %d", waiting, snapshot->running, snapshot->completed);
    } else if (snapshot->running > 0) {
        char tokens[16];
        format_int(tokens, sizeof(tokens), snapshot->last_hour_tokens);
        snprintf(buf, len, "RUN %d  LAST HR %s", snapshot->running, tokens);
    } else if (snapshot->failed > 0) {
        snprintf(buf, len, "CHECK %d FAILED  DONE %d", snapshot->failed, snapshot->completed);
    } else {
        snprintf(buf, len, "READY  DONE %d  RESUME %d", snapshot->completed, snapshot->resumable);
    }
}

static void build_activity_line(char *buf, size_t len, const board_ui_snapshot_t *snapshot)
{
    int waiting = snapshot->waiting_approval + snapshot->pending_input;

    if (!buf || len == 0) {
        return;
    }

    if (snapshot->activity[0]) {
        snprintf(buf, len, "%s", snapshot->activity);
    } else if (waiting > 0) {
        snprintf(buf, len, "Needs your check: %d waiting", waiting);
    } else if (snapshot->running > 0) {
        snprintf(buf, len, "Working now: %d running task", snapshot->running);
    } else if (snapshot->sessions > 0) {
        snprintf(buf, len, "Recent: %d tasks, %d resumable", snapshot->sessions, snapshot->resumable);
    } else {
        snprintf(buf, len, "Recent task will appear here");
    }
}

static void build_home_header_texts(const board_ui_snapshot_t *snapshot,
                                    const char *status_line,
                                    char *headline,
                                    size_t headline_len,
                                    char *subtitle,
                                    size_t subtitle_len,
                                    char *activity,
                                    size_t activity_len)
{
    int waiting = snapshot->waiting_approval + snapshot->pending_input;
    const char *detail = snapshot->subtitle[0] ? snapshot->subtitle : status_line;

    if (snapshot->activity[0]) {
        snprintf(headline, headline_len, "%s", snapshot->activity);
    } else if (snapshot->subtitle[0]) {
        snprintf(headline, headline_len, "%s", snapshot->subtitle);
    } else if (snapshot->sessions > 0) {
        snprintf(headline, headline_len, "Recent sessions: %d, resumable: %d", snapshot->sessions, snapshot->resumable);
    } else {
        snprintf(headline, headline_len, "Recent result will appear here");
    }

    if (snapshot->workspace[0] && snapshot->title[0]) {
        if (detail[0] && strcmp(detail, snapshot->title) != 0) {
            snprintf(subtitle, subtitle_len, "%s | %s\n%s",
                     snapshot->workspace, snapshot->title, detail);
        } else {
            snprintf(subtitle, subtitle_len, "%s | %s", snapshot->workspace, snapshot->title);
        }
    } else if (snapshot->workspace[0]) {
        if (detail[0] && strcmp(detail, snapshot->workspace) != 0) {
            snprintf(subtitle, subtitle_len, "%s\n%s", snapshot->workspace, detail);
        } else {
            snprintf(subtitle, subtitle_len, "%s", snapshot->workspace);
        }
    } else if (snapshot->title[0]) {
        if (detail[0] && strcmp(detail, snapshot->title) != 0) {
            snprintf(subtitle, subtitle_len, "%s\n%s", snapshot->title, detail);
        } else {
            snprintf(subtitle, subtitle_len, "%s", snapshot->title);
        }
    } else {
        snprintf(subtitle, subtitle_len, "%s", state_label(snapshot->state));
    }

    if (waiting > 0) {
        snprintf(activity, activity_len, "SESS %d  WAIT %d  RUN %d  RESUME %d",
                 snapshot->sessions, waiting, snapshot->running, snapshot->resumable);
    } else if (snapshot->running > 0) {
        snprintf(activity, activity_len, "SESS %d  WAIT 0  RUN %d  RESUME %d",
                 snapshot->sessions, snapshot->running, snapshot->resumable);
    } else {
        snprintf(activity, activity_len, "SESS %d  DONE %d  RESUME %d",
                 snapshot->sessions, snapshot->completed, snapshot->resumable);
    }
}

static void style_panel(lv_obj_t *obj, lv_color_t bg, lv_color_t border)
{
    lv_obj_set_style_bg_color(obj, bg, 0);
    lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(obj, 18, 0);
    lv_obj_set_style_border_width(obj, 2, 0);
    lv_obj_set_style_border_color(obj, border, 0);
    lv_obj_set_style_pad_all(obj, 12, 0);
}

static lv_obj_t *make_label(lv_obj_t *parent,
                            const char *text,
                            const lv_font_t *font,
                            lv_color_t color,
                            int x,
                            int y,
                            int w,
                            lv_text_align_t align)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_label_set_text(label, text ? text : "");
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, color, 0);
    lv_obj_set_style_text_align(label, align, 0);
    lv_label_set_long_mode(label, LV_LABEL_LONG_WRAP);
    lv_obj_set_pos(label, x, y);
    lv_obj_set_width(label, w);
    return label;
}

static void set_one_line_label(lv_obj_t *label, int h)
{
    lv_label_set_long_mode(label, LV_LABEL_LONG_DOT);
    lv_obj_set_height(label, h);
}

static void set_energy_visible_locked(bool visible)
{
    if (!s_energy || !s_energy_text) {
        return;
    }

    if (visible) {
        lv_obj_clear_flag(s_energy, LV_OBJ_FLAG_HIDDEN);
        lv_obj_clear_flag(s_energy_text, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_add_flag(s_energy, LV_OBJ_FLAG_HIDDEN);
        lv_obj_add_flag(s_energy_text, LV_OBJ_FLAG_HIDDEN);
    }
}

static void layout_header_locked(bool home)
{
    if (home) {
        lv_obj_add_flag(s_page_hint, LV_OBJ_FLAG_HIDDEN);
        lv_obj_add_flag(s_headline_shadow, LV_OBJ_FLAG_HIDDEN);
        lv_label_set_long_mode(s_headline, LV_LABEL_LONG_WRAP);
        lv_label_set_long_mode(s_subtitle, LV_LABEL_LONG_WRAP);
        lv_label_set_long_mode(s_activity, LV_LABEL_LONG_DOT);
        lv_obj_set_style_text_font(s_headline, title_font(), 0);
        lv_obj_set_style_text_font(s_subtitle, text_font(), 0);
        lv_obj_set_style_text_font(s_activity, text_font(), 0);
        /* 实时活动占据上方更大区域；工作区/状态说明下移到统计行上方。 */
        lv_obj_set_pos(s_headline, 270, 58);
        lv_obj_set_width(s_headline, 430);
        lv_obj_set_height(s_headline, 176);
        lv_obj_set_pos(s_subtitle, 272, 242);
        lv_obj_set_width(s_subtitle, 426);
        lv_obj_set_height(s_subtitle, 58);
        /* 会话统计单独贴近头部区域底部，避免和实时活动挤成一团。 */
        lv_obj_set_pos(s_activity, 272, 310);
        lv_obj_set_width(s_activity, 426);
        lv_obj_set_height(s_activity, 36);
        set_energy_visible_locked(false);
    } else {
        lv_obj_clear_flag(s_page_hint, LV_OBJ_FLAG_HIDDEN);
        lv_obj_add_flag(s_headline_shadow, LV_OBJ_FLAG_HIDDEN);
        lv_label_set_long_mode(s_headline, LV_LABEL_LONG_DOT);
        lv_label_set_long_mode(s_subtitle, LV_LABEL_LONG_DOT);
        lv_label_set_long_mode(s_activity, LV_LABEL_LONG_DOT);
        lv_obj_set_style_text_font(s_headline, title_font(), 0);
        lv_obj_set_style_text_font(s_subtitle, text_font(), 0);
        lv_obj_set_style_text_font(s_activity, text_font(), 0);
        lv_obj_set_pos(s_headline, 304, 94);
        lv_obj_set_width(s_headline, 380);
        lv_obj_set_height(s_headline, 42);
        lv_obj_set_pos(s_subtitle, 306, 150);
        lv_obj_set_width(s_subtitle, 374);
        lv_obj_set_height(s_subtitle, 32);
        lv_obj_set_pos(s_activity, 306, 210);
        lv_obj_set_width(s_activity, 374);
        lv_obj_set_height(s_activity, 32);
        set_energy_visible_locked(true);
    }
}

static void make_stat_card(lv_obj_t *parent,
                           int x,
                           int y,
                           int w,
                           int h,
                           const char *label,
                           const char *value,
                           lv_color_t color)
{
    lv_obj_t *card = lv_obj_create(parent);
    lv_obj_remove_style_all(card);
    lv_obj_set_pos(card, x, y);
    lv_obj_set_size(card, w, h);
    style_panel(card, lv_color_hex(0xFFFFFF), lv_color_hex(0xDDE7F3));

    lv_obj_t *dot = lv_obj_create(card);
    lv_obj_remove_style_all(dot);
    lv_obj_set_size(dot, 14, 14);
    lv_obj_set_pos(dot, 4, 7);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(dot, color, 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);

    make_label(card, label, text_font(), lv_color_hex(0x637083), 26, 0, w - 42, LV_TEXT_ALIGN_LEFT);
    make_label(card, value, metric_font(), lv_color_hex(0x172033), 8, 42, w - 24, LV_TEXT_ALIGN_CENTER);
}

static void make_compact_home_card(lv_obj_t *parent,
                                   int x,
                                   int y,
                                   int w,
                                   int h,
                                   const char *label,
                                   const char *value,
                                   const char *detail,
                                   lv_color_t color)
{
    lv_obj_t *card = lv_obj_create(parent);
    lv_obj_t *label_text;
    lv_obj_t *value_label;
    lv_obj_t *detail_label;
    lv_obj_remove_style_all(card);
    lv_obj_set_pos(card, x, y);
    lv_obj_set_size(card, w, h);
    style_panel(card, lv_color_hex(0xFFFFFF), lv_color_hex(0xDDE7F3));
    lv_obj_set_style_pad_all(card, 0, 0);

    lv_obj_t *dot = lv_obj_create(card);
    lv_obj_remove_style_all(dot);
    lv_obj_set_size(dot, 10, 10);
    lv_obj_set_pos(dot, 4, 6);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(dot, color, 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);

    label_text = make_label(card, label, nav_font(), lv_color_hex(0x637083), 22, 3, w - 32, LV_TEXT_ALIGN_LEFT);
    value_label = make_label(card, value, title_font(), lv_color_hex(0x172033), 8, 24, w - 20, LV_TEXT_ALIGN_CENTER);
    detail_label = make_label(card, detail, nav_font(), lv_color_hex(0x526174), 8, h - 28, w - 20, LV_TEXT_ALIGN_CENTER);
    set_one_line_label(label_text, 18);
    set_one_line_label(value_label, 30);
    set_one_line_label(detail_label, 20);
}

static void make_info_line(lv_obj_t *parent,
                           int y,
                           const char *label,
                           const char *value,
                           lv_color_t color)
{
    lv_obj_t *row = lv_obj_create(parent);
    lv_obj_remove_style_all(row);
    lv_obj_set_pos(row, 0, y);
    lv_obj_set_size(row, 650, 44);
    lv_obj_set_style_bg_color(row, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(row, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(row, 12, 0);
    lv_obj_set_style_pad_all(row, 8, 0);

    make_label(row, label, text_font(), color, 8, 4, 150, LV_TEXT_ALIGN_LEFT);
    make_label(row, value, text_font(), lv_color_hex(0x172033), 168, 4, 470, LV_TEXT_ALIGN_RIGHT);
}

static lv_obj_t *make_config_line(lv_obj_t *parent,
                                  int y,
                                  const char *label,
                                  const char *value,
                                  lv_color_t color)
{
    lv_obj_t *row = lv_obj_create(parent);
    lv_obj_t *label_text;
    lv_obj_t *value_text;
    lv_obj_remove_style_all(row);
    lv_obj_set_pos(row, 0, y);
    lv_obj_set_size(row, 650, CONFIG_ROW_H);
    lv_obj_set_style_bg_color(row, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(row, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(row, 10, 0);
    lv_obj_set_style_pad_all(row, 6, 0);

    label_text = make_label(row, label, nav_font(), color, 8, 3, 150, LV_TEXT_ALIGN_LEFT);
    value_text = make_label(row, value, nav_font(), lv_color_hex(0x172033), 168, 3, 470, LV_TEXT_ALIGN_RIGHT);
    set_one_line_label(label_text, 22);
    set_one_line_label(value_text, 22);
    return row;
}

static void show_config_confirmation_locked(config_action_t action)
{
    s_confirm_action = action;
    if (action == CONFIG_ACTION_WIFI_SWITCH) {
        lv_label_set_text(s_confirm_title, "更换 WiFi？");
        lv_label_set_text(s_confirm_body,
                          "看板会临时开启配网热点。\n新 WiFi 连接成功后才会删除旧 WiFi。");
    } else {
        lv_label_set_text(s_confirm_title, "切换 Gateway？");
        lv_label_set_text(s_confirm_body,
                          "需要使用 rCoding App 重新扫码绑定。\n完成绑定前会保留当前 Gateway 配置。");
    }
    lv_obj_clear_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    lv_obj_move_foreground(s_confirm_layer);
}

static void config_switch_event_cb(lv_event_t *event)
{
    config_action_t action;

    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }

    action = (config_action_t)(intptr_t)lv_event_get_user_data(event);
    if (action == CONFIG_ACTION_WIFI_SWITCH || action == CONFIG_ACTION_GATEWAY_SWITCH) {
        show_config_confirmation_locked(action);
    }
}

static void make_config_action_line(lv_obj_t *parent,
                                    int y,
                                    const char *label,
                                    const char *value,
                                    lv_color_t color,
                                    config_action_t action)
{
    char action_value[160];
    lv_obj_t *row;

    snprintf(action_value, sizeof(action_value), "%s  >", value ? value : "");
    row = make_config_line(parent, y, label, action_value, color);
    lv_obj_add_flag(row, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(row, config_switch_event_cb, LV_EVENT_CLICKED, (void *)(intptr_t)action);
}

static intptr_t encode_config_action(config_action_t action, uint16_t value)
{
    return (((intptr_t)action) << 16) | (intptr_t)value;
}

static void config_option_event_cb(lv_event_t *event)
{
    intptr_t encoded;
    config_action_t action;
    uint16_t value;

    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }

    encoded = (intptr_t)lv_event_get_user_data(event);
    action = (config_action_t)(encoded >> 16);
    value = (uint16_t)(encoded & 0xFFFF);

    if (action == CONFIG_ACTION_SLEEP) {
        board_settings_set_screen_off(value);
    } else if (action == CONFIG_ACTION_BRIGHTNESS) {
        board_settings_set_brightness((uint8_t)value);
    } else {
        return;
    }

    audio_play(AUDIO_CONFIRM);
    s_last_render_signature[0] = '\0';
    render_page_locked();
}

static void confirm_cancel_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }

    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    audio_play(AUDIO_CANCEL);
}

static void confirm_continue_event_cb(lv_event_t *event)
{
    esp_err_t ret = ESP_ERR_INVALID_STATE;

    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }

    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    if (s_confirm_action == CONFIG_ACTION_WIFI_SWITCH) {
        ret = board_provisioning_request_wifi_switch();
    } else if (s_confirm_action == CONFIG_ACTION_GATEWAY_SWITCH) {
        ret = board_provisioning_request_gateway_switch();
    }

    if (ret == ESP_OK) {
        audio_play(AUDIO_CONFIRM);
    } else {
        audio_play(AUDIO_CANCEL);
        ESP_LOGW(TAG, "配置操作暂不可用: %s", esp_err_to_name(ret));
    }
}

static void make_segment_option(lv_obj_t *parent,
                                int x,
                                int y,
                                int w,
                                const char *label,
                                bool active,
                                lv_color_t color,
                                intptr_t action)
{
    lv_obj_t *btn = lv_obj_create(parent);
    lv_obj_remove_style_all(btn);
    lv_obj_set_pos(btn, x, y);
    lv_obj_set_size(btn, w, 34);
    lv_obj_set_style_radius(btn, 10, 0);
    lv_obj_set_style_bg_color(btn, active ? color : lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(btn, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(btn, 1, 0);
    lv_obj_set_style_border_color(btn, active ? color : lv_color_hex(0xDDE7F3), 0);
    lv_obj_add_flag(btn, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(btn, config_option_event_cb, LV_EVENT_CLICKED, (void *)action);

    make_label(btn, label, nav_font(),
               active ? lv_color_hex(0xFFFFFF) : lv_color_hex(0x172033),
               0, 8, w, LV_TEXT_ALIGN_CENTER);
}

static void make_setting_segments(lv_obj_t *parent,
                                  int y,
                                  const char *title,
                                  const char *const *labels,
                                  const uint16_t *values,
                                  int count,
                                  uint16_t current,
                                  config_action_t action,
                                  lv_color_t color)
{
    int label_w = 110;
    int gap = 8;
    int option_w = (650 - label_w - gap * (count - 1)) / count;

    make_label(parent, title, nav_font(), color, 8, y + 8, label_w - 8, LV_TEXT_ALIGN_LEFT);
    for (int i = 0; i < count; i++) {
        int x = label_w + i * (option_w + gap);
        make_segment_option(parent, x, y, option_w, labels[i], values[i] == current, color,
                            encode_config_action(action, values[i]));
    }
}

static void make_token_hour_cell(lv_obj_t *parent, int x, int y, int index, int tokens)
{
    char label[8];
    char value[16];
    lv_color_t color = token_heat_color(tokens);
    lv_obj_t *cell = lv_obj_create(parent);

    lv_obj_remove_style_all(cell);
    lv_obj_set_pos(cell, x, y);
    lv_obj_set_size(cell, 52, 64);
    lv_obj_set_style_radius(cell, 10, 0);
    lv_obj_set_style_bg_color(cell, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(cell, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(cell, 1, 0);
    lv_obj_set_style_border_color(cell, lv_color_hex(0xDDE7F3), 0);

    lv_obj_t *bar = lv_obj_create(cell);
    lv_obj_remove_style_all(bar);
    lv_obj_set_pos(bar, 5, 5);
    lv_obj_set_size(bar, 42, 12);
    lv_obj_set_style_radius(bar, 5, 0);
    lv_obj_set_style_bg_color(bar, color, 0);
    lv_obj_set_style_bg_opa(bar, LV_OPA_COVER, 0);

    snprintf(label, sizeof(label), index == BOARD_UI_TOKEN_HOURS - 1 ? "NOW" : "-%dh", BOARD_UI_TOKEN_HOURS - 1 - index);
    format_compact_token(value, sizeof(value), tokens);
    make_label(cell, label, nav_font(), lv_color_hex(0x64748B), 1, 21, 50, LV_TEXT_ALIGN_CENTER);
    make_label(cell, value, nav_font(), lv_color_hex(0x172033), 1, 41, 50, LV_TEXT_ALIGN_CENTER);
}

static void show_dashboard_locked(void)
{
    lv_obj_clear_flag(s_dashboard, LV_OBJ_FLAG_HIDDEN);
    if (!s_pair_pinned) {
        lv_obj_add_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);
    }
}

static void hide_pairing_locked(void)
{
    s_pair_pinned = false;
    lv_obj_add_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);
}

static void update_pet_locked(board_ui_state_t state)
{
    lv_color_t color = state_color(state);
    lv_obj_set_style_bg_color(s_pet_halo, state_soft_color(state), 0);
    lv_obj_set_style_bg_color(s_pet_body, color, 0);
    lv_obj_set_style_bg_color(s_pet_badge, color, 0);
    lv_label_set_text(s_pet_mouth, state_mouth(state));
}

static void update_nav_locked(void)
{
    for (int i = 0; i < BOARD_PAGE_COUNT; i++) {
        bool active = i == (int)s_page;
        lv_color_t color = active ? state_color(s_snapshot.state) : lv_color_hex(0x64748B);
        lv_obj_set_style_bg_opa(s_nav_items[i], active ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
        lv_obj_set_style_bg_color(s_nav_items[i], active ? state_soft_color(s_snapshot.state) : lv_color_hex(0xFFFFFF), 0);
        lv_obj_set_style_border_width(s_nav_items[i], active ? 1 : 0, 0);
        lv_obj_set_style_border_color(s_nav_items[i], active ? state_color(s_snapshot.state) : lv_color_hex(0xFFFFFF), 0);
        lv_obj_set_style_text_color(s_nav_labels[i], color, 0);
    }
}

static void build_render_signature(char *buf, size_t len, const board_ui_snapshot_t *snapshot)
{
    const board_settings_t *settings = board_settings_get();
    int written = snprintf(buf, len,
             "%d|%d|%s|%s|%s|%s|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%s|%s|%s|%s|%s|%u|%u",
             (int)s_page,
             (int)snapshot->state,
             snapshot->workspace,
             snapshot->title,
             snapshot->subtitle,
             snapshot->activity,
             snapshot->sessions,
             snapshot->running,
             snapshot->waiting_approval,
             snapshot->pending_input,
             snapshot->completed,
             snapshot->failed,
             snapshot->cancelled,
             snapshot->resumable,
             snapshot->today_tokens,
             snapshot->seven_day_tokens,
             snapshot->last_hour_tokens,
             snapshot->peak_hourly_tokens,
             snapshot->current_session_tokens,
             snapshot->last_turn_tokens,
             snapshot->gateway_name,
             snapshot->gateway_version,
             snapshot->gateway_url,
             snapshot->wifi_ssid,
             snapshot->ip,
             settings->brightness,
             settings->screen_off_sec);
    for (int i = 0; i < BOARD_UI_TOKEN_HOURS && written > 0 && (size_t)written < len; i++) {
        written += snprintf(buf + written, len - written, "|%d", snapshot->hourly_tokens[i]);
    }
}

static void render_home_locked(const board_ui_snapshot_t *snapshot)
{
    char value[24];
    char detail[96];
    char last_turn[24];
    int waiting = snapshot->waiting_approval + snapshot->pending_input;

    lv_obj_clean(s_content);

    format_int(value, sizeof(value), snapshot->today_tokens);
    snprintf(detail, sizeof(detail), "TOTAL");
    make_compact_home_card(s_content, 0, 0, 210, 104, "TODAY", value, detail, token_heat_color(snapshot->last_hour_tokens));

    format_int(value, sizeof(value), snapshot->last_hour_tokens);
    snprintf(detail, sizeof(detail), "1H TOKEN");
    make_compact_home_card(s_content, 226, 0, 210, 104, "HOUR", value, detail, token_heat_color(snapshot->last_hour_tokens));

    format_int(value, sizeof(value), snapshot->current_session_tokens);
    format_int(last_turn, sizeof(last_turn), snapshot->last_turn_tokens);
    snprintf(detail, sizeof(detail), "LAST %s", last_turn);
    make_compact_home_card(s_content, 452, 0, 212, 104, "SESSION", value, detail, lv_color_hex(0x3B82F6));

    if (waiting > 0) {
        snprintf(value, sizeof(value), "%d", waiting);
        snprintf(detail, sizeof(detail), "WAITING");
    } else if (snapshot->running > 0) {
        snprintf(value, sizeof(value), "%d", snapshot->running);
        snprintf(detail, sizeof(detail), "RUNNING");
    } else {
        snprintf(value, sizeof(value), "%d", snapshot->completed);
        snprintf(detail, sizeof(detail), "DONE");
    }
    make_compact_home_card(s_content, 0, 120, 154, 104, "TASK", value, detail, state_color(snapshot->state));

    snprintf(value, sizeof(value), "%s", snapshot->state == BOARD_UI_STATE_ERROR ? "CHECK" : "ONLINE");
    snprintf(detail, sizeof(detail), "%s", snapshot->ip[0] ? snapshot->ip : "WAITING");
    make_compact_home_card(s_content, 170, 120, 324, 104, "GATEWAY", value, detail, lv_color_hex(0x8B5CF6));

    snprintf(value, sizeof(value), "%d", snapshot->resumable);
    snprintf(detail, sizeof(detail), "RESUME");
    make_compact_home_card(s_content, 510, 120, 154, 104, "RECENT", value, detail, lv_color_hex(0x14B8A6));
}

static void render_tasks_locked(const board_ui_snapshot_t *snapshot)
{
    char value[24];
    int waiting = snapshot->waiting_approval + snapshot->pending_input;

    lv_obj_clean(s_content);
    snprintf(value, sizeof(value), "%d", snapshot->sessions);
    make_stat_card(s_content, 0, 0, 154, 100, "SESSION", value, lv_color_hex(0x64748B));
    snprintf(value, sizeof(value), "%d", snapshot->running);
    make_stat_card(s_content, 170, 0, 154, 100, "RUNNING", value, lv_color_hex(0x3B82F6));
    snprintf(value, sizeof(value), "%d", waiting);
    make_stat_card(s_content, 340, 0, 154, 100, "WAIT", value, lv_color_hex(0xF59E0B));
    snprintf(value, sizeof(value), "%d", snapshot->resumable);
    make_stat_card(s_content, 510, 0, 154, 100, "RESUME", value, lv_color_hex(0x8B5CF6));

    snprintf(value, sizeof(value), "%d", snapshot->completed);
    make_stat_card(s_content, 0, 116, 210, 104, "DONE", value, lv_color_hex(0x22C55E));
    snprintf(value, sizeof(value), "%d", snapshot->failed);
    make_stat_card(s_content, 226, 116, 210, 104, "FAILED", value, lv_color_hex(0xEF4444));
    snprintf(value, sizeof(value), "%d", snapshot->cancelled);
    make_stat_card(s_content, 452, 116, 212, 104, "CANCEL", value, lv_color_hex(0x94A3B8));
}

static void render_tokens_locked(const board_ui_snapshot_t *snapshot)
{
    char value[24];
    char last_turn[24];
    char line[64];

    lv_obj_clean(s_content);
    format_int(value, sizeof(value), snapshot->today_tokens);
    make_stat_card(s_content, 0, 0, 154, 108, "TODAY", value, lv_color_hex(0x14B8A6));
    format_int(value, sizeof(value), snapshot->last_hour_tokens);
    make_stat_card(s_content, 170, 0, 154, 108, "LAST HR", value, lv_color_hex(0x3B82F6));
    format_int(value, sizeof(value), snapshot->peak_hourly_tokens);
    make_stat_card(s_content, 340, 0, 154, 108, "PEAK", value, lv_color_hex(0xF59E0B));
    format_int(value, sizeof(value), snapshot->seven_day_tokens);
    make_stat_card(s_content, 510, 0, 154, 108, "7 DAYS", value, lv_color_hex(0x8B5CF6));

    for (int i = 0; i < BOARD_UI_TOKEN_HOURS; i++) {
        make_token_hour_cell(s_content, i * 55 + 1, 124, i, snapshot->hourly_tokens[i]);
    }

    format_int(value, sizeof(value), snapshot->current_session_tokens);
    format_int(last_turn, sizeof(last_turn), snapshot->last_turn_tokens);
    snprintf(line, sizeof(line), "session %s  last %s", value, last_turn);
    make_info_line(s_content, 198, "DETAIL", line, lv_color_hex(0x64748B));
}

static void render_config_locked(const board_ui_snapshot_t *snapshot)
{
    const board_settings_t *settings = board_settings_get();
    static const char *const sleep_labels[] = {"LONG", "1M", "5M", "10M", "30M"};
    static const uint16_t sleep_values[] = {0, 60, 300, 600, 1800};
    static const char *const bright_labels[] = {"40%", "60%", "80%", "100%"};
    static const uint16_t bright_values[] = {40, 60, 80, 100};
    char gateway[92];
    char gateway_name[48];

    lv_obj_clean(s_content);
    copy_ascii_compact(gateway_name, sizeof(gateway_name), snapshot->gateway_name, "rCoding Gateway");
    snprintf(gateway, sizeof(gateway), "%s %s",
             gateway_name,
             snapshot->gateway_version[0] ? snapshot->gateway_version : "");
    make_config_line(s_content, 0, "NAME", gateway, lv_color_hex(0x14B8A6));
    make_config_action_line(s_content, 30, "GATEWAY",
                            snapshot->gateway_url[0] ? snapshot->gateway_url : "unpaired",
                            lv_color_hex(0x3B82F6), CONFIG_ACTION_GATEWAY_SWITCH);
    make_config_action_line(s_content, 60, "WiFi",
                            snapshot->wifi_ssid[0] ? snapshot->wifi_ssid : "offline",
                            lv_color_hex(0xF59E0B), CONFIG_ACTION_WIFI_SWITCH);
    make_config_line(s_content, 90, "IP", snapshot->ip[0] ? snapshot->ip : "waiting", lv_color_hex(0x8B5CF6));
    make_setting_segments(s_content, 132, "SLEEP", sleep_labels, sleep_values, 5,
                          settings->screen_off_sec, CONFIG_ACTION_SLEEP, lv_color_hex(0x8B5CF6));
    make_setting_segments(s_content, 184, "BRIGHT", bright_labels, bright_values, 4,
                          settings->brightness, CONFIG_ACTION_BRIGHTNESS, lv_color_hex(0xEF4444));
}

static void render_page_locked(void)
{
    const board_ui_snapshot_t *snapshot = &s_snapshot;
    char today_text[24];
    char energy_text[64];
    char signature[1536];
    char status_line[96];
    char activity_line[160];

    if (!s_has_snapshot) {
        return;
    }

    build_render_signature(signature, sizeof(signature), snapshot);
    if (strcmp(signature, s_last_render_signature) == 0) {
        return;
    }
    snprintf(s_last_render_signature, sizeof(s_last_render_signature), "%s", signature);

    show_dashboard_locked();
    update_pet_locked(snapshot->state);
    lv_label_set_text(s_page_title, page_name(s_page));
    lv_label_set_text(s_page_hint, page_hint(s_page));
    build_status_line(status_line, sizeof(status_line), snapshot);
    build_activity_line(activity_line, sizeof(activity_line), snapshot);
    if (s_page == BOARD_PAGE_HOME) {
        char home_subtitle[160];
        char home_activity[120];
        char home_headline[192];
        layout_header_locked(true);
        build_home_header_texts(snapshot,
                                status_line,
                                home_headline,
                                sizeof(home_headline),
                                home_subtitle,
                                sizeof(home_subtitle),
                                home_activity,
                                sizeof(home_activity));
        lv_label_set_text(s_headline, home_headline);
        lv_label_set_text(s_subtitle, home_subtitle);
        lv_label_set_text(s_activity, home_activity);
    } else {
        layout_header_locked(false);
        lv_label_set_text(s_headline, state_label(snapshot->state));
        lv_label_set_text(s_subtitle, status_line);
        lv_label_set_text(s_activity, activity_line);
    }
    lv_bar_set_value(s_energy, clamp_percent(snapshot->energy_percent), LV_ANIM_OFF);
    lv_obj_set_style_bg_color(s_energy, token_heat_color(snapshot->last_hour_tokens), LV_PART_INDICATOR);
    format_int(today_text, sizeof(today_text), snapshot->last_hour_tokens);
    snprintf(energy_text, sizeof(energy_text), "LOAD %s", today_text);
    lv_label_set_text(s_energy_text, energy_text);

    switch (s_page) {
    case BOARD_PAGE_TASKS:
        render_tasks_locked(snapshot);
        break;
    case BOARD_PAGE_TOKENS:
        render_tokens_locked(snapshot);
        break;
    case BOARD_PAGE_CONFIG:
        render_config_locked(snapshot);
        break;
    case BOARD_PAGE_HOME:
    default:
        render_home_locked(snapshot);
        break;
    }
    update_nav_locked();
}

static void switch_page_locked(board_page_t page)
{
    s_page = page;
    s_last_render_signature[0] = '\0';
    render_page_locked();
}

static void dashboard_event_cb(lv_event_t *event)
{
    lv_event_code_t code = lv_event_get_code(event);

    if (board_power_consume_wake()) {
        return;
    }

    (void)code;
    /*
     * 主画布点击不再承担翻页职责，后续 CFG 页可以继续扩展更多可点设置项。
     * 页面切换统一交给底部 tab，设置项由自己的点击回调处理。
     */
}

static void nav_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }
    intptr_t page = (intptr_t)lv_event_get_user_data(event);
    if (page >= 0 && page < BOARD_PAGE_COUNT) {
        switch_page_locked((board_page_t)page);
    }
}

static void pair_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) == LV_EVENT_CLICKED) {
        board_power_consume_wake();
    }
}

static void pet_anim_timer_cb(lv_timer_t *timer)
{
    (void)timer;
    static const int8_t bob[] = {0, -2, -4, -6, -4, -2, 0, 2, 3, 2, 0, -1};

    if (!s_pet_body || !s_pet_left_eye || !s_pet_right_eye) {
        return;
    }
    if (!s_dashboard || lv_obj_has_flag(s_dashboard, LV_OBJ_FLAG_HIDDEN) ||
        board_power_get_level() == BOARD_POWER_SCREEN_OFF) {
        return;
    }

    int index = s_anim_tick % (sizeof(bob) / sizeof(bob[0]));
    bool blink = (s_anim_tick % 18) == 0;

    lv_obj_set_y(s_pet_body, 52 + bob[index]);
    if (blink != s_pet_eyes_closed) {
        int eye_height = blink ? 8 : 34;
        int eye_y = blink ? 78 : 64;
        lv_obj_set_size(s_pet_left_eye, 34, eye_height);
        lv_obj_set_size(s_pet_right_eye, 34, eye_height);
        lv_obj_set_y(s_pet_left_eye, eye_y);
        lv_obj_set_y(s_pet_right_eye, eye_y);
        s_pet_eyes_closed = blink;
    }
    s_anim_tick++;
}

static void memory_monitor_timer_cb(lv_timer_t *timer)
{
    (void)timer;
    lv_mem_monitor_t lv_mem;
    lv_mem_monitor(&lv_mem);

    size_t internal_free = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    size_t internal_largest = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    size_t psram_free = heap_caps_get_free_size(MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    size_t psram_largest = heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);

    ESP_LOGI(TAG,
             "内存水位: LVGL free=%u/%u largest=%u frag=%u%%; internal free=%u largest=%u; PSRAM free=%u largest=%u",
             (unsigned)lv_mem.free_size, (unsigned)lv_mem.total_size,
             (unsigned)lv_mem.free_biggest_size, (unsigned)lv_mem.frag_pct,
             (unsigned)internal_free, (unsigned)internal_largest,
             (unsigned)psram_free, (unsigned)psram_largest);
}

static void pair_cancel_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }
    if (board_power_consume_wake()) {
        return;
    }

    audio_play(AUDIO_CANCEL);
    board_provisioning_cancel_active();
    hide_pairing_locked();
    show_dashboard_locked();
    if (s_has_snapshot) {
        s_last_render_signature[0] = '\0';
        render_page_locked();
    }
}

static void create_pet_locked(lv_obj_t *parent)
{
    s_pet_area = lv_obj_create(parent);
    lv_obj_remove_style_all(s_pet_area);
    lv_obj_set_pos(s_pet_area, 34, 86);
    lv_obj_set_size(s_pet_area, 250, 250);

    s_pet_halo = lv_obj_create(s_pet_area);
    lv_obj_remove_style_all(s_pet_halo);
    lv_obj_set_pos(s_pet_halo, 12, 16);
    lv_obj_set_size(s_pet_halo, 226, 226);
    lv_obj_set_style_radius(s_pet_halo, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_pet_halo, lv_color_hex(0xCCFBF1), 0);
    lv_obj_set_style_bg_opa(s_pet_halo, LV_OPA_COVER, 0);

    lv_obj_t *antenna = lv_obj_create(s_pet_area);
    lv_obj_remove_style_all(antenna);
    lv_obj_set_pos(antenna, 122, 30);
    lv_obj_set_size(antenna, 8, 34);
    lv_obj_set_style_radius(antenna, 4, 0);
    lv_obj_set_style_bg_color(antenna, lv_color_hex(0x334155), 0);
    lv_obj_set_style_bg_opa(antenna, LV_OPA_COVER, 0);

    lv_obj_t *antenna_dot = lv_obj_create(s_pet_area);
    lv_obj_remove_style_all(antenna_dot);
    lv_obj_set_pos(antenna_dot, 113, 14);
    lv_obj_set_size(antenna_dot, 26, 26);
    lv_obj_set_style_radius(antenna_dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(antenna_dot, lv_color_hex(0xF59E0B), 0);
    lv_obj_set_style_bg_opa(antenna_dot, LV_OPA_COVER, 0);

    s_pet_body = lv_obj_create(s_pet_area);
    lv_obj_remove_style_all(s_pet_body);
    lv_obj_set_pos(s_pet_body, 40, 52);
    lv_obj_set_size(s_pet_body, 172, 172);
    lv_obj_set_style_radius(s_pet_body, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_pet_body, lv_color_hex(0x14B8A6), 0);
    lv_obj_set_style_bg_opa(s_pet_body, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_pet_body, 6, 0);
    lv_obj_set_style_border_color(s_pet_body, lv_color_hex(0xFFFFFF), 0);

    s_pet_left_eye = lv_obj_create(s_pet_body);
    lv_obj_remove_style_all(s_pet_left_eye);
    lv_obj_set_pos(s_pet_left_eye, 48, 64);
    lv_obj_set_size(s_pet_left_eye, 34, 34);
    lv_obj_set_style_radius(s_pet_left_eye, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_pet_left_eye, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(s_pet_left_eye, LV_OPA_COVER, 0);

    s_pet_right_eye = lv_obj_create(s_pet_body);
    lv_obj_remove_style_all(s_pet_right_eye);
    lv_obj_set_pos(s_pet_right_eye, 94, 64);
    lv_obj_set_size(s_pet_right_eye, 34, 34);
    lv_obj_set_style_radius(s_pet_right_eye, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_pet_right_eye, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(s_pet_right_eye, LV_OPA_COVER, 0);

    s_pet_mouth = make_label(s_pet_body, "-", metric_font(), lv_color_hex(0xFFFFFF), 0, 103, 172, LV_TEXT_ALIGN_CENTER);

    s_pet_badge = lv_obj_create(s_pet_body);
    lv_obj_remove_style_all(s_pet_badge);
    lv_obj_set_pos(s_pet_badge, 128, 126);
    lv_obj_set_size(s_pet_badge, 28, 28);
    lv_obj_set_style_radius(s_pet_badge, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_pet_badge, lv_color_hex(0x14B8A6), 0);
    lv_obj_set_style_bg_opa(s_pet_badge, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_pet_badge, 4, 0);
    lv_obj_set_style_border_color(s_pet_badge, lv_color_hex(0xFFFFFF), 0);
}

static void create_dashboard_locked(void)
{
    s_dashboard = lv_obj_create(s_root);
    lv_obj_remove_style_all(s_dashboard);
    lv_obj_set_size(s_dashboard, LV_PCT(100), LV_PCT(100));
    lv_obj_set_style_bg_color(s_dashboard, lv_color_hex(0xF8FBFF), 0);
    lv_obj_set_style_bg_opa(s_dashboard, LV_OPA_COVER, 0);
    lv_obj_add_flag(s_dashboard, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(s_dashboard, dashboard_event_cb, LV_EVENT_CLICKED, NULL);

    s_page_title = make_label(s_dashboard, "HOME", title_font(), lv_color_hex(0x172033), 28, 20, 180, LV_TEXT_ALIGN_LEFT);
    s_page_hint = make_label(s_dashboard, "use bottom tabs", nav_font(), lv_color_hex(0x637083), 220, 34, 470, LV_TEXT_ALIGN_RIGHT);

    create_pet_locked(s_dashboard);

    s_headline_shadow = make_label(s_dashboard, "BOOT", title_font(), lv_color_hex(0x172033), 306, 94, 380, LV_TEXT_ALIGN_LEFT);
    lv_label_set_long_mode(s_headline_shadow, LV_LABEL_LONG_DOT);
    lv_obj_set_height(s_headline_shadow, 42);
    lv_obj_set_style_text_opa(s_headline_shadow, LV_OPA_70, 0);
    lv_obj_add_flag(s_headline_shadow, LV_OBJ_FLAG_HIDDEN);

    s_headline = make_label(s_dashboard, "BOOT", title_font(), lv_color_hex(0x172033), 304, 94, 380, LV_TEXT_ALIGN_LEFT);
    s_subtitle = make_label(s_dashboard, "waiting for gateway", text_font(), lv_color_hex(0x526174), 306, 150, 374, LV_TEXT_ALIGN_LEFT);
    s_activity = make_label(s_dashboard, "bottom tabs for details", text_font(), lv_color_hex(0x334155), 306, 210, 374, LV_TEXT_ALIGN_LEFT);
    lv_label_set_long_mode(s_headline, LV_LABEL_LONG_DOT);
    lv_label_set_long_mode(s_subtitle, LV_LABEL_LONG_DOT);
    lv_label_set_long_mode(s_activity, LV_LABEL_LONG_DOT);
    lv_obj_set_height(s_headline, 42);
    lv_obj_set_height(s_subtitle, 32);
    lv_obj_set_height(s_activity, 32);

    s_energy = lv_bar_create(s_dashboard);
    lv_obj_set_pos(s_energy, 306, 316);
    lv_obj_set_size(s_energy, 246, 20);
    lv_bar_set_range(s_energy, 0, 100);
    lv_bar_set_value(s_energy, 8, LV_ANIM_OFF);
    lv_obj_set_style_bg_color(s_energy, lv_color_hex(0xDDE7F3), LV_PART_MAIN);
    lv_obj_set_style_bg_color(s_energy, lv_color_hex(0x14B8A6), LV_PART_INDICATOR);
    lv_obj_set_style_radius(s_energy, 8, 0);

    s_energy_text = make_label(s_dashboard, "TOKEN 8%", nav_font(), lv_color_hex(0x526174), 562, 310, 132, LV_TEXT_ALIGN_RIGHT);
    lv_obj_add_flag(s_energy, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_energy_text, LV_OBJ_FLAG_HIDDEN);

    s_content = lv_obj_create(s_dashboard);
    lv_obj_remove_style_all(s_content);
    lv_obj_set_pos(s_content, 28, 374);
    lv_obj_set_size(s_content, 664, 238);

    lv_obj_t *nav = lv_obj_create(s_dashboard);
    lv_obj_remove_style_all(nav);
    lv_obj_set_pos(nav, 78, 636);
    lv_obj_set_size(nav, 564, 52);
    lv_obj_set_style_bg_color(nav, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(nav, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(nav, 18, 0);
    lv_obj_set_style_border_width(nav, 1, 0);
    lv_obj_set_style_border_color(nav, lv_color_hex(0xE1E7EF), 0);
    lv_obj_set_style_pad_all(nav, 5, 0);

    for (int i = 0; i < BOARD_PAGE_COUNT; i++) {
        lv_obj_t *item = lv_obj_create(nav);
        lv_obj_remove_style_all(item);
        lv_obj_set_pos(item, i * 138 + 4, 1);
        lv_obj_set_size(item, 132, 40);
        lv_obj_set_style_radius(item, 14, 0);
        lv_obj_set_style_bg_opa(item, LV_OPA_TRANSP, 0);
        lv_obj_add_flag(item, LV_OBJ_FLAG_CLICKABLE);
        lv_obj_add_event_cb(item, nav_event_cb, LV_EVENT_CLICKED, (void *)(intptr_t)i);
        s_nav_items[i] = item;
        s_nav_labels[i] = make_label(item, page_name((board_page_t)i), nav_font(), lv_color_hex(0x64748B), 0, 8, 132, LV_TEXT_ALIGN_CENTER);
    }
}

static void create_pair_layer_locked(void)
{
    s_pair_layer = lv_obj_create(s_root);
    lv_obj_remove_style_all(s_pair_layer);
    lv_obj_set_size(s_pair_layer, LV_PCT(100), LV_PCT(100));
    lv_obj_set_style_bg_color(s_pair_layer, lv_color_hex(0xF8FBFF), 0);
    lv_obj_set_style_bg_opa(s_pair_layer, LV_OPA_COVER, 0);
    lv_obj_add_flag(s_pair_layer, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(s_pair_layer, pair_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_add_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);

    s_pair_face = make_label(s_pair_layer, "@_@", metric_font(), lv_color_hex(0x8B5CF6), 0, 32, 720, LV_TEXT_ALIGN_CENTER);
    s_pair_title = make_label(s_pair_layer, "扫码带我回家", title_font(), lv_color_hex(0x172033), 36, 96, 648, LV_TEXT_ALIGN_CENTER);
    s_pair_subtitle = make_label(s_pair_layer, "用 rCoding App 绑定这个小看板", text_font(), lv_color_hex(0x526174), 42, 152, 636, LV_TEXT_ALIGN_CENTER);

#if LV_USE_QRCODE
    s_qr = lv_qrcode_create(s_pair_layer);
    lv_qrcode_set_size(s_qr, 340);
    lv_qrcode_set_dark_color(s_qr, lv_color_hex(0x172033));
    lv_qrcode_set_light_color(s_qr, lv_color_hex(0xFFFFFF));
    lv_obj_set_pos(s_qr, 190, 212);
#else
    s_qr = NULL;
#endif

    s_pair_text = make_label(s_pair_layer, "", text_font(), lv_color_hex(0x526174), 42, 570, 636, LV_TEXT_ALIGN_CENTER);

    s_pair_cancel = lv_obj_create(s_pair_layer);
    lv_obj_remove_style_all(s_pair_cancel);
    lv_obj_set_pos(s_pair_cancel, 260, 650);
    lv_obj_set_size(s_pair_cancel, 200, 44);
    lv_obj_set_style_radius(s_pair_cancel, 14, 0);
    lv_obj_set_style_bg_color(s_pair_cancel, lv_color_hex(0xE8EEF6), 0);
    lv_obj_set_style_bg_opa(s_pair_cancel, LV_OPA_COVER, 0);
    lv_obj_add_flag(s_pair_cancel, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(s_pair_cancel, pair_cancel_event_cb, LV_EVENT_CLICKED, NULL);
    make_label(s_pair_cancel, "取消并返回", text_font(), lv_color_hex(0x334155),
               0, 10, 200, LV_TEXT_ALIGN_CENTER);
    lv_obj_add_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
}

static void create_confirm_layer_locked(void)
{
    lv_obj_t *card;
    lv_obj_t *cancel;
    lv_obj_t *confirm;

    s_confirm_layer = lv_obj_create(s_root);
    lv_obj_remove_style_all(s_confirm_layer);
    lv_obj_set_size(s_confirm_layer, LV_PCT(100), LV_PCT(100));
    lv_obj_set_style_bg_color(s_confirm_layer, lv_color_hex(0x172033), 0);
    lv_obj_set_style_bg_opa(s_confirm_layer, LV_OPA_50, 0);
    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_CLICKABLE);

    card = lv_obj_create(s_confirm_layer);
    lv_obj_remove_style_all(card);
    lv_obj_set_pos(card, 80, 210);
    lv_obj_set_size(card, 560, 300);
    style_panel(card, lv_color_hex(0xFFFFFF), lv_color_hex(0xDDE7F3));
    /* 使用绝对坐标摆放弹层内容，避免内边距压缩底部按钮触控区。 */
    lv_obj_set_style_pad_all(card, 0, 0);

    s_confirm_title = make_label(card, "确认操作", title_font(), lv_color_hex(0x172033),
                                 0, 4, 512, LV_TEXT_ALIGN_CENTER);
    s_confirm_body = make_label(card, "", text_font(), lv_color_hex(0x526174),
                                12, 72, 488, LV_TEXT_ALIGN_CENTER);
    lv_obj_set_height(s_confirm_body, 86);

    cancel = lv_obj_create(card);
    lv_obj_remove_style_all(cancel);
    lv_obj_set_pos(cancel, 18, 208);
    lv_obj_set_size(cancel, 222, 52);
    lv_obj_set_style_radius(cancel, 14, 0);
    lv_obj_set_style_bg_color(cancel, lv_color_hex(0xE8EEF6), 0);
    lv_obj_set_style_bg_opa(cancel, LV_OPA_COVER, 0);
    lv_obj_add_flag(cancel, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(cancel, confirm_cancel_event_cb, LV_EVENT_CLICKED, NULL);
    make_label(cancel, "取消", title_font(), lv_color_hex(0x334155),
               0, 10, 222, LV_TEXT_ALIGN_CENTER);

    confirm = lv_obj_create(card);
    lv_obj_remove_style_all(confirm);
    lv_obj_set_pos(confirm, 272, 208);
    lv_obj_set_size(confirm, 222, 52);
    lv_obj_set_style_radius(confirm, 14, 0);
    lv_obj_set_style_bg_color(confirm, lv_color_hex(0x14B8A6), 0);
    lv_obj_set_style_bg_opa(confirm, LV_OPA_COVER, 0);
    lv_obj_add_flag(confirm, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb(confirm, confirm_continue_event_cb, LV_EVENT_CLICKED, NULL);
    make_label(confirm, "继续", title_font(), lv_color_hex(0xFFFFFF),
               0, 10, 222, LV_TEXT_ALIGN_CENTER);

    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
}

void board_ui_init(void)
{
    if (!ui_lock()) {
        ESP_LOGW(TAG, "初始化 UI 时获取 LVGL 锁失败");
        return;
    }

    s_root = lv_obj_create(lv_screen_active());
    lv_obj_remove_style_all(s_root);
    lv_obj_set_size(s_root, LV_PCT(100), LV_PCT(100));
    lv_obj_set_style_bg_color(s_root, lv_color_hex(0xF8FBFF), 0);
    lv_obj_set_style_bg_opa(s_root, LV_OPA_COVER, 0);

    create_dashboard_locked();
    create_pair_layer_locked();
    create_confirm_layer_locked();
    lv_timer_create(pet_anim_timer_cb, PET_ANIM_PERIOD_MS, NULL);
    lv_timer_create(memory_monitor_timer_cb, MEMORY_LOG_PERIOD_MS, NULL);
    memory_monitor_timer_cb(NULL);

    ui_unlock();
}

void board_ui_show_boot(const char *title, const char *subtitle)
{
    board_ui_show_status(BOARD_UI_STATE_BOOT, title, subtitle, 12);
}

void board_ui_show_wifi_setup(const char *setup_ssid, const char *setup_url)
{
    board_ui_show_wifi_setup_mode(setup_ssid, setup_url,
                                  "配网完成后，我会自动显示 Gateway 绑定二维码。",
                                  false);
}

void board_ui_show_wifi_setup_mode(const char *setup_ssid,
                                   const char *setup_url,
                                   const char *message,
                                   bool allow_cancel)
{
    char text[260];

    if (!ui_lock()) {
        return;
    }

    s_pair_pinned = true;
    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_dashboard, LV_OBJ_FLAG_HIDDEN);
    lv_obj_clear_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);
    lv_label_set_text(s_pair_face, "^_^");
    lv_obj_set_style_text_color(s_pair_face, state_color(BOARD_UI_STATE_WAITING), 0);
    lv_label_set_text(s_pair_title, "先给我连网");
    snprintf(text, sizeof(text),
             "手机连接热点 %s\n再打开 %s",
             setup_ssid && setup_ssid[0] ? setup_ssid : "rCoding-Board",
             setup_url && setup_url[0] ? setup_url : "http://192.168.4.1:9876");
    lv_label_set_text(s_pair_subtitle, text);
#if LV_USE_QRCODE
    if (s_qr) {
        lv_qrcode_update(s_qr, setup_url && setup_url[0] ? setup_url : "http://192.168.4.1:9876",
                         strlen(setup_url && setup_url[0] ? setup_url : "http://192.168.4.1:9876"));
    }
#endif
    lv_label_set_text(s_pair_text,
                      message && message[0]
                          ? message
                          : "配网完成后，我会自动显示 Gateway 绑定二维码。");
    if (allow_cancel) {
        lv_obj_clear_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_add_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
    }
    ui_unlock();
}

void board_ui_show_wifi_connecting(const char *ssid)
{
    char text[160];

    if (!ui_lock()) {
        return;
    }

    s_pair_pinned = true;
    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_dashboard, LV_OBJ_FLAG_HIDDEN);
    lv_obj_clear_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);
    lv_label_set_text(s_pair_face, "...");
    lv_obj_set_style_text_color(s_pair_face, state_color(BOARD_UI_STATE_WAITING), 0);
    lv_label_set_text(s_pair_title, "正在连接新 WiFi");
    snprintf(text, sizeof(text), "%s\n连接成功后会自动替换旧网络",
             ssid && ssid[0] ? ssid : "新网络");
    lv_label_set_text(s_pair_subtitle, text);
    lv_label_set_text(s_pair_text, "请稍候，不要关闭配网页面。");
    lv_obj_add_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
    ui_unlock();
}

void board_ui_show_pairing(const char *pairing_uri, const char *board_url)
{
    board_ui_show_pairing_mode(pairing_uri, board_url, false);
}

void board_ui_show_pairing_mode(const char *pairing_uri,
                                const char *board_url,
                                bool allow_cancel)
{
    char text[360];

    if (!ui_lock()) {
        return;
    }

    s_pair_pinned = true;
    lv_obj_add_flag(s_confirm_layer, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_dashboard, LV_OBJ_FLAG_HIDDEN);
    lv_obj_clear_flag(s_pair_layer, LV_OBJ_FLAG_HIDDEN);
    lv_label_set_text(s_pair_face, "@_@");
    lv_obj_set_style_text_color(s_pair_face, state_color(BOARD_UI_STATE_PAIRING), 0);
    lv_label_set_text(s_pair_title, "扫码带我回家");
    lv_label_set_text(s_pair_subtitle, "用 rCoding App 绑定这个小看板");

#if LV_USE_QRCODE
    if (s_qr && pairing_uri) {
        lv_qrcode_update(s_qr, pairing_uri, strlen(pairing_uri));
    }
#endif

    snprintf(text, sizeof(text), "%s\n%s",
             board_url && board_url[0] ? board_url : "等待 WiFi 获取地址",
             pairing_uri ? pairing_uri : "");
    lv_label_set_text(s_pair_text, text);
    if (allow_cancel) {
        lv_obj_clear_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_add_flag(s_pair_cancel, LV_OBJ_FLAG_HIDDEN);
    }
    ui_unlock();
}

void board_ui_close_pairing(void)
{
    if (!ui_lock()) {
        return;
    }

    hide_pairing_locked();
    show_dashboard_locked();
    if (s_has_snapshot) {
        s_last_render_signature[0] = '\0';
        render_page_locked();
    }
    ui_unlock();
}

void board_ui_show_snapshot(const board_ui_snapshot_t *snapshot)
{
    if (!snapshot || !ui_lock()) {
        return;
    }

    s_snapshot = *snapshot;
    s_has_snapshot = true;
    if (!s_pair_pinned) {
        render_page_locked();
    }
    ui_unlock();
}

void board_ui_show_status(board_ui_state_t state,
                          const char *title,
                          const char *subtitle,
                          int energy_percent)
{
    board_ui_snapshot_t snapshot = {0};
    snapshot.state = state;
    snapshot.energy_percent = clamp_percent(energy_percent);
    snprintf(snapshot.title, sizeof(snapshot.title), "%s", title && title[0] ? title : "rCoding Pet");
    snprintf(snapshot.subtitle, sizeof(snapshot.subtitle), "%s", subtitle && subtitle[0] ? subtitle : "idle");
    snprintf(snapshot.activity, sizeof(snapshot.activity), "%s", "waiting for gateway");
    board_ui_show_snapshot(&snapshot);
}
