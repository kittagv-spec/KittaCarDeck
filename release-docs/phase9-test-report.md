# Phase 9 — Test Report

Date: 2026-12-27

## 1. Automated Checks

| Check | Result |
|---|---|
| `npm run check` (`tsc --noEmit`) | Passed |
| `npm test` (`vitest run`) | Passed: 106 tests in 8 files |
| `npm run build:static` | Passed |
| Gradle `assembleDebug` (ARMv7) | Passed |
| Gradle `assembleRelease` (ARMv7, signed) | Passed |
| Gradle `bundleRelease` (ARMv7 AAB) | Passed |
| Gradle `assembleDebug -PbrowserAbi=x86_64` (emulator only) | Passed |
| Release APK signature verification | Passed |
| Release AAB signature verification | Passed |

Test files (106 tests):

- `client/src/lib/navigation.test.ts`: 11
- `client/src/lib/apps.test.ts`: 6
- `client/src/lib/browserEngine.test.ts`: 4 (new)
- `client/src/lib/kittaNative.test.ts`: 18
- `client/src/lib/browser.test.ts`: 12
- `client/src/lib/vehicleFeatures.test.ts`: 14
- `client/src/lib/obd.test.ts`: 40
- `server/auth.logout.test.ts`: 1

New Phase 9 automated coverage:

- Engine metadata parsing: valid GeckoView info accepted; malformed data, missing fields, non-independent engines, and `systemWebViewUsed: true` rejected.
- Error categories matching GeckoView `WebRequestError.ERROR_CATEGORY_*` values.
- SSL/TLS failures classified as terminal SSL errors with `canBypassCertificate: false`.
- Bridge contract includes `browserEngineInfo()`.

Native GeckoView initialization, lifecycle, and page loading are verified by the emulator test below, not by JVM unit tests.

## 2. Release Artifact Verification

Final artifacts in `release/`:

- `CarDeck.apk`: 169,913,407 bytes
- `CarDeck-debug.apk`: 171,661,975 bytes
- `CarDeck.aab`: 102,400,582 bytes

Verified with `aapt2`, `apksigner`, `jarsigner`, and `unzip`:

- Package: `com.kitta.cardeck`
- versionCode: `2`
- versionName: `1.1.0`
- `minSdkVersion`: 26 (from merged manifest)
- `targetSdkVersion`: 36
- Release native code: `armeabi-v7a`
- Release debuggable: no
- Debug debuggable: yes, `armeabi-v7a`
- Release signature v2: true; certificate SHA-256 `a9d32c115458a585683af580a05deba88e8715e56a98e195a4475155bffe3d99` (same as Phase 8)
- AAB contains `base/lib/armeabi-v7a` only, including `libxul.so` and `assets/omni.ja`
- AAB jar signature verified
- Merged release permissions: INTERNET, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, BLUETOOTH, BLUETOOTH_ADMIN, BLUETOOTH_CONNECT, BLUETOOTH_SCAN, ACCESS_NETWORK_STATE, WAKE_LOCK, MODIFY_AUDIO_SETTINGS, and the app-private `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. No new dangerous permission was added.

Keystore and `keystore.properties` were not changed and are not committed. `release/` is excluded from Git.

## 3. Emulator Tests (Debug x86_64 Build)

Device: Android Studio AVD `Pixel_6`, API 34, x86_64, Google APIs, headless software rendering (swiftshader).
Display: 2400 × 1080 landscape for the app (physical panel 1080 × 2400).
Blend in the table: **E = emulator only; not TS7 hardware verification.**

| Test | Result | Evidence |
|---|---|---|
| Install x86_64 debug APK | Passed | `adb install` returned Success |
| Dashboard launch | Passed | MainActivity resumed; dashboard rendered full landscape; GPS fix 5 m; dock visible |
| Open Browser from dock | Passed | BrowserActivity resumed; GeckoView loaded `https://www.google.com/` |
| Engine initialization | Passed | Logcat: GeckoView runtime initialized in 153–202 ms (fresh runs); 178 ms in final build |
| First page load timings | Passed | First page load 2709–3813 ms; first contentful paint 4649–5967 ms (emulator; see performance report) |
| URL navigation | Passed | Address bar to `example.com`; URL became `https://example.com/`; title "Example Domain"; page rendered |
| Search query | Passed | `weather today` with Google opened `google.com/search?q=weather%20today...`; results page shown |
| Search engine setting | Passed | DuckDuckGo selected and saved; new tab search opened `https://duckduckgo.com/?q=weather+today&ia=web`; title "weather today at DuckDuckGo" |
| Homepage button / setting | Not re-tested in Phase 9 emulator run; logic kept from Phase 8 and compiled | Pending full regression |
| Back / Forward | Passed | Back returned to Google; Forward returned to Example Domain; Back button enabled/disabled correctly |
| Reload / Stop | Passed | Reload label changed to Stop while loading and back to Reload; Stop shown on slow loads |
| New tab | Passed | Two tabs shown in tab strip; new tab loaded homepage |
| Tab switch | Passed | Tapping first tab restored search URL; tapping second restored its URL |
| Tab close | Passed | Closing active tab removed it and selected the remaining tab |
| Tab restoration | Passed | After Home, force-stop, relaunch, and Browser open: both tabs restored ("weather today - Google Search", "Example Domain"); active page reloaded |
| SSL — self-signed | Passed | Error screen: "Secure connection failed. The site certificate is not trusted." + Retry; log code=50 category=2; no bypass |
| SSL — wrong hostname | Passed | Same terminal error screen; log code=50 category=2 |
| SSL — expired | Passed | Same terminal error screen; Retry repeated the error; log code=50 category=2 |
| Valid HTTPS | Passed | Google and Example Domain loaded over HTTPS |
| HTTP-only site | Passed | `http://neverssl.com/` loaded over HTTP (`http://lushbrightquietyawn.neverssl.com/online/`); title "NeverSSL — You're online" |
| Load error + Retry | Passed | `http://nonexistent.invalid/` showed "Could not load the page. The address is not valid." + Retry; log code=37 category=5 |
| Error clears on new navigation | Passed | Navigating from expired-cert error to HTTP site cleared the overlay and loaded the page |
| Browser settings dialog | Passed | Homepage URL, Google/Bing/DuckDuckGo, Clear cache, Clear browsing data, engine text "Mozilla GeckoView 162.0.2 (build 20261218144139)" |
| Clear cache | Passed (action triggered) | Button dismissed dialog; toast not captured in screenshot; no error shown |
| Clear browsing data | Passed | Confirmation dialog shown; CLEAR produced toast "Browsing data cleared." |
| Engine metadata in browser settings | Passed | UI dump confirmed engine, version 162.0.2, build 20261218144139 |
| Engine metadata in Dashboard Settings | Passed | Screenshot showed "Bundled browser — Mozilla GeckoView — Version 162.0.2 · Build 20261218144139. Bundled in KittaCarDeck. Web pages do not use Android System WebView." |
| Renderer failure recovery | Passed | `kill -9` on sandboxed content process triggered `onKill` for NeverSSL and DuckDuckGo; logs: "Page renderer was stopped by the system for ..."; new content process spawned; active DuckDuckGo page reloaded and rendered |
| Address bar typing and Enter | Passed | Synthetic `adb` text input and key events worked for URLs and queries |
| Back key exits browser | Passed | Hardware Back navigated history, then returned to MainActivity dashboard |
| Apps drawer | Passed | Dashboard Apps drawer showed installed apps (Calendar, Camera, Chrome, Clock, Contacts, Drive, Gmail, Maps, Messages, Phone, Photos, Settings, YouTube, YT Music) with Refresh and Close |
| Full-screen dashboard | Passed | Screenshot: landscape dashboard occupied the full app display; dock at bottom, no half-screen |
| Browser full-screen layout | Passed | Screenshot: browser toolbar, tab strip, and page occupied full 2400 × 1080 app display |
| Dashboard regression | Partial | Dashboard rendered, GPS fix shown, Settings panel opened, Apps drawer opened. Radio/Bluetooth/Phone/Music/YouTube/Navigation/OBD/trip/fuel/maintenance flows were not tested on TS7 hardware. |
| Soft keyboard (IME) | Not verified | Emulator used `adb` key input; TS7 IME must be tested on hardware |
| GPS accuracy / OBD-II / trip / fuel / maintenance | Not fully verified | Dashboard showed GPS fix 5 m; OBD not connected on emulator (no adapter); hardware tests pending |
| Reboot and restoration | Not verified on TS7 | Force-stop/relaunch restoration passed; full device reboot pending on TS7 |

## 4. Fixes Found During Testing

1. **SSL error overlay disappeared** because GeckoView started its internal error page after `onLoadError`. The internal `onPageStart` hid the custom error screen and turned the loading state on.
   - Fix: per-tab `errorShown` / `errorMessage` state. Internal error page events keep the error screen, hide the progress bar, and set the button to Reload. Retry/R reload clears the state and loads the URL again.
2. **Tab title stayed from the previous page on a failed load.**
   - Fix: `onPageStart` sets the tab title to the new host until the page sends a title.
3. **Download response body was not closed.**
   - Fix: `onExternalResponse` closes the body stream and keeps the download rejection.

## 5. Emulator Limitations

- The emulator uses software rendering and has limited CPU resources. System UI ANR dialogs appeared occasionally. In the final smoke run, the app showed "KittaCarDeck isn't responding" during long synthetic typing and UI automation under heavy load. This is emulator environment behavior; it is not evidence about TS7 performance.
- Emulator results do not count as TS7 hardware validation. See `phase9-ts7-validation.md`.

## 6. Pending Hardware Tests

All items in `phase9-ts7-validation.md` remain pending on physical TS7 hardware. The release APK has not yet been installed on a TS7.
