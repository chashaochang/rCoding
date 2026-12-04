$ErrorActionPreference = "Stop"

$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktopRoot = Split-Path -Parent $scriptDirectory
$packageJson = Get-Content (Join-Path $desktopRoot "package.json") -Raw | ConvertFrom-Json
$version = [string]$packageJson.version
$installerRelative = "dist/rCoding-$version-windows-x64-setup.exe"
$unpackedRelative = "dist/win-unpacked/rCoding.exe"
$installerPath = Join-Path $desktopRoot $installerRelative
$unpackedPath = Join-Path $desktopRoot $unpackedRelative

function Assert-Condition {
  param(
    [bool]$Condition,
    [string]$Message
  )
  if (-not $Condition) {
    throw $Message
  }
}

Assert-Condition (Test-Path $installerPath -PathType Leaf) "未找到 Windows NSIS 安装包。"
Assert-Condition (Test-Path $unpackedPath -PathType Leaf) "未找到 Windows unpacked 主程序。"

$installer = Get-Item $installerPath
$unpacked = Get-Item $unpackedPath
Assert-Condition ($installer.Length -gt 0) "Windows NSIS 安装包为空。"
Assert-Condition ($unpacked.Length -gt 0) "Windows unpacked 主程序为空。"
$installerHash = (Get-FileHash $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()

$runId = [Guid]::NewGuid().ToString("N")
$mockAOutput = Join-Path $env:TEMP "rcoding-mock-a-$runId.out"
$mockAError = Join-Path $env:TEMP "rcoding-mock-a-$runId.err"
$mockBOutput = Join-Path $env:TEMP "rcoding-mock-b-$runId.out"
$mockBError = Join-Path $env:TEMP "rcoding-mock-b-$runId.err"
$smokeOutput = Join-Path $env:TEMP "rcoding-smoke-$runId.out"
$smokeError = Join-Path $env:TEMP "rcoding-smoke-$runId.err"
$mockAProcess = $null
$mockBProcess = $null
$appProcess = $null

function Wait-MockOrigin {
  param(
    [System.Diagnostics.Process]$Process,
    [string]$OutputPath,
    [string]$Name
  )
  for ($attempt = 0; $attempt -lt 100; $attempt += 1) {
    if ($Process.HasExited) {
      throw "$Name 启动失败。"
    }
    if (Test-Path $OutputPath) {
      $origin = [string](Get-Content $OutputPath -ErrorAction SilentlyContinue | Select-Object -First 1)
      if ($origin.StartsWith("http://127.0.0.1:")) {
        return $origin
      }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "$Name 启动超时。"
}

try {
  $mockAProcess = Start-Process `
    -FilePath "node" `
    -ArgumentList @("test/mock-gateway.js", "--serve", "--name", "Gateway A") `
    -WorkingDirectory $desktopRoot `
    -RedirectStandardOutput $mockAOutput `
    -RedirectStandardError $mockAError `
    -PassThru
  $mockBProcess = Start-Process `
    -FilePath "node" `
    -ArgumentList @("test/mock-gateway.js", "--serve", "--name", "Gateway B") `
    -WorkingDirectory $desktopRoot `
    -RedirectStandardOutput $mockBOutput `
    -RedirectStandardError $mockBError `
    -PassThru

  $originA = Wait-MockOrigin $mockAProcess $mockAOutput "Mock Gateway A"
  $originB = Wait-MockOrigin $mockBProcess $mockBOutput "Mock Gateway B"

  $appProcess = Start-Process `
    -FilePath $unpackedPath `
    -ArgumentList @(
      "--smoke",
      "--gateway-origin", $originA,
      "--secondary-gateway-origin", $originB
    ) `
    -WorkingDirectory (Split-Path -Parent $unpackedPath) `
    -RedirectStandardOutput $smokeOutput `
    -RedirectStandardError $smokeError `
    -PassThru

  try {
    Wait-Process -Id $appProcess.Id -Timeout 30 -ErrorAction Stop
  }
  catch {
    Stop-Process -Id $appProcess.Id -Force -ErrorAction SilentlyContinue
    throw "Windows Electron smoke 超时。"
  }
  $appProcess.Refresh()
  Assert-Condition ($appProcess.ExitCode -eq 0) "Windows Electron smoke 退出失败。"

  $reportLine = Get-Content $smokeOutput -ErrorAction SilentlyContinue |
    Where-Object { $_.Trim().StartsWith("{") -and $_.Contains('"ok"') } |
    Select-Object -Last 1
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($reportLine)) "Windows Electron smoke 未返回 JSON。"
  $report = $reportLine | ConvertFrom-Json
  Assert-Condition ($report.ok -eq $true) "Windows Electron smoke 未通过。"
  Assert-Condition ($report.windowCount -eq 1) "Windows Electron smoke 窗口数量异常。"
  Assert-Condition ($report.url -eq "$originA/console") "Windows Electron smoke Console 地址异常。"
  Assert-Condition ($report.nodeIntegration -eq $false) "Windows Console 启用了 Node 集成。"
  Assert-Condition ($report.contextIsolation -eq $true) "Windows Console 未启用上下文隔离。"
  Assert-Condition ($report.sandbox -eq $true) "Windows Console 未启用 sandbox。"
  # Electron 44 不稳定回显 WebContentsView preload；这里验证主题桥接的实际运行结果。
  Assert-Condition ($report.themeSource -eq "dark") "Windows 标题栏未跟随 Console 深色主题。"
  Assert-Condition ($report.sessionStoragePreserved -eq $true) "Windows Gateway A 登录态标记未保留。"
  Assert-Condition ($report.gatewaySequence.Count -eq 3) "Windows Gateway 切换次数异常。"
  Assert-Condition ($report.gatewaySequence[0] -eq "$originA/console") "Windows Gateway A 初始地址异常。"
  Assert-Condition ($report.gatewaySequence[1] -eq "$originB/console") "Windows Gateway B 切换地址异常。"
  Assert-Condition ($report.gatewaySequence[2] -eq "$originA/console") "Windows Gateway A 返回地址异常。"
  Assert-Condition ($report.spaceModal.title -eq "空间管理") "Windows 空间模态标题异常。"
  Assert-Condition ($report.spaceModal.closeVisible -eq $true) "Windows 空间模态关闭按钮不可见。"
  Assert-Condition ($report.spaceModal.horizontalOverflow -eq $false) "Windows 空间模态存在横向溢出。"
  Assert-Condition ($report.spaceModal.desktopApiAvailable -eq $true) "Windows 空间模态受限 API 未加载。"
  Assert-Condition ($report.spaceModal.nodeExposed -eq $false) "Windows 空间模态暴露了 Node。"
  Assert-Condition ($report.spaceModal.windowCount -eq 1) "Windows 空间模态创建了第二个业务窗口。"
  Assert-Condition ($report.spaceModal.nodeIntegration -eq $false) "Windows 空间模态启用了 Node 集成。"
  Assert-Condition ($report.spaceModal.contextIsolation -eq $true) "Windows 空间模态未启用上下文隔离。"
  Assert-Condition ($report.spaceModal.sandbox -eq $true) "Windows 空间模态未启用 sandbox。"
  Assert-Condition ($report.spaceModal.closeSucceeded -eq $true) "Windows 空间模态关闭失败。"
  Assert-Condition ($report.spaceModal.returnedToConsole -eq $true) "Windows 空间模态关闭后未返回 Console。"

  Start-Sleep -Milliseconds 500
  $residualProcesses = @(Get-Process -Name "rCoding" -ErrorAction SilentlyContinue)
  Assert-Condition ($residualProcesses.Count -eq 0) "Windows smoke 退出后仍有残留进程。"

  [ordered]@{
    ok = $true
    version = $version
    installer = $installer.Name
    installerBytes = $installer.Length
    installerSha256 = $installerHash
    unpackedExecutable = $unpacked.Name
    smoke = $report
  } | ConvertTo-Json -Depth 4 -Compress
}
finally {
  if ($appProcess -and -not $appProcess.HasExited) {
    Stop-Process -Id $appProcess.Id -Force -ErrorAction SilentlyContinue
  }
  if ($mockAProcess -and -not $mockAProcess.HasExited) {
    Stop-Process -Id $mockAProcess.Id -Force -ErrorAction SilentlyContinue
  }
  if ($mockBProcess -and -not $mockBProcess.HasExited) {
    Stop-Process -Id $mockBProcess.Id -Force -ErrorAction SilentlyContinue
  }
  Remove-Item `
    $mockAOutput, $mockAError, $mockBOutput, $mockBError, $smokeOutput, $smokeError `
    -Force -ErrorAction SilentlyContinue
}
