# Phase 9 — Browser Engine Decision

Date: 2026-12-27
Repository: `D:\KittaCarDeck`
Target device: TS7 Topway, Android 11 (API 30), ARMv7 (`armeabi-v7a`), about 2 GB RAM, landscape

## 1. Summary

KittaCarDeck Browser now uses **Mozilla GeckoView 162.0.2** as a bundled, independent browser engine.

- Maven artifact: `org.mozilla.geckoview:geckoview-armeabi-v7a:162.0.20261218144139`
- Engine version: `162.0.2`
- Engine build ID: `20261218144139`
- Architecture: `armeabi-v7a` (32-bit ARM)
- Minimum Android: API 26 (Android 8.0). The TS7 runs Android 11 (API 30).
- License: MPL-2.0
- Packaging: inside `CarDeck.apk` / `CarDeck.aab`. No separate engine APK is needed.
- Runtime metadata shown in the app: "Mozilla GeckoView 162.0.2 (build 20261218144139)".

The browser loads web pages with GeckoView. It does not use Android System WebView for web pages.
The local dashboard UI (`MainActivity`) still uses Android System WebView for bundled local assets. This is an explicit dependency and is not hidden.

## 2. Options Investigated

### Option A — Chromium bundled inside CarDeck

Finding: a supported, embeddable, current Chromium engine for third-party Android apps is not available through an official Chromium build.

- Android System WebView is a system WebView provider. An app cannot embed it directly as an independent engine.
- Chrome Custom Tabs delegate to the installed Chrome browser. They do not give an embedded engine and they depend on Chrome.
- The closest embeddable Chromium port found was **Cefrium 0.24.0** (CEF for Android; Chromium 158.0.8127.108).
  - License: LGPL-3.0-or-later.
  - Architectures: `armeabi-v7a`, `x86_64`.
  - Minimum Android: API 29.
  - Release status: pre-1.0, young project.
  - Native size: about 111 MB `libcef.so` uncompressed, about 62 MB compressed.
  - Toolchain: JDK 25, AGP 9.4.x, Gradle 9.7.1, compileSdk 37, Java class-file version 69.
  - No physical head-unit validation was available.
- Risk: the API is not stable, the toolchain is heavy, the LGPL obligations add work, and the port has no long device history.

Result: **Rejected.** It is not the most reliable option for a retail Android 11 ARMv7 head unit.

### Option B — App-managed separate Chromium engine APK

Finding: retail Android does not let a normal app install or select its own System WebView provider.

- Changing the WebView provider needs system privileges or developer options that are not reliable on a retail TS7.
- Standalone WebView or Bromite APKs are not an embeddable engine API for third-party apps.
- Chrome Custom Tabs still need the installed Chrome app.
- A separate engine APK would add installation and update steps for the user.

Result: **Rejected.** It fails the retail, non-rooted, reliable integration requirement.

### Option C — Alternative embeddable engine (GeckoView)

Finding: GeckoView is the official embeddable Mozilla engine. Mozilla publishes it as Android AAR artifacts on Maven.

Verified from the downloaded artifacts and metadata:

- Version `162.0.20261218144139` exists for `armeabi-v7a` and `x86_64`.
- AAR metadata requires `minCompileSdk=37` and `minCompileMinorSdk=2` for this version.
- `minSdkVersion=26` (Android 8.0+).
- `BuildConfig.MOZ_APP_VERSION=162.0.2`, `MOZ_APP_BUILDID=20261218144139`.
- The AAR contains Gecko native libraries and browser resources: `libxul.so`, `libmozglue.so`, `libnss3.so`, `libgkcodecs.so`, `libmozavcodec.so`, `libEGL_angle.so`, `libGLESv2_angle.so`, `libcrashhelper.so`, `libcrashtools.so`, `omni.ja`, and related files.
- An Android 11 ARMv7 build compiles and packages with GeckoView.
- Emulator testing (x86_64 debug build, API 34) verified page rendering, JavaScript, search, tabs, SSL errors, storage clearing, and renderer recovery.

Result: **Selected.**

### Option D — Retain Android System WebView

The Phase 8 browser already used System WebView. It cannot meet the independence requirement. It is kept only for the local dashboard WebView, which loads bundled assets and does not use the network browser engine.

## 3. Selected Engine and Reason

Selected: **Mozilla GeckoView 162.0.2**, AAR `162.0.20261218144139`, `armeabi-v7a`.

Reasons, in priority order:

1. **Reliability on Android 11 ARMv7**: official ARMv7 artifacts, `minSdk 26`, mature embeddable API.
2. **Modern web compatibility**: Gecko 162 engine with current HTML, CSS, JavaScript, media, cookies, and storage support.
3. **Security**: current release, sandboxed content processes, SSL error handling, permission delegates, and no JS bridge.
4. **Independence**: engine is bundled in the APK. The browser does not use the TS7 System WebView version.
5. **Memory control**: runtime settings disable Fission, extensions process, remote debugging, and unused features. Low-memory detection is on. Inactive tabs suspend media.
6. **Maintainability**: one Maven dependency, one AAR version constant, standard Gradle build. Updates are normal dependency bumps.

## 4. Trade-offs

- **Minimum Android is now API 26 (Android 8.0)**. The previous minimum was API 23. The TS7 runs Android 11, so this does not affect the target device.
- **App size increases** because GeckoView is inside the APK. See Section 5.
- **RAM use is higher than System WebView**. GeckoView starts separate content and GPU processes. See Section 6.
- **The local dashboard still depends on System WebView**. Only browser web pages are independent.
- **Fission is disabled** to reduce process count. This reduces site-isolation granularity compared with default Firefox. Content still runs in sandboxed processes outside the app process.
- **Browser feature scope is limited**: downloads are rejected; file uploads; folder uploads; HTTP authentication; share; color and date pickers are dismissed; camera and microphone requests are denied. These limits are documented in the security report.

## 5. Packaging and Size

Packaging method: GeckoView AAR is a Gradle dependency in `android/app/build.gradle`.
The default and release ABI filter is `armeabi-v7a`. Debug emulator builds can use `-PbrowserAbi=x86_64`.

Artifact sizes from the final build (2026-12-27):

| Artifact | Size | Notes |
|---|---:|---|
| `release/CarDeck.apk` | 169,913,407 bytes (about 169.9 MB) | Signed release, ARMv7, GeckoView bundled |
| `release/CarDeck-debug.apk` | 171,661,975 bytes (about 171.7 MB) | Debug, ARMv7 |
| `release/CarDeck.aab` | 102,400,582 bytes (about 102.4 MB) | Release bundle, `base/lib/armeabi-v7a` only |

Main engine payload in the APK:

- `lib/armeabi-v7a/libxul.so`: 119,119,664 bytes
- `assets/omni.ja`: 15,636,976 bytes
- Other Gecko native libraries (`libmozglue.so`, `libnss3.so`, `libgkcodecs.so`, `libEGL_angle.so`, `libGLESv2_angle.so`, `libcrashhelper.so`, `libcrashtools.so`, and others)

Native libraries are stored uncompressed (`extractNativeLibs=false`). Installed size is therefore close to APK size, plus app data and optimized code.

APK size is not a constraint for this phase.

## 6. RAM Implications

Observed on the x86_64 API 34 emulator with 3 open tabs (not TS7 hardware):

- 5 app processes: main app, crash helper, GPU, and 2 sandboxed content processes.
- Total PSS: 231,039 KB (about 226 MB).
- Total RSS: 344,504 KB.
- Swap PSS: 45,813 KB.

Mitigations in the build:

- `fissionEnabled(false)` to reduce process count.
- `extensionsProcessEnabled(false)`.
- `lowMemoryDetection(true)`.
- Inactive tabs call `session.setActive(false)`.
- Inactive tab media is suspended.
- Maximum 8 tabs.
- Remote debugging, console output, `about:config`, login autofill, credit-card security-code autofill, web manifest, and translations popup are off.

The 2 GB TS7 memory behavior is **not yet measured**. Physical TS7 validation is pending.

## 7. Licensing

- GeckoView is licensed under **MPL-2.0**.
- KittaCarDeck bundles the unmodified Maven artifact. It does not modify GeckoView source files.
- MPL-2.0 requires source availability for MPL-covered files and license notices. The GeckoView source and license are published by Mozilla with the artifact.
- No additional engine APK or separate license key is needed.

## 8. Security Update Strategy

1. Monitor Mozilla GeckoView Maven releases for the `geckoview-armeabi-v7a` artifact.
2. Update `geckoviewVersion` in `android/app/build.gradle`.
3. If the new AAR requires a newer `compileSdk` minor level, update `compileSdk` and install the matching Android SDK platform.
4. Run `npm run check`, `npm test`, `npm run build:static`, and the Gradle debug, release, and bundle builds.
5. Verify the release APK signature, version, and `armeabi-v7a` ABI.
6. Install on the TS7 and repeat the validation checklist in `phase9-ts7-validation.md`.

There is no automatic engine update at runtime. Updates ship inside a new KittaCarDeck APK.

## 9. Remaining Limits

- Physical TS7 validation is pending.
- Emulator tests used the x86_64 debug build. The release APK is ARMv7 and is verified statically (signature, ABI, version, permissions, manifest) but not yet executed on a TS7.
- The dashboard UI remains a System WebView component for local assets.
- Browser downloads, file uploads, media capture, and HTTP authentication are blocked by design.
