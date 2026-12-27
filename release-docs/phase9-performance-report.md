# Phase 9 — Performance and Stability Report

Date: 2026-12-27

Important: all measurements in this report are from the **x86_64 API 34 emulator** with software rendering (Pixel 6 AVD). They are not TS7 hardware measurements. Physical TS7 performance is pending.

## 1. Artifact Sizes

| Artifact | Bytes | Approximate size |
|---|---:|---:|
| `release/CarDeck.apk` (signed release, ARMv7) | 169,913,407 | 169.9 MB |
| `release/CarDeck-debug.apk` (debug, ARMv7) | 171,661,975 | 171.7 MB |
| `release/CarDeck.aab` (release bundle, ARMv7) | 102,400,582 | 102.4 MB |
| x86_64 debug APK used on emulator | 232,673,268 | 232.7 MB |

Engine payload in the release APK:

- `lib/armeabi-v7a/libxul.so`: 119,119,664 bytes
- `assets/omni.ja`: 15,636,976 bytes
- Other Gecko native libraries: about 20 MB total
- App code/resources and `androidx`/Kotlin/Media3 dependencies: the remainder

Native libraries are stored uncompressed in the APK (`extractNativeLibs=false`). Installed size on the TS7 will be approximately the APK size plus app data and optimized code. Exact installed size must be measured on the TS7.

APK size is not a constraint for Phase 9.

## 2. Browser Startup Time

Measured with `SystemClock.elapsedRealtime()` in `KittaBrowser` logcat messages on the emulator:

| Run | Runtime init | First page load finished | First contentful paint |
|---|---:|---:|---:|
| Fresh launch 1 (Google homepage) | 202 ms | 3,727 ms | 5,967 ms |
| Reopen after force-stop (2 restored tabs, Example Domain active) | 153 ms | 2,709 ms | 4,649 ms |
| Fresh after reinstall (restored error tab) | 175 ms | 3,813 ms | — (load error) |
| Final build smoke run under emulator load | 178 ms | 4,697 ms | 13,202 ms |

Notes:

- "Runtime init" is GeckoView runtime creation and warm-up.
- "First page load finished" is the first `onPageStop` after the first page request.
- "First contentful paint" is GeckoView's first contentful paint event.
- The final smoke run had heavy software-rendering load and slow synthetic input. The app showed a non-responsive dialog during that run. The earlier runs completed without app ANR dialogs.

TS7 startup time is not measured.

## 3. Memory and Processes

Measured on emulator with 3 tabs open (`dumpsys meminfo com.kitta.cardeck`):

- Processes: 5 for the app
  - Main app process `com.kitta.cardeck`
  - Crash helper process
  - GPU process
  - 2 sandboxed content processes (`com.kitta.cardeck:sandboxed_tab_*`)
- Total PSS: 231,039 KB (about 226 MB)
- Total RSS: 344,504 KB
- Total swap PSS: 45,813 KB
- App summary for the main process: Java Heap 8,420 KB PSS; Native Heap 14,592 KB; Code 29,024 KB; Graphics 0 KB; Private Other 90,112 KB; System 86,495 KB.

Notes:

- Fission is disabled to keep content process count lower. Observed content processes: 2 with 3 tabs.
- Active tab only is set active. Inactive tabs call `session.setActive(false)` and suspend media.
- Maximum tabs: 8.
- Memory behavior on the 2 GB TS7 is **not measured**. The TS7 uses 32-bit ARMv7, a different CPU architecture and likely different memory behavior. Measure with `dumpsys meminfo` in the TS7 shell after install.

## 4. Stability Tests on Emulator

| Area | Observed result |
|---|---|
| Multiple tabs (3 open) | Worked. Create, switch, close, restore. |
| Heavy webpages | Google homepage, Google search results, DuckDuckGo results, NeverSSL loaded. DuckDuckGo rendered a full results page. |
| Renderer crash/stop | Killed a sandboxed content process with `kill -9`. `onKill` fired for both affected tabs. New content process started. Active page reloaded and rendered. |
| App switching | Home key and relaunch worked. Dashboard resumed. |
| Browser reopening | Activity closed and reopened; tabs restored from SharedPreferences; reload worked. |
| Low-memory behavior | Not tested on TS7. Emulator has different memory. Low-memory detection is enabled in GeckoView settings. |
| Long browsing sessions | Not tested. |
| Reboot and restoration | Force-stop/relaunch restoration passed. Full reboot restoration on TS7 is pending. |

## 5. Error Handling Behavior

- Certificate errors: terminal error screen with Retry. Retry reloads the same URL and fails again. No bypass.
- Address/DNS error: error screen with Retry; clears on next valid navigation.
- Internal GeckoView error page events do not replace the native error screen.
- Renderer stop/crash: automatic reload of the affected tabs with toast "The page stopped. Reloading."

## 6. RAM and Size Risks for TS7

- GeckoView is larger and heavier than System WebView. The TS7 has about 2 GB RAM and a 32-bit quad-core CPU.
- Browser startup may be slower than the emulator numbers because of the slower CPU and storage.
- If memory pressure appears on TS7, options are:
  - Lower the maximum tab count (currently 8).
  - Close inactive tab sessions.
  - Keep Fission disabled.
  - Use the low-memory detection setting already enabled.

No performance speedup is claimed. Do not treat emulator numbers as TS7 results.
