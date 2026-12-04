param(
    # Setup: 只准备工具链；Build: 只构建 APK；Install: 安装已有 APK；All: 准备环境、构建并安装。
    [ValidateSet("Setup", "Build", "Install", "All")]
    [string]$Action = "All",

    # 项目当前网络需要走本机代理；如后续端口变化，可在命令行覆盖。
    [string]$ProxyUrl = "http://127.0.0.1:7897",

    # Android SDK 固定使用 Flutter doctor 已识别的用户目录，避免和系统级安装互相污染。
    [string]$AndroidSdk = "$env:LOCALAPPDATA\Android\Sdk",

    # JDK 17 放在用户目录下，只给 Flutter/Gradle 使用，不强行覆盖系统 JDK 8。
    [string]$ToolsRoot = "$env:LOCALAPPDATA\rCoding\android-tools",

    # Android 官方 command-line tools 下载地址；需要更新时可通过参数覆盖。
    [string]$CommandLineToolsUrl = "https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip",

    # Temurin JDK 17 官方 API 会重定向到当前最新的 Windows x64 JDK zip。
    [string]$Jdk17Url = "https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk",

    # 设备 ID 为空时自动选择第一台已授权 USB/ADB 设备。
    [string]$DeviceId = "",

    # 默认会把 ANDROID_HOME/ANDROID_SDK_ROOT 和 SDK 工具目录固化到用户环境变量，方便新终端直接使用 adb。
    [switch]$NoPersistUserEnv,

    # 安装完成后默认启动 App；如果只想安装不启动，可传 -NoLaunch。
    [switch]$NoLaunch,

    # 默认不把 Java 代理参数传给 Gradle：当前 Windows/JDK/本机代理组合会导致 Maven HTTPS 握手中断。
    # 如果你的网络必须让 Gradle 也走 127.0.0.1:7897，可显式传入 -UseGradleProxy。
    [switch]$UseGradleProxy,

    # 默认 clean 后再构建，避免 Windows 上失败过的 Kotlin/Gradle 缓存影响后续安装包。
    [switch]$NoClean
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$MobileDir = Join-Path $RepoRoot "apps\mobile"
$JdkDir = Join-Path $ToolsRoot "jdk-17"
$CmdlineToolsDir = Join-Path $AndroidSdk "cmdline-tools\latest"
$DownloadDir = Join-Path $ToolsRoot "downloads"
$PackageName = "com.liuwei.remote_vibecoding_mobile"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Join-PathList {
    param([string[]]$Items)
    return ($Items | Where-Object { $_ -and $_.Trim().Length -gt 0 }) -join [IO.Path]::PathSeparator
}

function Add-PathItem {
    param(
        [string]$PathValue,
        [string]$Item
    )
    if ([string]::IsNullOrWhiteSpace($PathValue)) {
        return $Item
    }
    $parts = @($PathValue -split [regex]::Escape([IO.Path]::PathSeparator) | Where-Object { $_ })
    if ($parts -notcontains $Item) {
        return "$Item$([IO.Path]::PathSeparator)$PathValue"
    }
    return $PathValue
}

function Invoke-Download {
    param(
        [string]$Url,
        [string]$OutFile
    )
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutFile) | Out-Null
    if (Test-Path -LiteralPath $OutFile) {
        Write-Host "复用已下载文件：$OutFile"
        return
    }

    Write-Host "下载：$Url"
    $oldProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        $params = @{
            Uri             = $Url
            OutFile         = $OutFile
            UseBasicParsing = $true
        }
        if ($ProxyUrl) {
            $params["Proxy"] = $ProxyUrl
        }
        Invoke-WebRequest @params
    } finally {
        $ProgressPreference = $oldProgress
    }
}

function Test-Jdk17 {
    param([string]$Candidate)
    $java = Join-Path $Candidate "bin\java.exe"
    if (-not (Test-Path -LiteralPath $java)) {
        return $false
    }
    $versionText = (& $java -version 2>&1) -join "`n"
    return $versionText -match 'version "17\.|openjdk version "17\.'
}

function Ensure-Jdk17 {
    if (Test-Jdk17 $JdkDir) {
        Write-Host "JDK 17 已就绪：$JdkDir"
        return
    }

    Write-Step "安装 JDK 17"
    New-Item -ItemType Directory -Force -Path $ToolsRoot | Out-Null
    $zip = Join-Path $DownloadDir "temurin-jdk17-windows-x64.zip"
    Invoke-Download -Url $Jdk17Url -OutFile $zip

    $extractDir = Join-Path $ToolsRoot "jdk17-extract"
    if (Test-Path -LiteralPath $extractDir) {
        Remove-Item -LiteralPath $extractDir -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    Expand-Archive -LiteralPath $zip -DestinationPath $extractDir -Force

    $root = Get-ChildItem -LiteralPath $extractDir -Directory | Select-Object -First 1
    if (-not $root) {
        throw "JDK 17 解压后未找到根目录：$extractDir"
    }

    if (Test-Path -LiteralPath $JdkDir) {
        Remove-Item -LiteralPath $JdkDir -Recurse -Force
    }
    Move-Item -LiteralPath $root.FullName -Destination $JdkDir
    Remove-Item -LiteralPath $extractDir -Recurse -Force

    if (-not (Test-Jdk17 $JdkDir)) {
        throw "JDK 17 安装后校验失败：$JdkDir"
    }
}

function Ensure-CommandLineTools {
    $sdkmanager = Join-Path $CmdlineToolsDir "bin\sdkmanager.bat"
    if (Test-Path -LiteralPath $sdkmanager) {
        Write-Host "Android command-line tools 已就绪：$CmdlineToolsDir"
        return
    }

    Write-Step "安装 Android command-line tools"
    New-Item -ItemType Directory -Force -Path $AndroidSdk | Out-Null
    $zip = Join-Path $DownloadDir "commandlinetools-win-latest.zip"
    Invoke-Download -Url $CommandLineToolsUrl -OutFile $zip

    $extractDir = Join-Path $ToolsRoot "cmdline-tools-extract"
    $destParent = Join-Path $AndroidSdk "cmdline-tools"
    if (Test-Path -LiteralPath $extractDir) {
        Remove-Item -LiteralPath $extractDir -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    New-Item -ItemType Directory -Force -Path $destParent | Out-Null
    Expand-Archive -LiteralPath $zip -DestinationPath $extractDir -Force

    $source = Join-Path $extractDir "cmdline-tools"
    if (-not (Test-Path -LiteralPath $source)) {
        throw "command-line tools 解压后未找到 cmdline-tools 目录：$extractDir"
    }

    if (Test-Path -LiteralPath $CmdlineToolsDir) {
        Remove-Item -LiteralPath $CmdlineToolsDir -Recurse -Force
    }
    Move-Item -LiteralPath $source -Destination $CmdlineToolsDir
    Remove-Item -LiteralPath $extractDir -Recurse -Force

    if (-not (Test-Path -LiteralPath $sdkmanager)) {
        throw "sdkmanager 安装后仍不可用：$sdkmanager"
    }
}

function Set-AndroidProcessEnv {
    param([switch]$EnableJavaProxy)

    $platformTools = Join-Path $AndroidSdk "platform-tools"
    $cmdlineBin = Join-Path $CmdlineToolsDir "bin"
    $jdkBin = Join-Path $JdkDir "bin"

    $env:ANDROID_HOME = $AndroidSdk
    $env:ANDROID_SDK_ROOT = $AndroidSdk
    $env:JAVA_HOME = $JdkDir
    $env:PATH = Join-PathList @($jdkBin, $platformTools, $cmdlineBin, $env:PATH)

    if ($ProxyUrl -and $EnableJavaProxy) {
        $proxyUri = [Uri]$ProxyUrl
        $env:HTTP_PROXY = $ProxyUrl
        $env:HTTPS_PROXY = $ProxyUrl
        $env:http_proxy = $ProxyUrl
        $env:https_proxy = $ProxyUrl
        $env:NO_PROXY = "localhost,127.0.0.1,::1"
        $env:no_proxy = $env:NO_PROXY

        # sdkmanager、Gradle、Dart pub 分别读取不同代理变量，这里统一注入到当前进程。
        $proxyJvmArgs = "-Dhttp.proxyHost=$($proxyUri.Host) -Dhttp.proxyPort=$($proxyUri.Port) -Dhttps.proxyHost=$($proxyUri.Host) -Dhttps.proxyPort=$($proxyUri.Port)"
        $env:JAVA_TOOL_OPTIONS = $proxyJvmArgs
        $env:GRADLE_OPTS = (($env:GRADLE_OPTS, $proxyJvmArgs) | Where-Object { $_ }) -join " "
        $env:PUB_HOSTED_URL = "https://pub.dev"
    } else {
        # Gradle 在这台机器上经 Java 代理访问 Maven 会 TLS 握手失败；构建阶段默认清掉代理变量。
        foreach ($name in @("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "JAVA_TOOL_OPTIONS", "GRADLE_OPTS")) {
            Remove-Item "Env:$name" -ErrorAction SilentlyContinue
        }
        $env:NO_PROXY = "localhost,127.0.0.1,::1"
        $env:no_proxy = $env:NO_PROXY
    }
}

function Set-AndroidUserEnv {
    if ($NoPersistUserEnv) {
        return
    }

    Write-Step "固化用户环境变量"
    [Environment]::SetEnvironmentVariable("ANDROID_HOME", $AndroidSdk, "User")
    [Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", $AndroidSdk, "User")
    [Environment]::SetEnvironmentVariable("RCODING_ANDROID_JDK", $JdkDir, "User")

    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $platformTools = Join-Path $AndroidSdk "platform-tools"
    $cmdlineBin = Join-Path $CmdlineToolsDir "bin"
    foreach ($item in @($platformTools, $cmdlineBin)) {
        if ($userPath -notlike "*$item*") {
            $userPath = Add-PathItem -PathValue $userPath -Item $item
        }
    }
    [Environment]::SetEnvironmentVariable("Path", $userPath, "User")
}

function Invoke-Flutter {
    param([string[]]$FlutterArgs)
    $flutterCmd = "flutter"
    if (-not (Get-Command flutter -ErrorAction SilentlyContinue)) {
        $fallbackFlutter = "D:\Program Files\flutter\bin\flutter.bat"
        if (Test-Path -LiteralPath $fallbackFlutter) {
            $flutterCmd = $fallbackFlutter
        }
    }
    & $flutterCmd @FlutterArgs
    if ($LASTEXITCODE -ne 0) {
        throw "flutter $($FlutterArgs -join ' ') 执行失败，退出码：$LASTEXITCODE"
    }
}

function Invoke-SdkManager {
    param([string[]]$SdkArgs)
    $sdkmanager = Join-Path $CmdlineToolsDir "bin\sdkmanager.bat"
    & $sdkmanager "--sdk_root=$AndroidSdk" @SdkArgs
    if ($LASTEXITCODE -ne 0) {
        throw "sdkmanager $($SdkArgs -join ' ') 执行失败，退出码：$LASTEXITCODE"
    }
}

function Repair-SdkPackageLayout {
    # sdkmanager 在 Windows 上自更新 cmdline-tools 时，如果 latest 已由手工 zip 初始化，
    # 可能会生成 latest-2；这里在 sdkmanager 退出后把它归一到官方期望的 latest 路径。
    $cmdlineDuplicate = Join-Path $AndroidSdk "cmdline-tools\latest-2"
    if (Test-Path -LiteralPath $cmdlineDuplicate) {
        $currentLatest = Join-Path $AndroidSdk "cmdline-tools\latest"
        $backup = Join-Path $AndroidSdk "cmdline-tools\latest.manual-backup"
        if (Test-Path -LiteralPath $backup) {
            Remove-Item -LiteralPath $backup -Recurse -Force
        }
        if (Test-Path -LiteralPath $currentLatest) {
            Move-Item -LiteralPath $currentLatest -Destination $backup
        }
        Move-Item -LiteralPath $cmdlineDuplicate -Destination $currentLatest
        if (Test-Path -LiteralPath $backup) {
            Remove-Item -LiteralPath $backup -Recurse -Force
        }
    }

    # platform-tools.backup 是 sdkmanager 更新 platform-tools 后留下的旧目录；
    # 正式 platform-tools 存在时删除旧备份，避免 doctor 持续报重复 package id。
    $platformTools = Join-Path $AndroidSdk "platform-tools"
    $platformToolsBackup = Join-Path $AndroidSdk "platform-tools.backup"
    if ((Test-Path -LiteralPath $platformTools) -and (Test-Path -LiteralPath $platformToolsBackup)) {
        $adb = Join-Path $platformTools "adb.exe"
        if (Test-Path -LiteralPath $adb) {
            & $adb kill-server 2>$null
        }
        try {
            Remove-Item -LiteralPath $platformToolsBackup -Recurse -Force
        } catch {
            Write-Warning "platform-tools.backup 暂时被占用，已跳过清理：$($_.Exception.Message)"
        }
    }
}

function Invoke-Setup {
    Write-Step "准备 Android 本机编译环境"
    Ensure-Jdk17
    Ensure-CommandLineTools
    Set-AndroidProcessEnv -EnableJavaProxy
    Set-AndroidUserEnv

    Write-Step "配置 Flutter 使用本机 Android SDK 和 JDK 17"
    Invoke-Flutter -FlutterArgs @("config", "--android-sdk", $AndroidSdk)
    Invoke-Flutter -FlutterArgs @("config", "--jdk-dir", $JdkDir)

    Write-Step "安装/校验 Android SDK 组件"
    Invoke-SdkManager -SdkArgs @(
        "platform-tools",
        "platforms;android-36",
        "build-tools;36.0.0",
        "ndk;28.2.13676358",
        "cmake;3.22.1"
    )
    Repair-SdkPackageLayout

    Write-Step "接受 Android SDK 许可证"
    $sdkmanager = Join-Path $CmdlineToolsDir "bin\sdkmanager.bat"
    $yesLines = ("y`n" * 200)
    $yesLines | & $sdkmanager "--sdk_root=$AndroidSdk" "--licenses"
    if ($LASTEXITCODE -ne 0) {
        throw "Android SDK 许可证接受失败，退出码：$LASTEXITCODE"
    }

    Write-Step "Flutter doctor 复核"
    Invoke-Flutter -FlutterArgs @("doctor", "-v")
}

function Get-PubspecVersion {
    $pubspec = Join-Path $MobileDir "pubspec.yaml"
    $line = Select-String -LiteralPath $pubspec -Pattern '^version:\s*(\S+)' | Select-Object -First 1
    if (-not $line) {
        throw "未能从 $pubspec 读取 version"
    }
    $version = $line.Matches[0].Groups[1].Value
    $parts = $version -split '\+'
    if ($parts.Count -ne 2) {
        throw "pubspec version 需要是 x.y.z+build 格式，当前为：$version"
    }
    return [pscustomobject]@{
        Name = $parts[0]
        Code = $parts[1]
    }
}

function Sync-FlutterApkName {
    param([pscustomobject]$Version)

    $prodApk = Join-Path $MobileDir "build\app\outputs\apk\prod\release\rCoding-$($Version.Name).apk"
    $flutterApkDir = Join-Path $MobileDir "build\app\outputs\flutter-apk"
    $flutterNamedApk = Join-Path $flutterApkDir "rCoding-$($Version.Name).apk"
    $flutterDefaultApk = Join-Path $flutterApkDir "app-prod-release.apk"

    # 命名 APK 是安装阶段的第一优先级，必须每次构建后强制覆盖，避免同版本调试包继续安装旧 UI。
    if (Test-Path -LiteralPath $prodApk) {
        Copy-Item -LiteralPath $prodApk -Destination $flutterNamedApk -Force
    } elseif (Test-Path -LiteralPath $flutterDefaultApk) {
        Copy-Item -LiteralPath $flutterDefaultApk -Destination $flutterNamedApk -Force
    }
}

function Clear-StaleFlutterNativeIntermediates {
    # org.gradle.vfs.watch=false 下增量构建可能漏检 Flutter 新产出的 jniLibs/flutter_assets，
    # 导致 merge/strip 任务复用上一次 APK 的旧 libapp.so。即使启用 -NoClean 也必须清理这些合并产物。
    $stalePaths = @(
        (Join-Path $MobileDir "build\app\intermediates\flutter"),
        (Join-Path $MobileDir "build\app\intermediates\merged_jni_libs"),
        (Join-Path $MobileDir "build\app\intermediates\merged_native_libs"),
        (Join-Path $MobileDir "build\app\intermediates\stripped_native_libs"),
        (Join-Path $MobileDir "build\app\intermediates\compressed_assets"),
        (Join-Path $MobileDir "build\app\intermediates\assets"),
        (Join-Path $MobileDir "build\app\outputs")
    )
    foreach ($item in $stalePaths) {
        if (Test-Path -LiteralPath $item) {
            Remove-Item -LiteralPath $item -Recurse -Force
        }
    }
}

function Assert-FreshApkLibApp {
    param(
        [pscustomobject]$Version,
        [datetime]$BuildStartedAt
    )

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $apkPath = Join-Path $MobileDir "build\app\outputs\flutter-apk\rCoding-$($Version.Name).apk"
    $strippedSo = Join-Path $MobileDir "build\app\intermediates\stripped_native_libs\prodRelease\stripProdReleaseDebugSymbols\out\lib\arm64-v8a\libapp.so"
    if (-not (Test-Path -LiteralPath $apkPath)) {
        throw "构建后未找到目标 APK：$apkPath"
    }
    if (-not (Test-Path -LiteralPath $strippedSo)) {
        throw "构建后未找到 stripped libapp.so：$strippedSo"
    }

    $strippedItem = Get-Item -LiteralPath $strippedSo
    if ($strippedItem.LastWriteTime -lt $BuildStartedAt.AddSeconds(-2)) {
        throw "stripped libapp.so 时间戳 ($($strippedItem.LastWriteTime)) 早于本次构建开始时间 ($BuildStartedAt)，疑似复用了旧产物"
    }
    $expectedHash = (Get-FileHash -LiteralPath $strippedSo -Algorithm SHA256).Hash

    $zip = [IO.Compression.ZipFile]::OpenRead($apkPath)
    try {
        $abiEntries = @($zip.Entries | Where-Object { $_.FullName -like "lib/*/*" } | ForEach-Object { ($_.FullName -split '/')[1] } | Select-Object -Unique)
        $unexpectedAbis = @($abiEntries | Where-Object { $_ -ne "arm64-v8a" })
        if ($unexpectedAbis.Count -gt 0) {
            throw "APK 包含非预期 ABI 目录：$($unexpectedAbis -join ', ')"
        }
        $entry = $zip.GetEntry("lib/arm64-v8a/libapp.so")
        if (-not $entry) {
            throw "APK 内缺少 lib/arm64-v8a/libapp.so：$apkPath"
        }
        $sha = [Security.Cryptography.SHA256]::Create()
        $stream = $entry.Open()
        try {
            $apkSoHash = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace("-", "")
        } finally {
            $stream.Dispose()
            $sha.Dispose()
        }
    } finally {
        $zip.Dispose()
    }

    if ($apkSoHash -ne $expectedHash) {
        throw "APK 内 libapp.so SHA256 ($apkSoHash) 与本次 stripped 产物 ($expectedHash) 不一致！"
    }
    Write-Host "已校验 APK lib/arm64-v8a/libapp.so SHA256 一致：$($apkSoHash.Substring(0, 16))... (更新于 $($strippedItem.LastWriteTime.ToString('HH:mm:ss')))"
}

function Invoke-Build {
    Set-AndroidProcessEnv -EnableJavaProxy:$UseGradleProxy
    $version = Get-PubspecVersion
    $buildStartedAt = Get-Date

    Write-Step "构建 prod release APK：$($version.Name)+$($version.Code)"
    Push-Location $MobileDir
    try {
        if (-not $NoClean) {
            Invoke-Flutter -FlutterArgs @("clean")
        } else {
            Clear-StaleFlutterNativeIntermediates
        }
        Invoke-Flutter -FlutterArgs @("pub", "get")
        Invoke-Flutter -FlutterArgs @(
            "build", "apk",
            "--release",
            "--flavor", "prod",
            # 本机安装目标是现代 Android 真机，与正式分发保持 arm64-only。
            "--target-platform", "android-arm64",
            "--build-name", $version.Name,
            "--build-number", $version.Code
        )
        Sync-FlutterApkName -Version $version
        Assert-FreshApkLibApp -Version $version -BuildStartedAt $buildStartedAt
    } finally {
        Pop-Location
    }
}

function Get-ReleaseApk {
    $version = Get-PubspecVersion
    $candidates = @(
        (Join-Path $MobileDir "build\app\outputs\flutter-apk\rCoding-$($version.Name).apk"),
        (Join-Path $MobileDir "build\app\outputs\apk\prod\release\rCoding-$($version.Name).apk")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) {
            return $candidate
        }
    }

    $latest = Get-ChildItem -LiteralPath (Join-Path $MobileDir "build\app\outputs") -Recurse -Filter "*.apk" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($latest) {
        return $latest.FullName
    }

    throw "未找到可安装 APK，请先运行：.\scripts\android_local_device.ps1 -Action Build"
}

function Get-AdbPath {
    $adb = Join-Path $AndroidSdk "platform-tools\adb.exe"
    if (Test-Path -LiteralPath $adb) {
        return $adb
    }
    $cmd = Get-Command adb -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    throw "未找到 adb，请先运行：.\scripts\android_local_device.ps1 -Action Setup"
}

function Get-AndroidUsbHint {
    # ADB 为空时，Windows 仍可能已经枚举到 Android 设备；例如 Pixel/Google 设备在
    # “MIDI”模式下只暴露媒体接口，不会出现 ADB interface。这里给出更可操作的提示。
    $devices = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
        Where-Object {
            $_.InstanceId -match 'VID_18D1|ADB|Android' -or
            $_.FriendlyName -match 'Android|ADB|MIDI|MTP|Pixel|Nexus'
        })

    if ($devices.Count -eq 0) {
        return ""
    }

    $summary = ($devices |
        Select-Object Status, Class, FriendlyName, InstanceId |
        Format-Table -AutoSize |
        Out-String).Trim()

    $midi = $devices | Where-Object { $_.FriendlyName -match 'MIDI' -or $_.InstanceId -match 'PID_4EE8' }
    if ($midi) {
        return @"

Windows 已识别到 Android/Google USB 设备，但当前 USB 功能是 MIDI/媒体接口，没有暴露 ADB。
请在手机通知栏点击“正在通过 USB 为此设备充电 / USB 用途”，改为“文件传输 / 传输文件 / Android Auto”，
然后在手机上确认“允许 USB 调试”。如果没有弹窗，先在开发者选项里撤销 USB 调试授权后重新插拔。

当前 Windows 设备枚举：
$summary
"@
    }

    return @"

Windows 已识别到疑似 Android USB 设备，但 ADB 未列出设备。请确认手机已解锁、USB 调试已开启并允许此电脑。

当前 Windows 设备枚举：
$summary
"@
}

function Get-TargetDevice {
    param([string]$Adb)
    $lines = & $Adb devices
    $deviceLines = @($lines | Select-Object -Skip 1 | Where-Object { $_ -match '\S' })
    $ready = @($deviceLines | Where-Object { $_ -match "^\S+\s+device$" } | ForEach-Object { ($_ -split '\s+')[0] })
    $unauthorized = @($deviceLines | Where-Object { $_ -match "unauthorized" })

    if ($DeviceId) {
        if ($ready -contains $DeviceId) {
            return $DeviceId
        }
        throw "指定设备 $DeviceId 未处于 device 状态。当前 adb devices 输出：`n$($lines -join "`n")"
    }

    if ($ready.Count -gt 0) {
        return $ready[0]
    }

    if ($unauthorized.Count -gt 0) {
        throw "检测到未授权设备。请在手机上允许 USB 调试授权后重试。adb devices 输出：`n$($lines -join "`n")"
    }

    $usbHint = Get-AndroidUsbHint
    throw "未检测到 Android 手机。请开启开发者选项和 USB 调试、连接 USB 后重试。adb devices 输出：`n$($lines -join "`n")$usbHint"
}

function Invoke-Install {
    Set-AndroidProcessEnv -EnableJavaProxy:$UseGradleProxy
    $adb = Get-AdbPath
    $target = Get-TargetDevice -Adb $adb
    $apk = Get-ReleaseApk

    Write-Step "安装到手机：$target"
    & $adb -s $target shell am force-stop $PackageName 2>$null
    & $adb -s $target install -r -d $apk
    if ($LASTEXITCODE -ne 0) {
        throw "adb install 失败，退出码：$LASTEXITCODE"
    }

    if (-not $NoLaunch) {
        Write-Step "启动 rCoding"
        & $adb -s $target shell am force-stop $PackageName 2>$null
        & $adb -s $target shell monkey -p $PackageName -c android.intent.category.LAUNCHER 1
        if ($LASTEXITCODE -ne 0) {
            throw "启动 App 失败，退出码：$LASTEXITCODE"
        }
    }

    Write-Host "已安装 APK：$apk"
}

switch ($Action) {
    "Setup" {
        Invoke-Setup
    }
    "Build" {
        Invoke-Build
    }
    "Install" {
        Invoke-Install
    }
    "All" {
        Invoke-Setup
        Invoke-Build
        Invoke-Install
    }
}
