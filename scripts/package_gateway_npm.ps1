param(
  [switch]$Publish,
  [string]$Tag = "latest"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$RootDir = Split-Path -Parent $PSScriptRoot
$GatewayDir = Join-Path $RootDir "services\gateway"
$DistDir = Join-Path $RootDir "dist\npm"

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "未找到命令：$Name"
  }
}

function Test-NpmPackage {
  param([Parameter(Mandatory = $true)][string]$PackagePath)

  $entries = & tar -tf $PackagePath
  if ($LASTEXITCODE -ne 0) {
    throw "读取 npm 包内容失败：$PackagePath"
  }

  $blocked = $entries | Where-Object {
    $_ -match '^package/(src|native|runtime)/' -or
    $_ -match '\.(ts|cts|mts|map|go|ps1|sh|pyc|pyo)$' -or
    $_ -match '\.test\.' -or
    $_ -match '(^|/)(test|tests|__tests__|__pycache__|docs/plans|tmp)(/|$)' -or
    $_ -match '(^|/)\.env$' -or
    $_ -match '(^|/)\.git(/|$)' -or
    $_ -match '(^|/)AGENTS\.md$' -or
    $_ -match '^package/dist/(provider-reasoning-policy(-route)?\.js|console-assets/console-provider-reasoning\.(js|css)(\.(br|gz))?)$'
  }

  if ($blocked) {
    throw "npm 包包含禁止分发内容：$($blocked -join ', ')"
  }

  # 防止增量构建重新带入已撤下的搜索资源或旧自动安装器。
  if ($entries | Where-Object { $_ -match '^package/dist/(runtime-skills/houhoukang-search(/|$)|bundled-codex-skills\.js$)' }) {
    throw "npm 包包含已移除的 Houhoukang Search 资源"
  }

  $unexpectedExecutables = $entries | Where-Object {
    $_ -match '\.exe$' -and
    $_ -notmatch '^package/dist/windows-launcher/windows-(x64|arm64)/rcoding-windows-launcher\.exe$'
  }
  if ($unexpectedExecutables) {
    throw "npm 包包含未授权的 Windows 可执行文件：$($unexpectedExecutables -join ', ')"
  }

  $required = @(
    '^package/dist/index\.js$',
    '^package/dist/cli\.js$',
    '^package/dist/retired-codex-skills\.js$',
    '^package/dist/model-reasoning-policy\.json$',
    '^package/dist/third-party-notices/OpenMausBot/LICENSE$',
    '^package/dist/third-party-notices/OpenMausBot/NOTICE$',
    '^package/dist/model-reasoning-policy-store\.js$',
    '^package/dist/model-reasoning-policy-route\.js$',
    '^package/dist/console-assets/console-model-reasoning\.js$',
    '^package/dist/console-assets/console-model-reasoning-data\.js$',
    '^package/dist/console-assets/console-model-reasoning\.css$',
    '^package/dist/console-assets/index\.html$',
    '^package/dist/console-assets/index\.html\.br$',
    '^package/dist/console-assets/index\.html\.gz$',
    '^package/dist/console-assets/vendor/marked-18\.0\.11\.mjs$',
    '^package/dist/console-assets/vendor/marked-18\.0\.11-LICENSE\.txt$',
    '^package/dist/console-assets/console-reply-preview-shell\.js$',
    '^package/dist/console-assets/vendor/code-reader-6\.0\.0\.mjs\.br$',
    '^package/dist/console-assets/vendor/code-reader-6\.0\.0\.mjs\.gz$',
    '^package/dist/windows-launcher/windows-x64/rcoding-windows-launcher\.exe$',
    '^package/dist/windows-launcher/windows-arm64/rcoding-windows-launcher\.exe$',
    '^package/package\.json$',
    '^package/README\.md$',
    '^package/LICENSE$'
  )

  foreach ($pattern in $required) {
    if (-not ($entries | Where-Object { $_ -match $pattern })) {
      throw "npm 包缺少必要内容：$pattern"
    }
  }
}

function Invoke-NpmPublish {
  param(
    [Parameter(Mandatory = $true)][string]$PackagePath,
    [Parameter(Mandatory = $true)][string]$Tag
  )

  $publishArgs = @("publish", $PackagePath, "--access", "public", "--tag", $Tag)
  $token = $env:NPM_TOKEN
  if ([string]::IsNullOrWhiteSpace($token)) {
    npm @publishArgs
    return
  }

  $temporaryNpmrc = Join-Path ([System.IO.Path]::GetTempPath()) ("rcoding-npm-" + [guid]::NewGuid().ToString() + ".npmrc")
  try {
    Set-Content -LiteralPath $temporaryNpmrc -Encoding ASCII -Value @(
      "registry=https://registry.npmjs.org/",
      "//registry.npmjs.org/:_authToken=$token"
    )
    npm @publishArgs --userconfig $temporaryNpmrc
  } finally {
    Remove-Item -LiteralPath $temporaryNpmrc -Force -ErrorAction SilentlyContinue
  }
}

Require-Command npm
Require-Command tar

New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

Push-Location $GatewayDir
try {
  npm ci
  $gatewayDist = Join-Path $GatewayDir "dist"
  if (Test-Path $gatewayDist) {
    Remove-Item -LiteralPath $gatewayDist -Recurse -Force
  }
  npm run build
  $packOutput = npm pack --pack-destination $DistDir
  if ($LASTEXITCODE -ne 0) {
    throw "npm pack 执行失败"
  }

  $packageName = ($packOutput | Select-Object -Last 1).Trim()
  $packagePath = Join-Path $DistDir $packageName
  Test-NpmPackage -PackagePath $packagePath

  $hash = Get-FileHash -Algorithm SHA256 -LiteralPath $packagePath
  Write-Host "npm 包已生成：$packagePath"
  Write-Host "SHA256 $($hash.Hash.ToLowerInvariant())"

  if ($Publish) {
    Invoke-NpmPublish -PackagePath $packagePath -Tag $Tag
    if ($LASTEXITCODE -ne 0) {
      throw "npm publish 执行失败"
    }
  }
} finally {
  Pop-Location
}
