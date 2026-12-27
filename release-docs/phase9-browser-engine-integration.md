# Phase 9 — Browser Engine Integration

Date: 2026-12-27

## 1. Result

KittaCarDeck Browser (`BrowserActivity`) now uses **Mozilla GeckoView 162.0.2** and **does not use Android System WebView for web pages**.

- Engine: Mozilla GeckoView
- Version: `162.0.2`
- Build ID: `20261218144139`
- ABI: `armeabi-v7a` (default and release)
- Dependency: `org.mozilla.geckoview:geckoview-armeabi-v7a:162.0.20261218144139`
- Bundled in `CarDeck.apk` and `CarDeck.aab`
- Separate engine APK: not required

Dependency note: the local dashboard WebView in `MainActivity` still uses Android System WebView to display bundled local assets. Browser web pages use GeckoView. The app does not claim the dashboard UI is free of System WebView.

## 2. Architecture

- `BrowserActivity` is a separate, non-exported activity with landscape orientation and `adjustResize` soft-input handling.
- One static `GeckoRuntime` is created per app process and warmed up at browser start.
- Each tab owns one `GeckoSession`. One `GeckoView` shows the active session.
- Tabs are switched with `GeckoView.setSession(...)` and `session.setActive(...)`.
- Maximum tabs: 8.
- Tabs are saved to app-private `SharedPreferences` (`kitta_browser`) on page stop, tab change, pause, and destroy. Only `http` and `https` URLs are saved. Invalid saved URLs are discarded.
- On reopen, saved tabs are restored and the saved active tab is selected.
- Session failures (`onCrash`, `onKill`) trigger `recoverRenderer(...)`: open the session again, load the tab URL, and show "The page stopped. Reloading.".

Runtime settings:

- JavaScript: on
- Web fonts: on
- Remote debugging: off
- Console output: off
- `about:config`: off
- Fission: off (reduces process count for 2 GB RAM)
- Extensions process: off
- Login autofill: off
- Credit-card security-code autofill: off
- Web manifest: off
- Translations popup: off
- Automatic font size adjustment: off
- Low-memory detection: on

## 3. Changes in the Repository

| File | Change |
|---|---|
| `android/app/src/main/java/com/kitta/cardeck/BrowserActivity.java` | Rewritten to GeckoView. Keeps Phase 8 browser features and adds engine metadata, per-tab error state, renderer recovery, and Gecko delegates. |
| `android/app/src/main/java/com/kitta/cardeck/MainActivity.java` | Adds `browserEngineInfo()` JavaScript bridge method. |
| `android/app/build.gradle` | AGP `compileSdk` 37 minor 2, `minSdk 26`, versionCode 2, versionName 1.1.0, Java 17, GeckoView dependency, `browserAbi` property (`armeabi-v7a` default), `androidx.core:core:1.19.1`. Signing configuration preserved. |
| `android/build.gradle` | Android Gradle Plugin 9.4.1. |
| `android/settings.gradle` | Adds Mozilla Maven repository `https://maven.mozilla.org/maven2/` for `org.mozilla.geckoview`. |
| `client/src/lib/browserEngine.ts` | New helpers: parse engine metadata; mirror GeckoView error categories; SSL error has no bypass. |
| `client/src/lib/browserEngine.test.ts` | New tests for metadata parsing and error/SSL behavior. |
| `client/src/lib/kittaNative.ts` | Adds `browserEngineInfo()` to bridge type and method list. |
| `client/src/lib/kittaNative.test.ts` | Adds new bridge method to test double. |
| `client/src/pages/Home.tsx` | Adds "Browser engine" section in Settings. |
| `client/src/lib/browser.ts` | Comment update only. |
| `scripts/build-android.ps1` | Reproducible build: builds static dashboard, copies assets, builds ARMv7 debug/release/AAB, copies to `release/` with fixed names. |
| `.gitignore` | Ignores `release/`. |

## 4. Feature Preservation

All Phase 8 browser features remain:

- Address bar
- URL navigation
- Search query support (Google, Bing, DuckDuckGo)
- Homepage button and homepage setting
- Back, Forward
- Reload / Stop
- Multiple tabs: create, switch, close, restore
- Loading indicator
- Page title in tab chip
- Error screen with Retry
- Search engine setting
- Clear cache
- Clear browsing data

Additional Phase 9 behavior:

- Engine and version shown in browser settings and dashboard Settings.
- SSL errors show a terminal error screen. No bypass control exists.
- The error screen stays visible per tab. Switching tabs shows the correct error state for that tab.
- Renderer failure recovery reloads the page.

## 5. Engine Metadata Exposure

`BrowserActivity.engineInfoJson()` returns:

```json
{
  "ok": true,
  "engine": "Mozilla GeckoView",
  "version": "162.0.2",
  "build": "20261218144139",
  "independent": true,
  "systemWebViewUsed": false
}
```

Exposure paths:

1. Browser settings dialog text.
2. `MainActivity` bridge method `browserEngineInfo()`, read by `Home.tsx`.
3. Dashboard Settings section "Browser engine".

If the section is not available (for example, desktop preview), the UI shows a fallback message.

## 6. Build Toolchain

Verified versions:

- JDK: OpenJDK 17.0.19 (Temurin)
- Gradle: 9.6.1
- Android Gradle Plugin: 9.4.1
- `compileSdk`: release 37, `minorApiLevel = 2` (platform `android-37.2` installed)
- `targetSdk`: 36
- `minSdk`: 26
- Build tools used for verification: 36.1.0
- Version: versionCode 2, versionName 1.1.0
- Application ID: `com.kitta.cardeck`

GeckoView 162.0.20261218144139 requires `compileSdk` 37.2. AGP 9.4.1 and Gradle 9.6.1 satisfy that requirement.

## 7. Build Steps

Normal ARMv7 debug, release, and AAB build (reproducible names):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-android.ps1
```

The script does:

1. `npm run build:static`
2. Copies `dist/public` to `android/app/src/main/assets/www/`
3. Runs `gradle assembleDebug assembleRelease bundleRelease` in `android/` (default ABI `armeabi-v7a`)
4. Copies outputs to `release/CarDeck-debug.apk`, `release/CarDeck.apk`, `release/CarDeck.aab`

Emulator x86_64 debug build only:

```bash
cd android
gradle assembleDebug -PbrowserAbi=x86_64
```

The x86_64 flag changes only the emulator debug variant. Do not release an x86_64 build for the TS7.

## 8. Final Artifacts and Verification

From 2026-12-27:

| Artifact | Size (bytes) | SHA-256 |
|---|---:|---|
| `release/CarDeck.apk` | 169,913,407 | `0de9ef5ee8ebdeca950482ed74e233f35bd2e40657240bc9d1e0c5cf4eef272b` |
| `release/CarDeck-debug.apk` | 171,661,975 | `f9a82e25e609e8b96929eba2f5e78c8231bbbfe574f7381297f6993781fa85d9` |
| `release/CarDeck.aab` | 102,400,582 | `2d079147caca7fa92cb70c9a1dbdb0a104f720e1dd09dad5d6ada426083331fd` |

Verified:

- Package: `com.kitta.cardeck`
- versionCode: `2`
- versionName: `1.1.0`
- Release native code: `armeabi-v7a` only
- Debug native code: `armeabi-v7a`, debuggable
- Release APK is not debuggable
- Release signature: APK Signature Scheme v2: true
- Signer DN: `CN=KittaCarDeck, OU=Mobile, O=Kitta, L=Bengaluru, ST=Karnataka, C=IN`
- Signer certificate SHA-256: `a9d32c115458a585683af580a05deba88e8715e56a98e195a4475155bffe3d99`
- AAB signature: `jarsigner -verify` reports `jar verified.`
- AAB contains `base/lib/armeabi-v7a` only
- Signing keystore and `keystore.properties` are unchanged and are not committed.

`release/` is ignored by Git. Rebuild it with the script.

## 9. Lifecycle and Recovery Behavior

- App pause: tabs are saved.
- Browser destroy: sessions are released and closed; tabs are saved.
- Restore: tabs reload from saved URLs. Only `http` and `https` URLs are restored.
- Error state: per tab. A failed load shows the error screen. Navigation, Home, Retry, or Reload clears the error state, and the request runs again.
- Renderer stop/crash: `onCrash` and `onKill` call `recoverRenderer`. The app reopens the session and reloads the tab URL.
- Verified renderer test: killing a `sandboxed_tab` content process caused `onKill` for two affected sessions; the app logged the event, spawned a new content process, and reloaded the active DuckDuckGo page.

## 10. Known Limits

- Physical TS7 validation is pending.
- The dashboard UI still depends on System WebView.
- Download, file upload, folder upload, media capture, HTTP authentication, share, color, and date/time requests are rejected.
- No automatic GeckoView update mechanism. Updates ship in a new app release.
