# 自动递增版本号（每次 +0.01，如 1.40 -> 1.41 -> 1.42）
param([string]$SetVersion = '')
$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
$appDir  = Join-Path $rootDir 'app\resources\app'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function ReadUtf8([string]$path) {
  return [System.IO.File]::ReadAllText($path, $utf8NoBom)
}
function WriteUtf8([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, $utf8NoBom)
}

$pkgPath = Join-Path $appDir 'package.json'
$pkg = (ReadUtf8 $pkgPath) | ConvertFrom-Json

# 1) 解析当前百分位整数，确保无浮点精度误差
$curDisplay = if ($pkg.displayVersion) { [string]$pkg.displayVersion } else { [string]$pkg.version }
if ($pkg.displayVersion -and ($curDisplay -match '^(\d+)\.(\d{2})$')) {
  $curHundredths = ([int]$Matches[1]) * 100 + ([int]$Matches[2])
} elseif ($curDisplay -match '^(\d+)\.(\d+)(?:\.(\d+))?$') {
  $maj = [int]$Matches[1]; $min = [int]$Matches[2]; $pat = if ($Matches[3]) { [int]$Matches[3] } else { 0 }
  if ($min -lt 10 -and $pat -eq 0) { $curHundredths = $maj * 100 + $min * 10 }
  else { $curHundredths = $maj * 100 + $min }
} else {
  throw "无法解析当前版本号：$curDisplay"
}
$oldTag = 'v' + ([string]::Format([System.Globalization.CultureInfo]::InvariantCulture, '{0:0.00}', ($curHundredths / 100.0)))

if ($SetVersion) {
  if ($SetVersion -match '^v?(\d+)\.(\d{2})$') {
    $nextHundredths = ([int]$Matches[1]) * 100 + ([int]$Matches[2])
  } else {
    throw "SetVersion 格式应为 X.XX（例如 1.42），实际为：$SetVersion"
  }
} else {
  $nextHundredths = $curHundredths + 1
}

$nextDisplay = [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, '{0:0.00}', ($nextHundredths / 100.0))
$nextMaj = [int][Math]::Floor($nextHundredths / 100)
$nextMin = $nextHundredths % 100
$nextSemver = "$nextMaj.$nextMin.0"
$nextMv3    = "$nextMaj.$nextMin"
$nextTag    = "v$nextDisplay"

# 2) 更新 package.json
$pkgRaw = ReadUtf8 $pkgPath
$pkgRaw = [regex]::Replace($pkgRaw, '"version":\s*"[^"]+"', "`"version`": `"$nextSemver`"", 1)
if ($pkgRaw -match '"displayVersion":') {
  $pkgRaw = [regex]::Replace($pkgRaw, '"displayVersion":\s*"[^"]+"', "`"displayVersion`": `"$nextDisplay`"", 1)
} else {
  $pkgRaw = [regex]::Replace($pkgRaw, '(\s*"version":\s*"[^"]+",)', "`$1`r`n  `"displayVersion`": `"$nextDisplay`",", 1)
}
WriteUtf8 $pkgPath $pkgRaw

# 3) 更新 browser-extension/manifest.json
$manPath = Join-Path $appDir 'browser-extension\manifest.json'
$manRaw = ReadUtf8 $manPath
$manRaw = [regex]::Replace($manRaw, '"version":\s*"[^"]+"', "`"version`": `"$nextMv3`"", 1)
WriteUtf8 $manPath $manRaw

# 4) 更新 public/app-meta.js
$metaPath = Join-Path $appDir 'public\app-meta.js'
$metaRaw = ReadUtf8 $metaPath
$metaRaw = [regex]::Replace($metaRaw, "version:\s*'[^']+'", "version: '$nextTag'", 1)
$metaRaw = [regex]::Replace($metaRaw, "versionRaw:\s*'[^']+'", "versionRaw: '$nextDisplay'", 1)
WriteUtf8 $metaPath $metaRaw

# 5) 更新 public/app.js 中的 fallback 版本号
$appJsPath = Join-Path $appDir 'public\app.js'
$appJsRaw = ReadUtf8 $appJsPath
$appJsRaw = [regex]::Replace($appJsRaw, "(const APP_META = window\.ddAppMeta \|\| \{\s*appName:\s*'[^']+',\s*version:\s*)'[^']+'", "`$1'$nextTag'", 1)
WriteUtf8 $appJsPath $appJsRaw

# 6) 更新 public/index.html 中的默认徽章与扩展提示
$htmlPath = Join-Path $appDir 'public\index.html'
$htmlRaw = ReadUtf8 $htmlPath
$htmlRaw = [regex]::Replace($htmlRaw, '(<span id="brandVerBadge" class="ver-badge">)v\d+\.\d+(?:\.\d+)?(</span>)', "`$1$nextTag`$2", 1)
$htmlRaw = [regex]::Replace($htmlRaw, '(Magic Download 魔法下载器助手 )v\d+\.\d+(?:\.\d+)?', "`$1$nextTag", 1)
WriteUtf8 $htmlPath $htmlRaw

# 7) 更新 public/i18n.js 四语扩展提示版本号
$i18nPath = Join-Path $appDir 'public\i18n.js'
$i18nRaw = ReadUtf8 $i18nPath
$i18nRaw = [regex]::Replace($i18nRaw, '(Magic Download (?:魔法下载器助手|Helper|도우미|ヘルパー) )v\d+\.\d+(?:\.\d+)?', "`$1$nextTag")
WriteUtf8 $i18nPath $i18nRaw

# 8) 更新 README.md
$readmePath = Join-Path $appDir 'README.md'
if (Test-Path -LiteralPath $readmePath) {
  $readmeRaw = ReadUtf8 $readmePath
  $readmeRaw = [regex]::Replace($readmeRaw, '^(# Magic Download )v\d+\.\d+(?:\.\d+)?', "`$1$nextTag", [System.Text.RegularExpressions.RegexOptions]::Multiline)
  $readmeRaw = [regex]::Replace($readmeRaw, 'Magic-Download-安装包-v\d+\.\d+(?:\.\d+)?\.exe', "Magic-Download-安装包-$nextTag.exe")
  WriteUtf8 $readmePath $readmeRaw
}

Write-Output "VERSION_BUMPED: $oldTag -> $nextTag (semver=$nextSemver, mv3=$nextMv3)"
