param(
    [string]$FirmwareRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$ErrorActionPreference = 'Stop'

$bspFile = Join-Path $FirmwareRoot 'managed_components\waveshare__esp32_p4_wifi6_touch_lcd_4b\esp32_p4_wifi6_touch_lcd_4b.c'
if (-not (Test-Path $bspFile)) {
    Write-Host "BSP component not found, skip component patches: $bspFile"
    exit 0
}

$text = Get-Content -LiteralPath $bspFile -Raw
if ($text.Contains('BSP_TOUCH_INIT_RETRY_COUNT')) {
    Write-Host 'BSP GT911 retry patch already applied.'
    exit 0
}

$text = $text.Replace(
    '#include "esp_codec_dev_defaults.h"',
    "#include `"esp_codec_dev_defaults.h`"`r`n#include `"freertos/FreeRTOS.h`"`r`n#include `"freertos/task.h`""
)

$text = $text.Replace(
    "#define BSP_ES7210_CODEC_ADDR  ES7210_CODEC_DEFAULT_ADDR",
    "#define BSP_ES7210_CODEC_ADDR  ES7210_CODEC_DEFAULT_ADDR`r`n#define BSP_TOUCH_INIT_RETRY_COUNT  20`r`n#define BSP_TOUCH_INIT_RETRY_DELAY_MS 200"
)

$old = @'
esp_err_t bsp_touch_new(const bsp_touch_config_t *config, esp_lcd_touch_handle_t *ret_touch)
{
    /* Initilize I2C */
    BSP_ERROR_CHECK_RETURN_ERR(bsp_i2c_init());

    /* Initialize touch */
'@

$new = @'
esp_err_t bsp_touch_new(const bsp_touch_config_t *config, esp_lcd_touch_handle_t *ret_touch)
{
    esp_err_t ret;

    /* Initilize I2C */
    BSP_ERROR_CHECK_RETURN_ERR(bsp_i2c_init());

    /* Initialize touch */
'@

$text = $text.Replace($old, $new)

$old = @'
    tp_io_config.scl_speed_hz = CONFIG_BSP_I2C_CLK_SPEED_HZ;
    ESP_RETURN_ON_ERROR(esp_lcd_new_panel_io_i2c(i2c_handle, &tp_io_config, &tp_io_handle), TAG, "");
    return esp_lcd_touch_new_i2c_gt911(tp_io_handle, &tp_cfg, ret_touch);
}
'@

$new = @'
    tp_io_config.scl_speed_hz = CONFIG_BSP_I2C_CLK_SPEED_HZ;
    ESP_RETURN_ON_ERROR(esp_lcd_new_panel_io_i2c(i2c_handle, &tp_io_config, &tp_io_handle), TAG, "");

    /*
     * GT911 may not be ready immediately after the panel/reset sequence.
     * Keep touch mandatory, but retry the real initialization instead of aborting on the first I2C miss.
     */
    vTaskDelay(pdMS_TO_TICKS(BSP_TOUCH_INIT_RETRY_DELAY_MS));
    for (int attempt = 0; attempt < BSP_TOUCH_INIT_RETRY_COUNT; ++attempt) {
        ret = esp_lcd_touch_new_i2c_gt911(tp_io_handle, &tp_cfg, ret_touch);
        if (ret == ESP_OK) {
            if (attempt > 0) {
                ESP_LOGW(TAG, "GT911 touch init recovered after retry %d", attempt);
            }
            return ESP_OK;
        }

        ESP_LOGW(TAG, "GT911 touch init failed on attempt %d/%d: %s",
                 attempt + 1, BSP_TOUCH_INIT_RETRY_COUNT, esp_err_to_name(ret));
        vTaskDelay(pdMS_TO_TICKS(BSP_TOUCH_INIT_RETRY_DELAY_MS));
    }

    esp_lcd_panel_io_del(tp_io_handle);
    return ret;
}
'@

$text = $text.Replace($old, $new)
Set-Content -LiteralPath $bspFile -Value $text -NoNewline
Write-Host 'Applied BSP GT911 retry patch.'
