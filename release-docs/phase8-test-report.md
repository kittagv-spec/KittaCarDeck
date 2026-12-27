# KittaCarDeck Phase 8 — Test Report

## Scope
Full-screen correction, native app drawer, embedded WebView browser, home button integration, and native bridge extensions.

## Implementation decisions
- Fullscreen: `WindowCompat.setDecorFitsSystemWindows(false)`, sticky hidden system bars, display-cutout short-edges mode. WebView uses `MATCH_PARENT` in a `FrameLayout`; IME insets pad the root bottom. CSS root uses `position: fixed; inset: 0; width: 100%; height: 100%` instead of only `100vw`/`100dvh` (older Android System WebView drops `dvh` and caused partial layout). Viewport meta adds `user-scalable=no` and keeps `viewport-fit=cover`.
- App drawer: native `PackageManager.queryIntentActivities(ACTION_MAIN/CATEGORY_LAUNCHER)`; own package excluded; labels and 64 px PNG icons returned as base64 data URLs; sorted alphabetically. Android 11 visibility uses a `<queries>` launcher-intent declaration (no `QUERY_ALL_PACKAGES`). TS drawer has search, refresh, close, grid, and refresh-on-focus.
- Embedded browser: dedicated `BrowserActivity` using Android System WebView only. One WebView per tab (max 8), tab strip, address bar, search engines (Google/Bing/DuckDuckGo), Home, Back, Forward, Reload/Stop, New tab, close tab, progress bar, page title, error view with Retry, settings dialog (homepage, search engine, clear cache, clear browsing data).
- Browser security: JavaScript enabled for site compatibility; file/content access disabled; mixed content blocked; no JavaScript bridge injected into browser pages; camera/mic permission requests denied; geolocation denied for pages; downloads rejected with a message; SSL errors are cancelled and never bypassed; only http/https load in-page, allowlisted external schemes (`tel:`, `mailto:`, `sms:`, `geo:`, `market:`, `mappls:`) open externally; dangerous schemes fall back to a search query.
- Tab restoration: saved to on-device SharedPreferences on page finish, tab change, pause, and destroy. Only http/https URLs are saved. Invalid or unsafe saved data is discarded.
- Home buttons: Apps opens the native app drawer; Browser opens `BrowserActivity`; Music and Phone use the existing native intents; Navigation launches Maps/Mappls and falls back to the embedded browser; YouTube launches YouTube or falls back to the embedded browser; Radio and Bluetooth are discovered at runtime from installed launchable apps by label/package keywords (no hardcoded package names) and otherwise show a notice with an "Open Apps" action.
- Native bridge additions: `getInstalledApps()`, `launchApp(packageName)`, `isAppAvailable(packageName)`, `browserOpen(url)`.

## Automated tests
New pure modules: `client/src/lib/apps.ts` (6 tests) and `client/src/lib/browser.ts` (12 tests). Existing bridge types updated.

| Command | Result |
|---|---|
| `npm run check` | exit 0 |
| `npm test` | 102 passed, 7 files, exit 0 |
| `npm run build:static` | exit 0 |
| `gradle assembleDebug assembleRelease bundleRelease` | BUILD SUCCESSFUL |
| `apksigner verify --verbose --print-certs` (release APK) | exit 0; v1 true, v2 true; RSA 2048; SHA-256 `a9d32c115458a585683af580a05deba88e4715e56a98e195a4475155bffe3d99` |

## Artifacts
- Debug APK: `android/app/build/outputs/apk/debug/app-debug.apk` (9,997,942 bytes)
- Signed release APK: `android/app/build/outputs/apk/release/app-release.apk` (9,199,401 bytes)
- Release AAB: `android/app/build/outputs/bundle/release/app-release.aab` (8,982,803 bytes)

## Emulator verification (Pixel 6 AVD, API 34, 2400×1080 landscape)
- KittaCarDeck WebView bounds: `[0,0][2400,1080]` — entire display; no clipping or letterboxing. Screenshot confirmed full-screen home screen with 8 dock buttons.
- Apps drawer: listed installed apps (Calendar, Camera, Chrome, Clock, Contacts, Drive, Gmail, Maps, Messages, Phone, Photos, Settings, YouTube, YT Music) with icons and labels; KittaCarDeck excluded; search field, Refresh, and Close present. Tapping Calendar launched Google Calendar. Bringing KittaCarDeck back showed the drawer still open.
- Browser: opened `BrowserActivity`; loaded `https://www.google.com/`; new tab, tab switching, tab close, Back, Forward, and address navigation to `https://example.com/` ("Example Domain") worked with touch input.
- Tab restoration: tabs were saved and restored after closing and reopening the app/browser.
- Radio button: showed "Radio app was not found on this device." with an "Open Apps" fallback action (no radio app on emulator).
- YouTube button: launched the installed YouTube app (system log showed YouTube `Shell_HomeActivity`; YouTube then showed its own permission prompt).
- Browser full-screen: after `decorFitsSystemWindows(false)` fix, browser content filled the full display with no cutout gap.
- Existing GPS: dashboard showed "GPS fix · accuracy 5 m" on the emulator. OBD-II hardware is not available on the emulator.

## Not verified / limitations
- Physical TS7 hardware validation was not performed. See `phase8-ts7-validation.md`.
- Browser search-query conversion via the emulator UI was not conclusively observed because the emulator soft keyboard opened in extract mode; the conversion logic is covered by automated tests and implemented identically in Java and TypeScript.
- Untrusted-certificate (SSL) handling was not tested against a live bad-certificate site; the code calls `handler.cancel()` and shows an error with Retry.
- Radio and Bluetooth discovery depends on installed launchable apps whose label/package matches keywords. No TS7 radio/Bluetooth app is present on the emulator.
- Memory usage on the 2 GB TS7 and behaviour across a head-unit reboot were not measured.
- Stock launcher was not changed; the existing HOME intent filter on `MainActivity` remains as before.
