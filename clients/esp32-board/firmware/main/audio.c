/**
 * 音频反馈模块
 * 直接复用板级 BSP 提供的 ES8311 codec 设备，
 * 让“提示音开关 / 提示音量”真正作用到硬件输出。
 */

#include "audio.h"
#include "esp_codec_dev.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include <math.h>
#include <string.h>

static const char *TAG = "audio";

#define SAMPLE_RATE     48000
#define AUDIO_CHANNELS  2
#define AMPLITUDE       12000
#define PI              3.14159265f

static esp_codec_dev_handle_t s_speaker = NULL;
static SemaphoreHandle_t s_mutex = NULL;
static bool s_enabled = true;
static bool s_touch_enabled = true;
static bool s_alert_enabled = true;
static uint8_t s_volume = 60;

/* 将音频事件映射为“触摸反馈”或“提醒音”两类，方便分别开关。 */
static bool audio_event_allowed(audio_event_t event)
{
    if (!s_enabled) {
        return false;
    }

    switch (event) {
    case AUDIO_CONFIRM:
    case AUDIO_CANCEL:
        /* “确认/取消”属于授权结果反馈，不应随着普通触摸音一起被关掉。
         * 只要提醒铃声开启，就仍然应该有明确反馈；若两者都开，也同样允许播放。 */
        return s_alert_enabled || s_touch_enabled;

    case AUDIO_NEW_ACTION:
    case AUDIO_DANGER:
    case AUDIO_CONNECTED:
    case AUDIO_DISCONNECTED:
    default:
        return s_alert_enabled;
    }
}

/* 为了兼容板载功放接线，这里统一生成左右声道同内容的立体声 PCM。 */
static int generate_tone(int16_t *buf, int max_frames, int freq_hz, int duration_ms)
{
    int frames = (SAMPLE_RATE * duration_ms) / 1000;
    if (frames > max_frames) {
        frames = max_frames;
    }

    for (int i = 0; i < frames; i++) {
        float t = (float)i / SAMPLE_RATE;
        float envelope = 1.0f;
        int16_t pcm;

        /* 加一个很轻的淡入淡出，避免爆音。 */
        if (i < 200) {
            envelope = (float)i / 200.0f;
        }
        if (i > frames - 200) {
            envelope = (float)(frames - i) / 200.0f;
        }

        pcm = (int16_t)(AMPLITUDE * envelope * sinf(2.0f * PI * freq_hz * t));
        buf[i * AUDIO_CHANNELS] = pcm;
        buf[i * AUDIO_CHANNELS + 1] = pcm;
    }
    return frames;
}

static void apply_volume_locked(void)
{
    if (!s_speaker) {
        return;
    }

    int rc = esp_codec_dev_set_out_vol(s_speaker, s_volume);
    if (rc != 0) {
        ESP_LOGW(TAG, "设置 codec 音量失败: rc=%d volume=%u", rc, s_volume);
    }

    rc = esp_codec_dev_set_out_mute(s_speaker, !s_enabled || (!s_touch_enabled && !s_alert_enabled));
    if (rc != 0) {
        ESP_LOGW(TAG, "设置 codec 静音状态失败: rc=%d", rc);
    }
}

static void play_buffer_locked(int16_t *buf, int frames)
{
    int rc;

    if (!s_speaker || !buf || frames <= 0) {
        return;
    }

    rc = esp_codec_dev_write(s_speaker, buf,
                             frames * AUDIO_CHANNELS * (int)sizeof(int16_t));
    if (rc != 0) {
        ESP_LOGW(TAG, "写入提示音数据失败: rc=%d frames=%d", rc, frames);
    }
}

esp_err_t audio_init(void)
{
    esp_codec_dev_sample_info_t fs = {
        .sample_rate = SAMPLE_RATE,
        .channel = AUDIO_CHANNELS,
        .bits_per_sample = 16,
    };
    int rc;

    ESP_LOGI(TAG, "初始化音频反馈模块（BSP codec）");

    if (!s_mutex) {
        s_mutex = xSemaphoreCreateMutex();
    }
    if (!s_mutex) {
        ESP_LOGE(TAG, "创建音频互斥锁失败");
        return ESP_ERR_NO_MEM;
    }

    if (xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        return ESP_FAIL;
    }

    if (s_speaker) {
        xSemaphoreGive(s_mutex);
        return ESP_OK;
    }

    s_speaker = bsp_audio_codec_speaker_init();
    if (!s_speaker) {
        xSemaphoreGive(s_mutex);
        ESP_LOGE(TAG, "初始化板载 speaker codec 失败");
        return ESP_FAIL;
    }

    rc = esp_codec_dev_open(s_speaker, &fs);
    if (rc != 0) {
        xSemaphoreGive(s_mutex);
        ESP_LOGE(TAG, "打开 speaker codec 失败: rc=%d", rc);
        return ESP_FAIL;
    }

    apply_volume_locked();
    xSemaphoreGive(s_mutex);

    ESP_LOGI(TAG, "音频反馈模块初始化完成");
    return ESP_OK;
}

void audio_play(audio_event_t event)
{
    static int16_t buf[SAMPLE_RATE * AUDIO_CHANNELS]; /* 最多缓存 1 秒立体声音频。 */
    int total_frames = 0;

    if (!audio_event_allowed(event) || !s_mutex) {
        return;
    }

    switch (event) {
    case AUDIO_CONFIRM:
        total_frames = generate_tone(buf, SAMPLE_RATE, 1200, 50);
        break;

    case AUDIO_CANCEL:
        total_frames = generate_tone(buf, SAMPLE_RATE, 420, 80);
        break;

    case AUDIO_NEW_ACTION:
        total_frames = generate_tone(buf, SAMPLE_RATE, 880, 80);
        memset(buf + total_frames * AUDIO_CHANNELS, 0,
               1920 * AUDIO_CHANNELS * sizeof(int16_t)); /* 40ms 静音 */
        total_frames += 1920;
        total_frames += generate_tone(buf + total_frames * AUDIO_CHANNELS,
                                      SAMPLE_RATE - total_frames, 1100, 80);
        break;

    case AUDIO_DANGER:
        total_frames = generate_tone(buf, SAMPLE_RATE, 600, 420);
        break;

    case AUDIO_CONNECTED:
        total_frames = generate_tone(buf, SAMPLE_RATE, 440, 90);
        total_frames += generate_tone(buf + total_frames * AUDIO_CHANNELS,
                                      SAMPLE_RATE - total_frames, 660, 90);
        total_frames += generate_tone(buf + total_frames * AUDIO_CHANNELS,
                                      SAMPLE_RATE - total_frames, 880, 90);
        break;

    case AUDIO_DISCONNECTED:
        total_frames = generate_tone(buf, SAMPLE_RATE, 880, 90);
        total_frames += generate_tone(buf + total_frames * AUDIO_CHANNELS,
                                      SAMPLE_RATE - total_frames, 660, 90);
        total_frames += generate_tone(buf + total_frames * AUDIO_CHANNELS,
                                      SAMPLE_RATE - total_frames, 440, 90);
        break;
    }

    if (total_frames <= 0) {
        return;
    }

    if (xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        return;
    }
    play_buffer_locked(buf, total_frames);
    xSemaphoreGive(s_mutex);
}

void audio_set_enabled(bool enabled)
{
    if (!s_mutex || xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        s_enabled = enabled;
        return;
    }

    s_enabled = enabled;
    apply_volume_locked();
    xSemaphoreGive(s_mutex);
}

bool audio_is_enabled(void)
{
    return s_enabled;
}

void audio_set_touch_enabled(bool enabled)
{
    if (!s_mutex || xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        s_touch_enabled = enabled;
        return;
    }

    s_touch_enabled = enabled;
    apply_volume_locked();
    xSemaphoreGive(s_mutex);
}

void audio_set_alert_enabled(bool enabled)
{
    if (!s_mutex || xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        s_alert_enabled = enabled;
        return;
    }

    s_alert_enabled = enabled;
    apply_volume_locked();
    xSemaphoreGive(s_mutex);
}

void audio_set_volume(uint8_t volume)
{
    if (volume > 100) {
        volume = 100;
    }

    if (!s_mutex || xSemaphoreTake(s_mutex, portMAX_DELAY) != pdTRUE) {
        s_volume = volume;
        return;
    }

    s_volume = volume;
    apply_volume_locked();
    xSemaphoreGive(s_mutex);
}

uint8_t audio_get_volume(void)
{
    return s_volume;
}
