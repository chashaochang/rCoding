@echo off
setlocal
set MSYSTEM=
set MSYSTEM_PREFIX=
set MSYSTEM_CHOST=
set MSYSTEM_CARCH=

if "%ESP_IDF_PATH%"=="" set "ESP_IDF_PATH=D:\esp\esp-idf-v5.5.2"
if "%BOARD_PORT%"=="" set "BOARD_PORT=COM5"
cd /d "%~dp0"
call "%ESP_IDF_PATH%\export.bat" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\apply_component_patches.ps1"
idf.py -p %BOARD_PORT% flash
