/**
 * 音频反馈模块接口
 * 通过 ES8311 编解码芯片播放操作提示音
 */

#pragma once

#include "esp_err.h"
#include <stdbool.h>
#include <stdint.h>

typedef enum {
    AUDIO_CONFIRM,      /* 确认操作：短促清脆 tick */
    AUDIO_CANCEL,       /* 取消操作：低沉 tok */
    AUDIO_NEW_ACTION,   /* 新决策到达：双音 ding-ding */
    AUDIO_DANGER,       /* 危险操作：警告蜂鸣 */
    AUDIO_CONNECTED,    /* 连接成功：上升音阶 */
    AUDIO_DISCONNECTED, /* 连接断开：下降音阶 */
} audio_event_t;

esp_err_t audio_init(void);
void audio_play(audio_event_t event);
void audio_set_enabled(bool enabled);
bool audio_is_enabled(void);
void audio_set_touch_enabled(bool enabled);
void audio_set_alert_enabled(bool enabled);
void audio_set_volume(uint8_t volume);
uint8_t audio_get_volume(void);
