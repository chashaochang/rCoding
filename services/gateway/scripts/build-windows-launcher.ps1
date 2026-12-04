param()

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$GatewayDir = Split-Path -Parent $PSScriptRoot
$SourceDir = Join-Path $GatewayDir "native\windows-launcher"
$RuntimeDir = Join-Path $GatewayDir "runtime"

if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
  throw "未找到 Go，无法构建 Windows 原生启动器。"
}

$previousCgoEnabled = $env:CGO_ENABLED
$previousGoos = $env:GOOS
$previousGoarch = $env:GOARCH

function Build-Launcher {
  param(
    [Parameter(Mandatory = $true)][string]$Architecture,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
  )

  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
  $env:CGO_ENABLED = "0"
  $env:GOOS = "windows"
  $env:GOARCH = $Architecture
  $outputPath = Join-Path $OutputDirectory "rcoding-windows-launcher.exe"

  Push-Location $SourceDir
  try {
    & go build -trimpath '-ldflags=-s -w -H=windowsgui' -o $outputPath .
    if ($LASTEXITCODE -ne 0) {
      throw "构建 Windows $Architecture 启动器失败。"
    }
  } finally {
    Pop-Location
  }
}

try {
  Build-Launcher -Architecture "amd64" -OutputDirectory (
    Join-Path $RuntimeDir "windows-x64"
  )
  Build-Launcher -Architecture "arm64" -OutputDirectory (
    Join-Path $RuntimeDir "windows-arm64"
  )
  & node (Join-Path $PSScriptRoot "verify-windows-launcher.mjs")
  if ($LASTEXITCODE -ne 0) {
    throw "Windows 原生启动器校验失败。"
  }
} finally {
  $env:CGO_ENABLED = $previousCgoEnabled
  $env:GOOS = $previousGoos
  $env:GOARCH = $previousGoarch
}
