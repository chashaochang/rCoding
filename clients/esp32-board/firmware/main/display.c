/**
 * MIPI DSI 显示驱动
 * 复用旧版固件验证过的 Waveshare 官方 BSP 初始化路径，
 * 由板级组件统一完成 DSI 面板、ST7703 初始化序列、LVGL 端口和 GT911 触摸注册。
 */

#include "display.h"
#include "esp_check.h"
#include "esp_log.h"
#include "bsp/esp32_p4_wifi6_touch_lcd_4b.h"
#include "esp_lvgl_port.h"

static const char *TAG = "display";
static lv_display_t *s_display = NULL;

esp_err_t display_init(void)
{
    const bsp_display_cfg_t disp_cfg = {
        .lvgl_port_cfg = ESP_LVGL_PORT_INIT_CONFIG(),
        .buffer_size = BSP_LCD_DRAW_BUFF_SIZE,
        .double_buffer = BSP_LCD_DRAW_BUFF_DOUBLE,
        .flags = {
#if CONFIG_BSP_LCD_COLOR_FORMAT_RGB888
            .buff_dma = false,
#else
            .buff_dma = true,
#endif
            /*
             * 旧固件稳定经验：关闭软件旋转，避免 LVGL 额外申请旋转缓冲。
             * GT911 触摸仍由 BSP 一体初始化，避免重复初始化触摸芯片。
             */
            .buff_spiram = false,
            .sw_rotate = false,
        },
    };

    ESP_LOGI(TAG, "初始化 Waveshare 官方显示驱动");

    s_display = bsp_display_start_with_config(&disp_cfg);
    ESP_RETURN_ON_FALSE(s_display != NULL, ESP_FAIL, TAG, "官方 BSP 显示初始化失败");

    ESP_RETURN_ON_ERROR(bsp_display_backlight_on(), TAG, "打开屏幕背光失败");

    ESP_LOGI(TAG, "官方显示驱动初始化完成，屏幕和触摸应已就绪");
    return ESP_OK;
}

lv_display_t *display_get_handle(void)
{
    return s_display;
}
