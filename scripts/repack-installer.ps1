# 重新打包单文件自解压安装包：Magic-Download-安装包-v<version>.exe
param([switch]$Bump)
$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
if ($Bump) {
  & (Join-Path $PSScriptRoot 'bump-version.ps1')
  if ($LASTEXITCODE -ne 0) { throw "版本号递增失败，退出码：$LASTEXITCODE" }
}

$appVer = '1.41'
$pkgPath = Join-Path $rootDir 'app\resources\app\package.json'
if (Test-Path -LiteralPath $pkgPath) {
  $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.displayVersion) { $appVer = [string]$pkg.displayVersion }
  elseif ($pkg.version) { $appVer = [string]$pkg.version }
}

$sfxCache = Join-Path $PSScriptRoot '7zS.sfx'
$origExe = 'E:\ai作品\叮咚下载器-安装包.exe'
$prevExe = 'E:\ai作品\叮咚下载器-安装包-v1.3.exe'
$outExe  = "E:\ai作品\Magic-Download-安装包-v$appVer.exe"
$tmpDir  = Join-Path $env:TEMP ('dd_repack_' + [guid]::NewGuid().ToString('N').Substring(0, 8))

$sfxSource = @($sfxCache, $origExe, $prevExe, $outExe) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $sfxSource) {
  throw "未找到 7zS.sfx 引导头或已有安装包以提取引导头"
}

New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
try {
  # 1) 提取并缓存 7zS.sfx 二进制头（从文件开头到 ';!@Install@!' 之前；若是纯 stub 则直接读取）
  if ($sfxSource -eq $sfxCache) {
    $sfxStub = [System.IO.File]::ReadAllBytes($sfxCache)
  } else {
    $origBytes = [System.IO.File]::ReadAllBytes($sfxSource)
    $marker = [System.Text.Encoding]::ASCII.GetBytes(';!@Install@!')
    $sfxEnd = -1
    for ($i = 0; $i -le ($origBytes.Length - $marker.Length); $i++) {
      $matched = $true
      for ($j = 0; $j -lt $marker.Length; $j++) {
        if ($origBytes[$i + $j] -ne $marker[$j]) { $matched = $false; break }
      }
      if ($matched) { $sfxEnd = $i; break }
    }
    if ($sfxEnd -le 0) {
      throw '无法在安装包中定位 7zS.sfx 头部结束标记'
    }
    $sfxStub = New-Object byte[] $sfxEnd
    [Array]::Copy($origBytes, 0, $sfxStub, 0, $sfxEnd)
    [System.IO.File]::WriteAllBytes($sfxCache, $sfxStub)
  }
  Write-Host ("提取 7zS.sfx 头部成功：{0} 字节" -f $sfxStub.Length) -ForegroundColor Cyan

  # 2) 生成 UTF-8 SFX 配置
  $sfxConfigText = @(
    ';!@Install@!UTF-8!'
    "Title=`"Magic Download v$appVer`""
    "BeginPrompt=`"是否安装「Magic Download 魔法下载器 v$appVer」？安装完成后会在桌面和开始菜单创建快捷方式。`""
    'Progress="yes"'
    'RunProgram="setup.bat"'
    ';!@InstallEnd@!'
    ''
  ) -join "`r`n"
  $sfxConfigBytes = [System.Text.Encoding]::UTF8.GetBytes($sfxConfigText)

  # 3) 使用系统 tar.exe (bsdtar) 打包 payload.7z
  $payload7z = Join-Path $tmpDir 'payload.7z'
  $items = @('app', 'setup.bat', 'install.ps1', 'uninstall.ps1', 'Uninstall-Magic-Download.bat')
  foreach ($it in $items) {
    if (-not (Test-Path -LiteralPath (Join-Path $rootDir $it))) {
      throw "缺少打包项：$it"
    }
  }
  Write-Host '正在压缩生成 7z 载荷，请稍候...' -ForegroundColor Yellow
  & tar.exe -a -cf $payload7z -C $rootDir @items
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $payload7z)) {
    throw "tar.exe 压缩失败，退出码：$LASTEXITCODE"
  }
  $payloadInfo = Get-Item -LiteralPath $payload7z
  Write-Host ("压缩完成：{0:N2} MB" -f ($payloadInfo.Length / 1MB)) -ForegroundColor Cyan

  # 4) 拼接生成单文件 exe
  $outStream = [System.IO.File]::Create($outExe)
  try {
    $outStream.Write($sfxStub, 0, $sfxStub.Length)
    $outStream.Write($sfxConfigBytes, 0, $sfxConfigBytes.Length)
    $inStream = [System.IO.File]::OpenRead($payload7z)
    try {
      $inStream.CopyTo($outStream)
    } finally {
      $inStream.Dispose()
    }
  } finally {
    $outStream.Dispose()
  }

  $outInfo = Get-Item -LiteralPath $outExe
  Write-Host ("生成安装包成功：{0} ({1:N2} MB)" -f $outExe, ($outInfo.Length / 1MB)) -ForegroundColor Green
} finally {
  Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
}
