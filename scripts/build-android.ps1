$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Android = Join-Path $Root 'android'
$Assets = Join-Path $Android 'app\src\main\assets\www'
$Dist = Join-Path $Root 'dist'
$Release = Join-Path $Root 'release'

Write-Host '[1/4] Building the Vite dashboard as static assets...'
Push-Location $Root
try {
    npm run build:static
} finally { Pop-Location }

Write-Host '[2/4] Copying static dashboard into Android assets...'
$WebRoot = Join-Path $Dist 'public'
if (!(Test-Path (Join-Path $WebRoot 'index.html'))) { throw 'Vite build did not produce dist/public/index.html' }
if (Test-Path $Assets) { Remove-Item $Assets -Recurse -Force }
New-Item -ItemType Directory -Path $Assets -Force | Out-Null
Copy-Item (Join-Path $WebRoot '*') $Assets -Recurse -Force

Write-Host '[3/4] Building ARMv7 debug APK, signed release APK, and release AAB (GeckoView bundled)...'
Push-Location $Android
try { gradle assembleDebug assembleRelease bundleRelease } finally { Pop-Location }

$DebugApk = Join-Path $Android 'app\build\outputs\apk\debug\app-debug.apk'
$ReleaseApk = Join-Path $Android 'app\build\outputs\apk\release\app-release.apk'
$ReleaseAab = Join-Path $Android 'app\build\outputs\bundle\release\app-release.aab'
foreach ($Path in @($DebugApk, $ReleaseApk, $ReleaseAab)) {
    if (!(Test-Path $Path)) { throw "Build output missing: $Path" }
}

Write-Host '[4/4] Copying artifacts to release/ with fixed names...'
New-Item -ItemType Directory -Path $Release -Force | Out-Null
Copy-Item $DebugApk (Join-Path $Release 'CarDeck-debug.apk') -Force
Copy-Item $ReleaseApk (Join-Path $Release 'CarDeck.apk') -Force
Copy-Item $ReleaseAab (Join-Path $Release 'CarDeck.aab') -Force

Write-Host "Release APK:  $(Join-Path $Release 'CarDeck.apk')"
Write-Host "Debug APK:    $(Join-Path $Release 'CarDeck-debug.apk')"
Write-Host "Release AAB:  $(Join-Path $Release 'CarDeck.aab')"
