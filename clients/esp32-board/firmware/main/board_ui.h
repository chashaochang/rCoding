/**
 * rCoding 可爱看板 UI
 */

#pragma once

#include <stdbool.h>
#include <stdint.h>

#define BOARD_UI_TOKEN_HOURS 12

typedef enum {
    BOARD_UI_STATE_BOOT = 0,
    BOARD_UI_STATE_PAIRING,
    BOARD_UI_STATE_IDLE,
    BOARD_UI_STATE_RUNNING,
    BOARD_UI_STATE_WAITING,
    BOARD_UI_STATE_DONE,
    BOARD_UI_STATE_ERROR,
} board_ui_state_t;

typedef struct {
    board_ui_state_t state;
    char title[72];
    char subtitle[144];
    char activity[168];
    char workspace[64];
    char gateway_name[48];
    char gateway_version[32];
    char gateway_url[128];
    char wifi_ssid[64];
    char ip[24];
    int sessions;
    int running;
    int waiting_approval;
    int pending_input;
    int completed;
    int failed;
    int cancelled;
    int resumable;
    int today_tokens;
    int seven_day_tokens;
    int last_hour_tokens;
    int peak_hourly_tokens;
    int total_tokens;
    int current_session_tokens;
    int last_turn_tokens;
    int hourly_tokens[BOARD_UI_TOKEN_HOURS];
    int energy_percent;
} board_ui_snapshot_t;

void board_ui_init(void);
void board_ui_show_boot(const char *title, const char *subtitle);
void board_ui_show_wifi_setup(const char *setup_ssid, const char *setup_url);
void board_ui_show_wifi_setup_mode(const char *setup_ssid,
                                   const char *setup_url,
                                   const char *message,
                                   bool allow_cancel);
void board_ui_show_wifi_connecting(const char *ssid);
void board_ui_show_pairing(const char *pairing_uri, const char *board_url);
void board_ui_show_pairing_mode(const char *pairing_uri,
                                const char *board_url,
                                bool allow_cancel);
void board_ui_close_pairing(void);
void board_ui_show_snapshot(const board_ui_snapshot_t *snapshot);
void board_ui_show_status(board_ui_state_t state,
                          const char *title,
                          const char *subtitle,
                          int energy_percent);
