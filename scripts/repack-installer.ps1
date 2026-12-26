# 使用 Inno Setup 6 编译标准 Windows GUI 安装向导程序：Magic-Download-Windows-v<version>-Setup.exe
param([switch]$Bump)
$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
if ($Bump) {
  & (Join-Path $PSScriptRoot 'bump-version.ps1')
  if ($LASTEXITCODE -ne 0) { throw "版本号递增失败，退出码：$LASTEXITCODE" }
}

$appVer = '1.54'
$pkgPath = Join-Path $rootDir 'app\resources\app\package.json'
if (Test-Path -LiteralPath $pkgPath) {
  $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.displayVersion) { $appVer = [string]$pkg.displayVersion }
  elseif ($pkg.version) { $appVer = [string]$pkg.version }
}

# Locate Inno Setup 6 compiler (ISCC.exe)
$iscc = @(
  (Get-Command 'iscc' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
  'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
  'C:\Program Files\Inno Setup 6\ISCC.exe'
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if (-not $iscc) {
  throw '未找到 Inno Setup 6 (ISCC.exe)。请先执行：winget install --id JRSoftware.InnoSetup -e'
}

$issPath = Join-Path $PSScriptRoot 'installer.iss'
if (-not (Test-Path -LiteralPath $issPath)) {
  throw "缺少安装脚本：$issPath"
}

$appSrc = Join-Path $rootDir 'app'
if (-not (Test-Path -LiteralPath (Join-Path $appSrc 'Magic Download.exe'))) {
  throw "未找到 Magic Download.exe：$appSrc"
}

$zhIslPath = Join-Path $PSScriptRoot 'ChineseSimplified.isl'
$useZh = if (Test-Path -LiteralPath $zhIslPath) { 1 } else { 0 }

$outDir = 'E:\ai作品'
$baseName = "Magic-Download-Windows-v$appVer-Setup"
$outExe = Join-Path $outDir "$baseName.exe"
$compatExe = Join-Path $outDir "Magic-Download-安装包-v$appVer.exe"

# Use an ASCII NTFS junction for OutputDir and AppSourceDir to avoid any ISCC Unicode path issues
$jSrc = Join-Path $env:TEMP 'magic-dl-inno-src'
$jOut = Join-Path $env:TEMP 'magic-dl-inno-out'
if (Test-Path -LiteralPath $jSrc) { cmd /c rmdir "$jSrc" | Out-Null }
if (Test-Path -LiteralPath $jOut) { cmd /c rmdir "$jOut" | Out-Null }
cmd /c mklink /J "$jSrc" "$appSrc" | Out-Null
cmd /c mklink /J "$jOut" "$outDir" | Out-Null

try {
  Write-Host ("使用 Inno Setup 编译标准安装程序 v{0} (中文语言包={1})..." -f $appVer, $useZh) -ForegroundColor Cyan
  & $iscc "/DAppVersion=$appVer" "/DAppSourceDir=$jSrc" "/DOutputDir=$jOut" "/DOutputBaseFilename=$baseName" "/DUseChineseIsl=$useZh" "$issPath"
  if ($LASTEXITCODE -ne 0) {
    throw "ISCC.exe 编译失败，退出码：$LASTEXITCODE"
  }
} finally {
  if (Test-Path -LiteralPath $jSrc) { cmd /c rmdir "$jSrc" | Out-Null }
  if (Test-Path -LiteralPath $jOut) { cmd /c rmdir "$jOut" | Out-Null }
}

if (-not (Test-Path -LiteralPath $outExe)) {
  throw "未生成预期的安装包：$outExe"
}

Copy-Item -LiteralPath $outExe -Destination $compatExe -Force
$info = Get-Item -LiteralPath $outExe
Write-Host ("生成标准 Windows 安装程序成功：{0} ({1:N2} MB)" -f $outExe, ($info.Length / 1MB)) -ForegroundColor Green
