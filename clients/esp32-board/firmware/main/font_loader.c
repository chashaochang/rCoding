/**
 * 字体加载器实现
 * 从 SPIFFS 分区读取中文 TTF 到 PSRAM，再用 tiny_ttf 内存模式加载
 *
 * 当前修复思路：
 * 1. 英文继续走原本稳定的内置字体，避免整套 UI 全部落到 tiny_ttf 上
 * 2. 中文只作为 fallback 字体挂到内置字体后面，解决“英文正常、中文异常”的问题
 * 3. 缩小 tiny_ttf 缓存并关闭 kerning，降低真机渲染时的阻塞风险
 */

#include "font_loader.h"
#include "esp_log.h"
#include "esp_spiffs.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "src/draw/lv_draw_buf_private.h"
#include <stdio.h>
#include <sys/stat.h>

static const char *TAG = "font_loader";

#define FONT_PARTITION_LABEL  "fonts"
#define FONT_BASE_PATH        "/fonts"
#define FONT_FILE_REGULAR     FONT_BASE_PATH "/SourceHanSansCN-Regular.ttf"
#define FONT_SIZE_TEXT   16
#define FONT_SIZE_TITLE  28
#define FONT_TEXT_CACHE_SIZE   32
#define FONT_TITLE_CACHE_SIZE  16
#define FONT_READ_CHUNK_SIZE  (64 * 1024)

const lv_font_t *font_cn_text = NULL;
const lv_font_t *font_cn_title = NULL;
const lv_font_t *font_mono_term = NULL;

/* 保持 PSRAM 中字体数据的引用，生命周期与程序一致 */
static void *s_cn_data = NULL;

/* 复用旧版稳定经验：内置字体做主字体，中文 TTF 只作为 fallback。 */
static lv_font_t s_text_font_with_fallback;
static lv_font_t s_title_font_with_fallback;
static lv_font_t s_term_font_with_fallback;

static void *font_draw_buf_malloc(size_t size, lv_color_format_t color_format)
{
    static bool oom_logged = false;
    (void)color_format;

    /* LVGL 随后会按 LV_DRAW_BUF_ALIGN 调整 data 指针，因此保留对齐余量。 */
    void *buf = heap_caps_malloc(size + LV_DRAW_BUF_ALIGN - 1,
                                 MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!buf && !oom_logged) {
        ESP_LOGE(TAG, "字体位图 PSRAM 分配失败: %u bytes", (unsigned)size);
        oom_logged = true;
    }
    return buf;
}

static void font_draw_buf_free(void *buf)
{
    heap_caps_free(buf);
}

static void configure_font_draw_buf_allocator(void)
{
    lv_draw_buf_handlers_t *handlers = lv_draw_buf_get_font_handlers();

    /*
     * Tiny TTF 的 glyph 节点仍由 LVGL 管理，但体积最大的 A8 位图进入 PSRAM，
     * 避免与 UI 对象、圆形遮罩争用 128KB LVGL 固定池。
     */
    handlers->buf_malloc_cb = font_draw_buf_malloc;
    handlers->buf_free_cb = font_draw_buf_free;
    ESP_LOGI(TAG, "字体位图缓存已切换到 PSRAM: 正文=%d, 标题=%d",
             FONT_TEXT_CACHE_SIZE, FONT_TITLE_CACHE_SIZE);
}

static esp_err_t mount_font_partition(void)
{
    esp_vfs_spiffs_conf_t conf = {
        .base_path = FONT_BASE_PATH,
        .partition_label = FONT_PARTITION_LABEL,
        .max_files = 3,
        .format_if_mount_failed = false,
    };

    esp_err_t ret = esp_vfs_spiffs_register(&conf);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "SPIFFS 挂载失败: %s", esp_err_to_name(ret));
        return ret;
    }

    size_t total = 0, used = 0;
    esp_spiffs_info(FONT_PARTITION_LABEL, &total, &used);
    ESP_LOGI(TAG, "SPIFFS 已挂载: 总计 %d KB, 已用 %d KB", total / 1024, used / 1024);
    return ESP_OK;
}

/**
 * 将字体文件整个读入 PSRAM
 * stb_truetype 需要随机访问整个字体数据，文件流模式对大字体有兼容问题
 */
static void *load_file_to_psram(const char *path, size_t *out_size)
{
    struct stat st;
    if (stat(path, &st) != 0) return NULL;

    size_t size = (size_t)st.st_size;
    void *buf = heap_caps_malloc(size, MALLOC_CAP_SPIRAM);
    if (!buf) {
        ESP_LOGE(TAG, "PSRAM 分配失败: %s (%u bytes)", path, (unsigned)size);
        return NULL;
    }

    FILE *f = fopen(path, "rb");
    if (!f) {
        heap_caps_free(buf);
        return NULL;
    }

    size_t read = 0;
    while (read < size) {
        size_t remain = size - read;
        size_t chunk = remain > FONT_READ_CHUNK_SIZE ? FONT_READ_CHUNK_SIZE : remain;
        size_t now = fread((uint8_t *)buf + read, 1, chunk, f);
        read += now;

        if (now != chunk) {
            break;
        }

        /*
         * 中文字体文件接近 10MB，主任务若一次性阻塞读取太久，
         * 会被 watchdog 误判为卡死。这里每读完一块就短暂让出调度。
         */
        vTaskDelay(pdMS_TO_TICKS(1));
    }
    fclose(f);

    if (read != size) {
        ESP_LOGE(TAG, "文件读取不完整: %s (%u/%u)", path, (unsigned)read, (unsigned)size);
        heap_caps_free(buf);
        return NULL;
    }

    ESP_LOGI(TAG, "已加载到 PSRAM: %s (%.1f MB)", path, size / (1024.0f * 1024.0f));
    *out_size = size;
    return buf;
}

esp_err_t font_loader_init(void)
{
    ESP_LOGI(TAG, "初始化字体加载器...");

    configure_font_draw_buf_allocator();

    esp_err_t ret = mount_font_partition();
    if (ret != ESP_OK) {
        ESP_LOGW(TAG, "字体分区挂载失败，使用内置 Montserrat");
        font_cn_text = &lv_font_montserrat_14;
        font_cn_title = &lv_font_montserrat_16;
        font_mono_term = &lv_font_montserrat_14;
        return ESP_FAIL;
    }

    /* 将中文字体整个读入 PSRAM，再用 tiny_ttf 的内存模式创建 */
    size_t cn_size = 0;
    s_cn_data = load_file_to_psram(FONT_FILE_REGULAR, &cn_size);
    if (s_cn_data) {
        font_cn_text = lv_tiny_ttf_create_data_ex(
            s_cn_data, cn_size, FONT_SIZE_TEXT,
            LV_FONT_KERNING_NONE, FONT_TEXT_CACHE_SIZE);
        font_cn_title = lv_tiny_ttf_create_data_ex(
            s_cn_data, cn_size, FONT_SIZE_TITLE,
            LV_FONT_KERNING_NONE, FONT_TITLE_CACHE_SIZE);
    }

    if (!font_cn_text) {
        ESP_LOGW(TAG, "中文字体加载失败，回退到 Montserrat");
        font_cn_text = &lv_font_montserrat_14;
    } else {
        ESP_LOGI(TAG, "中文字体加载成功: %dpx (内存模式)", FONT_SIZE_TEXT);
    }
    if (!font_cn_title) {
        font_cn_title = &lv_font_montserrat_16;
    }

    s_text_font_with_fallback = lv_font_montserrat_16;
    s_title_font_with_fallback = lv_font_montserrat_28;
    s_term_font_with_fallback = lv_font_montserrat_16;

    if (font_cn_text != &lv_font_montserrat_14) {
        s_text_font_with_fallback.fallback = font_cn_text;
        s_term_font_with_fallback.fallback = font_cn_text;
    }
    if (font_cn_title != &lv_font_montserrat_16) {
        s_title_font_with_fallback.fallback = font_cn_title;
    }
    font_cn_text = &s_text_font_with_fallback;
    font_cn_title = &s_title_font_with_fallback;
    font_mono_term = &s_term_font_with_fallback;

    ESP_LOGI(TAG, "当前采用“内置大字号 + 中文 tiny_ttf fallback”模式");
    ESP_LOGI(TAG, "字体加载器初始化完成");
    return ESP_OK;
}
