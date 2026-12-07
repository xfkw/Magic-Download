# Magic Download — 卸载脚本
$ErrorActionPreference = 'SilentlyContinue'
$dest    = Join-Path $env:LOCALAPPDATA 'Magic Download'
$dataDir = Join-Path $env:APPDATA 'Magic Download'

Write-Host ''
Write-Host '  ======================================================' -ForegroundColor Cyan
Write-Host '      Magic Download   卸载程序' -ForegroundColor Cyan
Write-Host '  ======================================================' -ForegroundColor Cyan
Write-Host ''

$ans = Read-Host '  确定要卸载 Magic Download 吗？(Y/N)'
if ($ans -notmatch '^[Yy]') { Write-Host '  已取消。' -ForegroundColor Gray; Start-Sleep -Seconds 1; exit 0 }

$cleanUserData = Read-Host ('  是否同时删除配置、历史记录与 Cookie？(' + $dataDir + ') (Y/N，默认 N 保留)')

Write-Host '  正在关闭程序...' -ForegroundColor Yellow
Get-Process -Name 'Magic Download', '叮咚下载器' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 1200

# 删除快捷方式
foreach ($lnk in @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Magic Download.lnk'),
  (Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') 'Magic Download.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) '叮咚下载器.lnk'),
  (Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') '叮咚下载器.lnk')
)) { Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue }

# 删除卸载注册表项
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MagicDownload' -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DingDongDownloader' -Recurse -Force -ErrorAction SilentlyContinue

# 可选清理用户数据目录
if ($cleanUserData -match '^[Yy]') {
  foreach ($d in @($dataDir, (Join-Path $env:APPDATA '叮咚下载器'))) {
    if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

# 使用 PowerShell 后台进程延迟删除程序目录（原生 Unicode 路径支持）
$escapedDest = $dest.Replace("'", "''")
$escapedLegacy = (Join-Path $env:LOCALAPPDATA '叮咚下载器').Replace("'", "''")
$delCmd = "Start-Sleep -Seconds 2; foreach (`$d in @('$escapedDest', '$escapedLegacy')) { if (Test-Path -LiteralPath `$d) { Remove-Item -LiteralPath `$d -Recurse -Force -ErrorAction SilentlyContinue } }"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-WindowStyle', 'Hidden', '-Command', $delCmd) -WindowStyle Hidden

Write-Host '  ✓ 已卸载完成（已下载的视频与文件不会被删除）。' -ForegroundColor Green
Start-Sleep -Seconds 2
