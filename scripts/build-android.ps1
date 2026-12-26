$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Android = Join-Path $Root 'android'
$Assets = Join-Path $Android 'app\src\main\assets\www'
$Dist = Join-Path $Root 'dist'

Write-Host '[1/3] Building the existing Vite dashboard as static assets...'
Push-Location $Root
try {
    npm run build:static
} finally { Pop-Location }

Write-Host '[2/3] Copying static dashboard into Android WebView assets...'
$WebRoot = Join-Path $Dist 'public'
if (!(Test-Path (Join-Path $WebRoot 'index.html'))) { throw 'Vite build did not produce dist/public/index.html' }
if (Test-Path $Assets) { Remove-Item $Assets -Recurse -Force }
New-Item -ItemType Directory -Path $Assets -Force | Out-Null
Copy-Item (Join-Path $WebRoot '*') $Assets -Recurse -Force

Write-Host '[3/3] Building ARMv7 APK...'
Push-Location $Android
try { gradle assembleDebug } finally { Pop-Location }
$Apk = Join-Path $Android 'app\build\outputs\apk\debug\app-debug.apk'
if (!(Test-Path $Apk)) { throw "APK output missing: $Apk" }
Write-Host "APK created: $Apk"

