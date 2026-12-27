# Phase 9 — Browser Security Report

Date: 2026-12-27

This report describes the **actual behavior** of the GeckoView browser in KittaCarDeck 1.1.0.

## 1. Engine and Isolation

- Browser engine: Mozilla GeckoView 162.0.2, bundled in the APK.
- Web content does not run in the app's main process. GeckoView runs content in sandboxed child processes (`com.kitta.cardeck:sandboxed_tab_*`).
- Observed on emulator with 3 tabs: app process, crash helper, GPU process, and 2 sandboxed content processes.
- Fission is disabled (`fissionEnabled(false)`) to reduce process count on the 2 GB device. This lowers site-isolation granularity. Content is still sandboxed outside the app process.
- `BrowserActivity` is not exported (`android:exported="false"`). Only the app can start it.
- Remote debugging and console output are off. `about:config` is off.

## 2. JavaScript Bridge

- The browser exposes **no JavaScript bridge** to web pages. `BrowserActivity` does not call `addJavascriptInterface`.
- The `KittaNative` bridge exists only in the local dashboard WebView (`MainActivity`) for app features (GPS, OBD, app launch, browser launch, engine info). It is not available to web pages in GeckoView.
- Web pages cannot call Android Java methods, start activities, read files, or run native code through a bridge.

## 3. URL and Scheme Handling

Top-level navigation requests (`NavigationDelegate.onLoadRequest`):

- Allowed: `http://`, `https://`, `about:blank`.
- Allowlisted external schemes: `tel:`, `mailto:`, `sms:`, `geo:`, `market:`, `mappls:`. These open through Android `ACTION_VIEW`. The load is then denied in the browser.
- Denied: `file:`, `content:`, `javascript:`, `data:`, `intent:`, `about:config`, and all other schemes.

Subframe requests (`onSubframeLoadRequest`):

- `file:`, `content:`, and `javascript:` are denied.
- Ordinary web frames are allowed.

New-window requests (`onNewSession`):

- `http`, `https`, and `about:blank` open in a new browser tab (up to 8 tabs).
- Allowlisted external schemes open externally.
- All other schemes are blocked.

Address bar input (`resolveAddress`):

- `http://` and `https://` URLs load directly if valid.
- Host-like text gets `https://` added.
- Allowlisted external schemes open externally.
- Dangerous schemes (`file:`, `content:`, `javascript:`, `data:`, `intent:`, `about:config`, and others) and ordinary text become search queries. They are never executed.
- Invalid `http` or `https` input becomes a search query.

Redirects from HTTP to HTTPS work (observed with `http://example.com/` → `https://example.com/`).
HTTP-only pages load over HTTP (observed with `http://neverssl.com/`).
GeckoView handles its own network stack; the manifest flag `usesCleartextTraffic=false` remains in place for Android platform networking.

## 4. SSL and Certificate Handling

- SSL and certificate errors arrive in `onLoadError` with `ERROR_CATEGORY_SECURITY`.
- The app shows: "Secure connection failed. The site certificate is not trusted."
- The app returns `null` from `onLoadError`. No certificate is accepted, overridden, or added to a trust list.
- There is **no bypass button** and no "proceed anyway" option. The only action is Retry, which loads the same URL again.
- The error screen stays visible for that tab. A new navigation, Home, or Retry clears it and performs a normal load.
- Verified on emulator with:
  - `https://self-signed.badssl.com/` (self-signed certificate): error shown; Retry repeats the error.
  - `https://wrong.host.badssl.com/` (hostname mismatch): error shown.
  - `https://expired.badssl.com/` (expired certificate): error shown; Retry repeats the error.
  - Valid HTTPS (`https://www.google.com/`, `https://example.com/`): loads normally.

## 5. Permissions

`PermissionDelegate`:

- Android permission requests from content (`onAndroidPermissionsRequest`): rejected.
- Website content permissions (`onContentPermissionRequest`): always denied. This covers geolocation, notifications, persistent storage, autoplay, and other site permissions.
- Camera and microphone requests (`onMediaPermissionRequest`): rejected.

The browser does not ask for Android runtime permissions. The app's own Bluetooth, location, and network permissions are used by dashboard features, not by the browser.

## 6. Prompts and Dialogs

Implemented as native dialogs:

- JavaScript `alert`
- Confirm and button prompts
- Text prompts
- Choice prompts (single and multiple selection)
- Before-unload confirmation
- Form resubmit confirmation

Dismissed or denied:

- HTTP authentication prompts: dismissed with "HTTP authentication is not supported in KittaCarDeck Browser."
- File upload prompts: dismissed with "File uploads are not supported in KittaCarDeck Browser."
- Folder upload prompts: dismissed with "Folder uploads are not supported in KittaCarDeck Browser."
- Popup prompts: denied.
- Share, color, and date/time prompts: dismissed.

## 7. File URLs and Local Files

- Top-level `file:` URLs are blocked in `onLoadRequest`; the address bar resolves them to a search query.
- `file:`, `content:`, and `javascript:` subframe loads are denied.
- No file access setting is enabled for GeckoView.
- The dashboard's local assets stay in the System WebView component. They are not loaded by the GeckoView browser.
- File picker and folder upload prompts are rejected, so web pages cannot request local files through these prompts.

## 8. Downloads and Storage

Downloads:

- `ContentDelegate.onExternalResponse` closes the response body and shows "Downloads are not supported in KittaCarDeck Browser."
- The app does not write the response to device storage.
- No download UI, download folder, or storage permission is added.

Cookies and website storage:

- Cookies and site storage live in the app-private GeckoView profile directory.
- Clear cache uses `StorageController.ClearFlags.ALL_CACHES`.
- Clear browsing data asks for confirmation. On Clear, it uses `COOKIES | DOM_STORAGES | AUTH_SESSIONS | SITE_DATA`. Open tabs stay open.
- Login autofill and credit-card security-code autofill are off. The browser does not store passwords in an autofill store.
- Verified on emulator: Clear browsing data showed the confirmation dialog and the toast "Browsing data cleared."

## 9. Native Code Execution

- Web pages cannot execute native code or shell commands.
- There is no JavaScript bridge, no `addJavascriptInterface` in `BrowserActivity`, and no intent injection from page content.
- External scheme launches are limited to the allowlist and use `ACTION_VIEW` with `FLAG_ACTIVITY_NEW_TASK`.
- Renderer recovery (`onCrash`, `onKill`) only reopens the session and reloads the tab URL.

## 10. Remaining Limits

- Physical TS7 security behavior is not yet validated on hardware.
- Fission is disabled to save memory. Site isolation is weaker than Firefox default, but content remains sandboxed and separate from the app process.
- Cleartext HTTP is allowed for browsing compatibility. HTTPS certificate errors are never bypassed.
- No safe-browsing blocklist behavior was verified beyond the GeckoView error category mapping. A `SAFEBROWSING` error category shows "This site was blocked for your safety." if GeckoView reports it.
- The dashboard WebView remains a separate System WebView component with its own security model.
