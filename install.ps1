# Magic Download — 安装脚本（由 setup.bat 调用）
$ErrorActionPreference = 'Stop'
$OutputEncoding = [System.Text.Encoding]::UTF8

$src     = Join-Path $PSScriptRoot 'app'
$dest    = Join-Path $env:LOCALAPPDATA 'Magic Download'
$exeName = 'Magic Download.exe'
$appVer  = '1.41'
try {
  $pkgPath = Join-Path $src 'resources\app\package.json'
  if (Test-Path -LiteralPath $pkgPath) {
    $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($pkg.displayVersion) { $appVer = [string]$pkg.displayVersion }
    elseif ($pkg.version) { $appVer = [string]$pkg.version }
  }
} catch {}

function Line($c = 'Cyan') { Write-Host ('  ' + ('=' * 54)) -ForegroundColor $c }

Write-Host ''
Line
Write-Host ("      Magic Download 魔法下载器 v{0}   安装程序" -f $appVer) -ForegroundColor Cyan
Write-Host '      免费 · 多线程 · 视频下载工具' -ForegroundColor DarkGray
Line
Write-Host ''
Write-Host ('  安装位置：' + $dest) -ForegroundColor Gray
Write-Host ''

if (-not (Test-Path -LiteralPath $src)) {
  Write-Host '  [错误] 未找到程序文件（app 目录缺失）。' -ForegroundColor Red
  [void](Read-Host '  按回车键退出')
  exit 1
}

# 1) 结束正在运行的实例（含旧版升级残留进程），避免文件占用
$running = Get-Process -Name 'Magic Download', '叮咚下载器' -ErrorAction SilentlyContinue
if ($running) {
  Write-Host '  正在关闭已运行的 Magic Download...' -ForegroundColor Yellow
  $running | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 1500
  if (Get-Process -Name 'Magic Download', '叮咚下载器' -ErrorAction SilentlyContinue) {
    Write-Host ''
    Write-Host '  [提示] Magic Download 仍在运行（可能是以管理员身份启动的），自动关闭失败。' -ForegroundColor Red
    Write-Host '         请先手动结束它（任务管理器 → Magic Download.exe → 结束任务），再重新安装。' -ForegroundColor Red
    Write-Host ''
    [void](Read-Host '  已关闭？按回车继续安装（或按 Ctrl+C 取消）')
    Start-Sleep -Milliseconds 800
  }
}

# 1.5) 清理旧版 Chromium GPU / 着色器缓存（保留 settings.json / history.json / cookies 等用户数据）
foreach ($dirName in @('Magic Download', '叮咚下载器')) {
  $appDataDir = Join-Path $env:APPDATA $dirName
  if (Test-Path -LiteralPath $appDataDir) {
    foreach ($cacheDir in @('GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Code Cache')) {
      $targetCache = Join-Path $appDataDir $cacheDir
      if (Test-Path -LiteralPath $targetCache) {
        Remove-Item -LiteralPath $targetCache -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
}

# 2) 镜像复制程序文件（用户数据存放在 %APPDATA%\Magic Download，/MIR 可清理旧版残留）
if (-not (Test-Path -LiteralPath $dest)) { New-Item -ItemType Directory -Path $dest -Force | Out-Null }
Write-Host '  正在安装程序文件，请稍候...' -ForegroundColor Yellow
robocopy $src $dest /MIR /NFL /NDL /NJH /NJS /NC /NS /R:1 /W:1 | Out-Null
$rc = $LASTEXITCODE
if ($rc -ge 8) {
  Write-Host ('  [错误] 复制文件失败（robocopy 代码 ' + $rc + '）。') -ForegroundColor Red
  [void](Read-Host '  按回车键退出')
  exit 1
}

# 3) 安装卸载器，并清理旧版程序目录（如存在）
$uninstallPs = Join-Path $PSScriptRoot 'uninstall.ps1'
if (Test-Path -LiteralPath $uninstallPs) { Copy-Item -LiteralPath $uninstallPs -Destination (Join-Path $dest 'uninstall.ps1') -Force }
$uninstBatSrc = Join-Path $PSScriptRoot 'Uninstall-Magic-Download.bat'
$uninstBat    = Join-Path $dest 'Uninstall-Magic-Download.bat'
if (Test-Path -LiteralPath $uninstBatSrc) { Copy-Item -LiteralPath $uninstBatSrc -Destination $uninstBat -Force }
$legacyDest = Join-Path $env:LOCALAPPDATA '叮咚下载器'
if ((Test-Path -LiteralPath $legacyDest) -and ($legacyDest -ne $dest)) {
  Remove-Item -LiteralPath $legacyDest -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '  [提示] 已从旧安装目录迁移至 Magic Download。若之前加载过浏览器扩展，请在扩展管理页从新目录重新加载：' -ForegroundColor Cyan
  Write-Host ('         ' + (Join-Path $dest 'resources\app\browser-extension')) -ForegroundColor Gray
}

# 4) 创建快捷方式
$exePath = Join-Path $dest $exeName
$icoPath = Join-Path $dest 'app.ico'
if (-not (Test-Path -LiteralPath $icoPath)) {
  $altIco = Join-Path $dest 'resources\app\app.ico'
  if (Test-Path -LiteralPath $altIco) { $icoPath = $altIco }
}
$ws = New-Object -ComObject WScript.Shell

$desktopDir = [Environment]::GetFolderPath('Desktop')
$startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
foreach ($oldLnk in @((Join-Path $desktopDir '叮咚下载器.lnk'), (Join-Path $startMenuDir '叮咚下载器.lnk'))) {
  if (Test-Path -LiteralPath $oldLnk) { Remove-Item -LiteralPath $oldLnk -Force -ErrorAction SilentlyContinue }
}
$targets = @(
  (Join-Path $desktopDir 'Magic Download.lnk'),
  (Join-Path $startMenuDir 'Magic Download.lnk')
)
foreach ($lnkPath in $targets) {
  try {
    $lnk = $ws.CreateShortcut($lnkPath)
    $lnk.TargetPath       = $exePath
    $lnk.WorkingDirectory = $dest
    $lnk.IconLocation     = $(if (Test-Path -LiteralPath $icoPath) { $icoPath + ',0' } else { $exePath + ',0' })
    $lnk.Description      = 'Magic Download 魔法下载器 - 免费多线程视频下载工具'
    $lnk.Save()
  } catch {
    Write-Host ('  [警告] 创建快捷方式失败：' + $lnkPath) -ForegroundColor DarkYellow
  }
}

# 4.5) 刷新 Windows 图标缓存，使桌面和开始菜单立即生效
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ShellIconRefresh {
  [DllImport("shell32.dll")]
  public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
'@ -ErrorAction SilentlyContinue
  [ShellIconRefresh]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
} catch { }

# 5) 写入卸载注册表项（并移除旧版卸载注册表项）
try {
  Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DingDongDownloader' -Recurse -Force -ErrorAction SilentlyContinue
  $reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MagicDownload'
  New-Item -Path $reg -Force | Out-Null
  Set-ItemProperty -Path $reg -Name 'DisplayName'     -Value 'Magic Download (魔法下载器)'
  Set-ItemProperty -Path $reg -Name 'DisplayVersion'  -Value $appVer
  Set-ItemProperty -Path $reg -Name 'Publisher'       -Value 'Magic Download'
  Set-ItemProperty -Path $reg -Name 'InstallLocation' -Value $dest
  Set-ItemProperty -Path $reg -Name 'UninstallString' -Value ('"' + $uninstBat + '"')
  Set-ItemProperty -Path $reg -Name 'NoModify'        -Value 1 -Type DWord
  Set-ItemProperty -Path $reg -Name 'NoRepair'        -Value 1 -Type DWord
} catch { }

Write-Host ''
Write-Host '  ✓ 安装完成！' -ForegroundColor Green
Write-Host '    · 桌面快捷方式：Magic Download' -ForegroundColor Gray
Write-Host '    · 开始菜单：Magic Download' -ForegroundColor Gray
Write-Host ('    · 配置与历史目录：' + (Join-Path $env:APPDATA 'Magic Download')) -ForegroundColor Gray
Write-Host ''
Write-Host '  正在启动...' -ForegroundColor Cyan
Write-Host ''

try {
  $env:ELECTRON_RUN_AS_NODE = $null
  Start-Process -FilePath $exePath -WorkingDirectory $dest
} catch {
  Write-Host '  [警告] 自动启动失败，请手动双击桌面图标。' -ForegroundColor DarkYellow
}
Start-Sleep -Seconds 2
