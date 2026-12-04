cmake_minimum_required(VERSION 3.16)

# 固定将通用配置与 P4 板级 Hosted 配置一起交给 IDF。
# 这样可以确保 P4 + 板载 C6 + SDIO 这组默认项真正参与 sdkconfig 生成，
# 避免当前工程继续被旧的 H2 + SPI 历史配置带偏。
set(SDKCONFIG_DEFAULTS
    "sdkconfig.defaults"
    "sdkconfig.defaults.esp32p4")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(rcoding_cute_board)
