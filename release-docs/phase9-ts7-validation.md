# Phase 9 — Physical TS7 Validation Report

Date: 2026-12-27
Status: **PENDING — physical TS7 validation not completed.**

No physical TS7 Topway head unit was available during this build. No TS7 hardware verification was performed. Emulator results are listed separately and are **not** hardware verification.

Install target for validation:

- File: `release/CarDeck.apk`
- Package: `com.kitta.cardeck`
- Version: 1.1.0 (versionCode 2)
- ABI: `armeabi-v7a`
- Signed release APK

## 1. Required TS7 Checks

Mark each item only after testing on the physical TS7 with `release/CarDeck.apk`.

| # | Check | TS7 status | Emulator observation (not TS7) |
|---:|---|---|---|
| 1 | Installation of `release/CarDeck.apk` | Pending | x86_64 debug APK installed on API 34 emulator |
| 2 | App launch | Pending | Dashboard launched in landscape |
| 3 | Full-screen rendering | Pending | Full landscape app display occupied |
| 4 | Browser engine initialization | Pending | GeckoView runtime initialized in 153–202 ms; Settings shows GeckoView 162.0.2 (build 20261218144139) |
| 5 | Website loading | Pending | Google, Example Domain, NeverSSL, DuckDuckGo loaded |
| 6 | Browser keyboard (TS7 IME) | Pending | Not tested; only `adb` key input used |
| 7 | Tabs (create, switch, close, restore) | Pending | All tab operations passed; restore after force-stop passed |
| 8 | Back / Forward / Reload | Pending | Passed |
| 9 | SSL error handling and no bypass | Pending | Self-signed, wrong host, expired certificates showed terminal error screen; Retry repeated error |
| 10 | RAM consumption: browser startup, multiple tabs, heavy pages, long session | Pending | 5 processes; 231,039 KB total PSS with 3 tabs on emulator |
| 11 | Apps drawer: installed apps, search, refresh, icons, launch and return | Pending | Drawer listed installed apps with Refresh/Close; search/refresh/launch not fully tested |
| 12 | Application launching | Pending | Not launched from drawer in Phase 9 run |
| 13 | Navigation (Google Maps and Mappls detection, launch, browser fallback) | Pending | Not tested |
| 14 | Music | Pending | Not tested |
| 15 | Phone | Pending | Not tested |
| 16 | Radio | Pending | Not tested |
| 17 | Bluetooth | Pending | Not tested |
| 18 | YouTube | Pending | App listed in Apps drawer; not launched |
| 19 | GPS (fix, speed, accuracy) | Pending | Dashboard showed GPS fix 5 m; speed 0 km/h on stationary emulator |
| 20 | OBD-II | Pending | Not tested; no adapter/emulator connection |
| 21 | Trip history | Pending | Not tested |
| 22 | Fuel log | Pending | Not tested |
| 23 | Maintenance reminders | Pending | Not tested |
| 24 | Scenery animation and manual lighting | Pending | Scenery visible; animation/lighting controls not tested |
| 25 | Reboot and tab/app restoration | Pending | Force-stop/relaunch tab restoration passed; full reboot not tested |
| 26 | Stock TS7 launcher remains functional | Pending | Not tested |

## 2. Additional Phase 8 Hardware Items to Complete

All of these remain pending on TS7:

- Soft keyboard: focus address bar, enter URL and search query, press Enter/Go, dismiss keyboard, check no layout clipping.
- SSL handling: valid HTTPS, invalid/expired certificates, hostname mismatch, error page, no bypass (emulator passed; TS7 pending).
- Apps launcher: installed apps, search, refresh, icons/names, launch and return.
- Navigation: Google Maps and Mappls detection and launch, browser fallback.
- Music, Phone, Radio, Bluetooth, YouTube: runtime discovery and launch of real TS7 applications. Document any missing launchable activities.
- Full-screen regression: full usable display, no half-screen, no clipping, correct touch alignment, system-bar handling, Browser Activity full-screen.

## 3. What Was Verified Here

Static verification only for the TS7 release artifact:

- `release/CarDeck.apk` is the signed release build (APK Signature Scheme v2).
- Package `com.kitta.cardeck`, versionCode 2, versionName 1.1.0.
- `minSdkVersion` 26, `targetSdkVersion` 36.
- Native code: `armeabi-v7a` only.
- Release is not debuggable.
- Signer certificate SHA-256: `a9d32c115458a585683af580a05deba88e8715e56a98e195a4475155bffe3d99`.
- AAB contains `base/lib/armeabi-v7a` only and verifies with `jarsigner`.

## 4. Known Caveats Before TS7 Installation

- **Minimum Android is API 26.** TS7 runs Android 11 (API 30), which is supported.
- The release APK is about 169.9 MB. Ensure the TS7 has sufficient free storage before install.
- GeckoView memory use on the 2 GB TS7 is unknown. Watch free RAM and app stability after installation.
- `usesCleartextTraffic=false` is set in the manifest, but GeckoView loaded an HTTP-only page on the emulator. Confirm HTTP compatibility and HTTPS behavior on the TS7 network.
- The dashboard UI uses Android System WebView for bundled local assets. The browser web pages use bundled GeckoView.
- Downloads, file/folder uploads, camera/microphone, HTTP authentication, share, color, and date/time prompts are rejected/dismissed by design.
- Fission is disabled to save memory. This weakens site isolation compared with default Firefox but keeps content in sandboxed processes.

## 5. Completion Rule

Phase 9 hardware validation stays **PENDING** until every item in Section 1 and Section 2 is performed on the physical TS7 and the results are recorded in this file. Do not mark the phase complete from emulator output.
