<#
.SYNOPSIS
    发包到 npm（Windows 一键版）。

.DESCRIPTION
    这个包装器存在是因为踩过一个坑：

      & 'E:\deepseek harness\DeepSeek Harness.exe' scripts/publish.mjs --yes
      → 报一堆 GPU/cache 的错，脚本根本没跑

    原因：DeepSeek Harness.exe 是 **Electron**，必须设 ELECTRON_RUN_AS_NODE=1
    才当 node 跑。不设的话它会开 GUI 窗口，把命令行参数当 Chromium 的参数，
    脚本压根没执行。

    这个脚本把那一步封死，你不用记。

.PARAMETER Yes
    真发。不给就是干跑（只检查，不发）。

.EXAMPLE
    .\publish.ps1                 干跑
    .\publish.ps1 -Yes            真发

.NOTES
    认证：$env:NPM_TOKEN = "npm_xxx"（推荐，token 不落盘）
          或写进 .npmrc：//registry.npmjs.org/:_authToken=npm_xxx
#>
[CmdletBinding()]
param(
    [switch]$Yes,
    [string]$Tag
)

$ErrorActionPreference = 'Stop'

# ---- 找 node ----
#
# ⚠ 优先用**宿主自带的 node.exe**（dsh-runtimes/.../node/bin/node.exe），
#   而不是 DeepSeek Harness.exe —— 前者就是纯 node，不会开 GUI 窗口；
#   后者是 Electron，不设 ELECTRON_RUN_AS_NODE 就会报一堆 GPU/cache 的错
#   （脚本压根不执行）。两条路都行，但前者更干净。
$node = $null

$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$hostNode = Join-Path $dshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
if (Test-Path $hostNode) { $node = $hostNode }

# 独立装的 Node.js 也行（有真 npm，更稳）
if (-not $node) {
    $onPath = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($onPath) { $node = $onPath.Source }
}

if (-not $node) {
    Write-Host '[x] 找不到 node。' -ForegroundColor Red
    Write-Host "    宿主自带：$hostNode"
    Write-Host '    或者装一个：https://nodejs.org/'
    exit 1
}

# ---- 万一用的是 Electron，得告诉它「当 node 跑」----
# （宿主自带 node 时这一步是多余的，但设了也无害）
if ((Split-Path $node -Leaf) -eq 'DeepSeek Harness.exe') {
    $env:ELECTRON_RUN_AS_NODE = '1'
}

$script = Join-Path $PSScriptRoot 'scripts\publish.mjs'
if (-not (Test-Path $script)) {
    Write-Host "[x] 找不到 $script" -ForegroundColor Red
    exit 1
}

Write-Host "[i] node: $node"
if ($env:ELECTRON_RUN_AS_NODE) { Write-Host '[i] ELECTRON_RUN_AS_NODE=1（已设）' }
Write-Host "[i] 目录: $PSScriptRoot"
Write-Host ''

$argv = @($script)
if ($Yes) { $argv += '--yes' }
if ($Tag) { $argv += @('--tag', $Tag) }

& $node @argv
exit $LASTEXITCODE
