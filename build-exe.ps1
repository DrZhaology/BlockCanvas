# =========================================================
# BlockCanvas - one-click build (green portable folder)
#   ⚠ 本文件必须保存为「UTF-8 带 BOM」：Windows PowerShell 5.1 对无 BOM 的文件按 ANSI(GBK) 解码，
#     下面的中文会变成乱码、连字符串引号都被截断，报一堆莫名语法错误（踩过一次）。改完确认 BOM 还在。
#   Usage:  powershell -ExecutionPolicy Bypass -File build-exe.ps1
#   Output:
#     dist\win-unpacked\                 the runnable app folder (run BlockCanvas.exe)
#     dist\BlockCanvas-<version>-win64.zip   the whole folder zipped (unzip & run)
#   注：所有产物只留在 dist\，不再往 E:\Develop\ 复制一份（v0.4.4 起）。
#   Version:
#     版本号只有一个来源 —— 根目录 version.json（改它就等于改版本）。
#     本脚本第 0 步会调 tools/sync-version.mjs 把它同步进 package.json，
#     安装包元数据 / 应用内「关于」/ 更新中心都读 package.json，所以不会对不上。
#   Notes:
#     - Portable: no install, no AppData.
#     - data/extensions/ inside zip provides built-in plugins & templates.
#     - Native processes (electron-builder) required -> run in a NORMAL terminal.
# =========================================================
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# native 命令（pnpm / node / electron-builder）失败时 PowerShell 不会自己抛错，这里统一检查
function Assert-LastExit([string]$step) {
  if ($LASTEXITCODE -ne 0) { throw "[$step] 失败（exit $LASTEXITCODE），已中止打包。" }
}

Write-Host '[0/5] sync version from version.json...' -ForegroundColor Cyan
node tools/sync-version.mjs
Assert-LastExit 'sync-version'
$ver = (node -p "require('./version.json').version").Trim()
$stage = (node -p "require('./version.json').stage || ''").Trim()
$appDir = Join-Path $root 'dist\win-unpacked'
$zipName = "BlockCanvas-$ver-win64.zip"
$zipPath = Join-Path $root "dist\$zipName"
Write-Host ("      version = {0}{1}" -f $ver, $(if ($stage) { "  ($stage)" } else { '' })) -ForegroundColor DarkGray

Write-Host '[1/5] install deps...' -ForegroundColor Cyan
pnpm install
Assert-LastExit 'pnpm install'

Write-Host '[2/5] build app (main/preload/renderer)...' -ForegroundColor Cyan
pnpm build
Assert-LastExit 'pnpm build'

# electron-builder 打包时要下载 winCodeSign / nsis 等工具；GitHub 直连在本机经常超时
# （表现为 `Timeout awaiting \"request\" for 600000ms` → 打包直接失败）。
# 用 npmmirror 的二进制镜像；已经手动设置过就尊重用户的设置。
if (-not $env:ELECTRON_BUILDER_BINARIES_MIRROR) {
  $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
  Write-Host ('      builder binaries mirror: ' + $env:ELECTRON_BUILDER_BINARIES_MIRROR) -ForegroundColor DarkGray
}

Write-Host '[3/5] package app folder (dir target)...' -ForegroundColor Cyan
pnpm exec electron-builder --win dir --publish never
Assert-LastExit 'electron-builder'

if (-not (Test-Path (Join-Path $appDir 'BlockCanvas.exe'))) {
  throw "[3/5] 没有生成 $appDir\BlockCanvas.exe，打包失败。"
}

Write-Host '[3.5/5] copy LICENSE next to the exe...' -ForegroundColor Cyan
$lic = Join-Path $root 'LICENSE'
if (Test-Path $lic) { Copy-Item -Force $lic (Join-Path $appDir 'LICENSE.txt') }

Write-Host '[4/5] copy data/extensions/ from source into app dir...' -ForegroundColor Cyan
$srcExt = Join-Path $root 'data\extensions'
if (Test-Path $srcExt) {
  $dstExtDir = Join-Path $appDir 'data'
  if (-not (Test-Path $dstExtDir)) { New-Item -ItemType Directory -Path $dstExtDir -Force | Out-Null }
  Copy-Item -Recurse -Force $srcExt (Join-Path $dstExtDir 'extensions')
} else {
  Write-Host '      (no data/extensions/ in source tree, skipped)' -ForegroundColor DarkYellow
}

Write-Host '[5/5] compress to zip...' -ForegroundColor Cyan
Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
# ⚠ v0.4.7 第 5 批（用户要求，改回"不套一层"）：
#   「你直接内部直接放所有的文件，不要套一层 BlockCanvas 了。」
#
#   历史：v0.4.5 第十六批曾经改成"压一个 BlockCanvas/ 目录"，好处是解压出来目录名固定；
#   代价是多一层 BlockCanvas\，用户双击进去才看到 exe。现在改成**只压目录内容**：
#   解压到哪个文件夹由用户决定（例如 BlockCanvas-0.4.7-win64），exe 就在第一层。
#
#   更新流程不受影响：`findExtractRoot()` 本来就"兼容 zip 内有/没有顶层目录"，
#   而更新收尾会把程序文件夹改名成固定的 `BlockCanvas`（见 canonicalFolderName）。
$stageRoot = Join-Path $root 'dist\.zip-stage'
$stageApp = Join-Path $stageRoot 'BlockCanvas'
if (Test-Path $stageRoot) { Remove-Item $stageRoot -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Path $stageApp -Force | Out-Null
Copy-Item -Path (Join-Path $appDir '*') -Destination $stageApp -Recurse -Force

# ⚠ v0.4.6：**必须清掉调试日志再压缩**。
#   electron 跑起来时会在 exe 同目录写 debug.log（自动更新/主进程日志的副产物），
#   build 阶段只要启动过一次就会留下 —— 它会混进发布包里（用户解压后莫名其妙多一个文件）。
#   放在 Copy 之后、Compress 之前：直接清暂存目录，不动 dist\win-unpacked（那个还要留着调试）。
Get-ChildItem -Path $stageApp -Filter 'debug.log' -Recurse -Force -ErrorAction SilentlyContinue |
  ForEach-Object {
    Write-Host ("      scrub " + $_.Name) -ForegroundColor DarkGray
    Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
  }

# 压"目录内容"（`\*`）：zip 里第一层就是 BlockCanvas.exe / resources / data
Compress-Archive -Path (Join-Path $stageApp '*') -DestinationPath $zipPath
Remove-Item $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Test-Path $zipPath)) { throw "[5/5] 压缩失败：$zipPath 不存在。" }

Write-Host ''
Write-Host ("done -> " + $zipPath) -ForegroundColor Green
Write-Host ("      version {0} · {1:N1} MB" -f $ver, ((Get-Item $zipPath).Length / 1MB)) -ForegroundColor Green
Write-Host '      产物只落在 dist\（win-unpacked 文件夹 + zip），不再往别的目录复制。' -ForegroundColor DarkGray
Write-Host '      发布提醒：main 上留一个 v<版本> 提交（或 tag），远程 Release 由你手动发。' -ForegroundColor DarkGray
