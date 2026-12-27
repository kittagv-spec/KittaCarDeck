package com.kitta.cardeck;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.core.app.ActivityCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends Activity {
    private WebView webView;
    private FrameLayout rootView;
    private ObdBridge obdBridge;
    private LocationManager locationManager;
    private LocationListener gpsListener;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private static final String APP_HOST = "appassets.androidplatform.net";
    // Load the root path. The React router matches "/" only; "/index.html" would show the 404 page.
    private static final String APP_START_URL = "https://" + APP_HOST + "/";

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyFullscreen();

        rootView = new FrameLayout(this);
        rootView.setBackgroundColor(0xFF061020);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF061020);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingGeoCallback = callback;
                    pendingGeoOrigin = origin;
                    requestPermissionsIfNeeded();
                }
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && APP_HOST.equals(uri.getHost())) {
                    return serveAsset(uri.getPath());
                }
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return uri == null || !APP_HOST.equals(uri.getHost());
            }
        });
        obdBridge = new ObdBridge(this, this::callback);
        webView.addJavascriptInterface(new CarDeckBridge(), "KittaNative");
        rootView.addView(webView);

        // Keep the WebView full-screen and above the IME when the keyboard opens.
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(0, 0, 0, ime.bottom);
            return windowInsets;
        });
        setContentView(rootView);
        ViewCompat.requestApplyInsets(rootView);

        // Serve the bundled assets from a local HTTPS origin instead of file://.
        // file:// blocks ES module scripts (CORS) and breaks absolute paths like
        // /assets/... which caused a white screen and 404s.
        webView.loadUrl(APP_START_URL);
        locationManager = (LocationManager)getSystemService(Context.LOCATION_SERVICE);
        requestPermissionsIfNeeded();
    }

    private void applyFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyFullscreen();
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (rootView != null) {
            rootView.requestLayout();
            ViewCompat.requestApplyInsets(rootView);
        }
    }

    private WebResourceResponse serveAsset(String path) {
        String assetPath = (path == null || path.isEmpty() || "/".equals(path)) ? "index.html" : path;
        if (assetPath.startsWith("/")) assetPath = assetPath.substring(1);
        try {
            assetPath = URLDecoder.decode(assetPath, "UTF-8");
        } catch (Exception ignored) { }
        if (assetPath.contains("..")) return notFound();
        try {
            InputStream stream = getAssets().open("www/" + assetPath);
            String mime = mimeTypeFor(assetPath);
            String encoding = (mime.startsWith("text/") || mime.equals("application/javascript") || mime.equals("application/json")) ? "utf-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeTypeFor(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    private boolean hasLocationPermission() {
        return ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestPermissionsIfNeeded() {
        if (android.os.Build.VERSION.SDK_INT >= 23) {
            if (!hasLocationPermission()) {
                String[] permissions = new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
                ActivityCompat.requestPermissions(this, permissions, 20);
            }
            if (android.os.Build.VERSION.SDK_INT >= 31) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}, 21);
            }
        }
    }

    // Enumerates launchable apps using the launcher intent. The manifest <queries>
    // declaration makes these apps visible on Android 11 without QUERY_ALL_PACKAGES.
    // Flags 0 (not MATCH_DEFAULT_ONLY) keeps head-unit apps that declare
    // CATEGORY_LAUNCHER without CATEGORY_DEFAULT, and each package/activity pair
    // is kept so a package with several launcher entries shows all of them.
    private String listInstalledApps() {
        try {
            Intent launcher = new Intent(Intent.ACTION_MAIN);
            launcher.addCategory(Intent.CATEGORY_LAUNCHER);
            PackageManager pm = getPackageManager();
            List<ResolveInfo> infos = pm.queryIntentActivities(launcher, 0);
            String ownPackage = getPackageName();
            List<JSONObject> list = new ArrayList<>();
            java.util.Set<String> seen = new java.util.HashSet<>();
            for (ResolveInfo info : infos) {
                if (info == null || info.activityInfo == null) continue;
                String packageName = info.activityInfo.packageName;
                String activityName = info.activityInfo.name;
                if (packageName == null || activityName == null || packageName.equals(ownPackage)) continue;
                String key = packageName + "/" + activityName;
                if (seen.contains(key)) continue;
                seen.add(key);
                String label = "";
                try {
                    CharSequence rawLabel = info.loadLabel(pm);
                    label = rawLabel == null ? "" : rawLabel.toString().trim();
                } catch (Exception ignored) { }
                if (label.isEmpty()) label = packageName;
                JSONObject item = new JSONObject();
                item.put("packageName", packageName);
                item.put("activityName", activityName);
                item.put("label", label);
                item.put("icon", iconToDataUrl(info.loadIcon(pm)));
                list.add(item);
            }
            Collections.sort(list, new Comparator<JSONObject>() {
                @Override public int compare(JSONObject a, JSONObject b) {
                    String la = a.optString("label", "").toLowerCase();
                    String lb = b.optString("label", "").toLowerCase();
                    int result = la.compareTo(lb);
                    if (result != 0) return result;
                    result = a.optString("packageName", "").compareTo(b.optString("packageName", ""));
                    if (result != 0) return result;
                    return a.optString("activityName", "").compareTo(b.optString("activityName", ""));
                }
            });
            JSONArray array = new JSONArray();
            for (JSONObject item : list) array.put(item);
            return array.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    private String iconToDataUrl(Drawable drawable) {
        if (drawable == null) return "";
        try {
            int size = 64;
            Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, size, size);
            drawable.draw(canvas);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
            bitmap.recycle();
            return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }

    private String appLaunchResult(boolean ok, String packageName, String message) {
        try {
            JSONObject result = new JSONObject();
            result.put("ok", ok);
            result.put("packageName", packageName == null ? "" : packageName);
            result.put("message", message == null ? "" : message);
            return result.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"packageName\":\"\",\"message\":\"Could not open the app.\"}";
        }
    }

    private String launchInstalledApp(String packageName, String activityName) {
        try {
            String pkg = packageName == null ? "" : packageName.trim();
            String act = activityName == null ? "" : activityName.trim();
            if (pkg.isEmpty()) return appLaunchResult(false, "", "No app was selected.");
            if (pkg.equals(getPackageName())) return appLaunchResult(false, pkg, "KittaCarDeck is already open.");
            Intent launch;
            if (!act.isEmpty()) {
                // Explicit component launch, same as CarLauncherFixed. Works for
                // head-unit apps that do not resolve through getLaunchIntentForPackage.
                launch = new Intent(Intent.ACTION_MAIN);
                launch.addCategory(Intent.CATEGORY_LAUNCHER);
                launch.setClassName(pkg, act);
            } else {
                launch = getPackageManager().getLaunchIntentForPackage(pkg);
            }
            if (launch == null) return appLaunchResult(false, pkg, "This app cannot be opened.");
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            startActivity(launch);
            return appLaunchResult(true, pkg, "App opened.");
        } catch (Exception e) {
            return appLaunchResult(false, packageName == null ? "" : packageName, "Could not open this app.");
        }
    }

    private boolean isLaunchableApp(String packageName, String activityName) {
        try {
            if (packageName == null || packageName.trim().isEmpty()) return false;
            String pkg = packageName.trim();
            String act = activityName == null ? "" : activityName.trim();
            if (!act.isEmpty()) {
                Intent intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_LAUNCHER);
                intent.setClassName(pkg, act);
                return getPackageManager().resolveActivity(intent, 0) != null;
            }
            return getPackageManager().getLaunchIntentForPackage(pkg) != null;
        } catch (Exception e) {
            return false;
        }
    }

    private class CarDeckBridge {
        // GPS methods are unchanged.
        @JavascriptInterface public void startGpsUpdates() {
            runOnUiThread(() -> {
                if (ActivityCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
                    ActivityCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    callback("gpsStatus", "Location permission not granted");
                    return;
                }
                try {
                    if (gpsListener == null) {
                        gpsListener = new LocationListener() {
                            @Override public void onLocationChanged(Location location) {
                                try {
                                    JSONObject result = new JSONObject();
                                    result.put("latitude", location.getLatitude());
                                    result.put("longitude", location.getLongitude());
                                    result.put("speedKmh", location.hasSpeed() ? location.getSpeed() * 3.6 : 0);
                                    result.put("accuracyMeters", location.hasAccuracy() ? location.getAccuracy() : JSONObject.NULL);
                                    result.put("timestamp", location.getTime());
                                    callback("gpsUpdate", result.toString());
                                } catch (Exception ignored) { }
                            }
                            @Override public void onProviderEnabled(String provider) { callback("gpsStatus", "GPS provider enabled"); }
                            @Override public void onProviderDisabled(String provider) { callback("gpsStatus", "GPS provider disabled"); }
                        };
                    }
                    if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 1, gpsListener);
                    }
                    if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 3000, 5, gpsListener);
                    }
                    callback("gpsStatus", "Native GPS updates active");
                } catch (Exception e) { callback("gpsStatus", "GPS start failed: " + e.getMessage()); }
            });
        }

        @JavascriptInterface public String getLastKnownGps() {
            try {
                if (ActivityCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
                    ActivityCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return "{}";
                LocationManager lm = (LocationManager)getSystemService(LOCATION_SERVICE);
                Location location = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (location == null) location = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (location == null) return "{}";
                JSONObject result = new JSONObject();
                result.put("latitude", location.getLatitude()); result.put("longitude", location.getLongitude());
                result.put("speedKmh", location.hasSpeed() ? location.getSpeed() * 3.6 : 0);
                result.put("accuracyMeters", location.hasAccuracy() ? location.getAccuracy() : JSONObject.NULL);
                result.put("timestamp", location.getTime());
                return result.toString();
            } catch (Exception e) { return "{}"; }
        }

        // OBD transport methods. All protocol logic lives in client/src/lib/obd.ts.
        @JavascriptInterface public String obdGetBondedDevices() {
            return obdBridge.getBondedDevices();
        }
        @JavascriptInterface public void obdStartScan() {
            obdBridge.startScan();
        }
        @JavascriptInterface public void obdStopScan() {
            obdBridge.stopScan();
        }
        @JavascriptInterface public void obdConnect(String address, String transport) {
            obdBridge.connect(address, transport);
        }
        @JavascriptInterface public void obdDisconnect() {
            obdBridge.disconnect();
        }
        @JavascriptInterface public void obdSend(String command, String requestId) {
            obdBridge.send(command, requestId);
        }

        // Native app drawer.
        @JavascriptInterface public String getInstalledApps() {
            return listInstalledApps();
        }
        @JavascriptInterface public String launchApp(String packageName, String activityName) {
            return launchInstalledApp(packageName, activityName);
        }
        @JavascriptInterface public boolean isAppAvailable(String packageName, String activityName) {
            return isLaunchableApp(packageName, activityName);
        }

        // Dedicated embedded WebView browser.
        @JavascriptInterface public String browserOpen(String url) {
            try {
                Intent intent = new Intent(MainActivity.this, BrowserActivity.class);
                if (url != null && !url.trim().isEmpty()) {
                    intent.putExtra(BrowserActivity.EXTRA_URL, url.trim());
                }
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return navResult(true, "browser", "Browser opened.");
            } catch (Exception e) {
                return navResult(false, "browser", "Could not open the browser.");
            }
        }

        // Bundled browser engine metadata (shown in Settings).
        @JavascriptInterface public String browserEngineInfo() {
            return BrowserActivity.engineInfoJson();
        }

        // External navigation. KittaCarDeck only launches an already installed app.
        @JavascriptInterface public String navGetAvailableApps() {
            try {
                org.json.JSONArray apps = new org.json.JSONArray();
                apps.put(navAppJson("googleMaps", "Google Maps", "com.google.android.apps.maps"));
                apps.put(navAppJson("mappls", "Mappls", "com.mmi.maps"));
                return apps.toString();
            } catch (Exception e) {
                return "[]";
            }
        }

        @JavascriptInterface public String navLaunch(String appId, String url) {
            try {
                String packageName = navPackageName(appId);
                if (packageName == null) return navResult(false, appId, "Unknown navigation app.");
                if (!isPackageInstalled(packageName)) return navResult(false, appId, navDisplayName(appId) + " is not installed.");
                if (url == null || url.trim().isEmpty()) return navResult(false, appId, "No navigation link was provided.");
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                intent.setPackage(packageName);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(intent);
                    return navResult(true, appId, navDisplayName(appId) + " opened.");
                } catch (Exception first) {
                    // Try the same link without forcing the package. This can still
                    // open a browser or another installed handler if the app refuses it.
                    Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(fallback);
                        return navResult(true, appId, navDisplayName(appId) + " opened.");
                    } catch (Exception second) {
                        return navResult(false, appId, "Could not open " + navDisplayName(appId) + ".");
                    }
                }
            } catch (Exception e) {
                return navResult(false, appId, "Could not open the navigation app.");
            }
        }

        private org.json.JSONObject navAppJson(String id, String name, String packageName) throws Exception {
            org.json.JSONObject result = new org.json.JSONObject();
            result.put("id", id);
            result.put("name", name);
            result.put("packageName", packageName);
            result.put("installed", isPackageInstalled(packageName));
            return result;
        }

        private boolean isPackageInstalled(String packageName) {
            try {
                getPackageManager().getPackageInfo(packageName, 0);
                return true;
            } catch (PackageManager.NameNotFoundException e) {
                return false;
            } catch (Exception e) {
                return isLaunchableApp(packageName, null);
            }
        }

        private String navPackageName(String appId) {
            if ("googleMaps".equals(appId)) return "com.google.android.apps.maps";
            if ("mappls".equals(appId)) return "com.mmi.maps";
            return null;
        }

        private String navDisplayName(String appId) {
            if ("googleMaps".equals(appId)) return "Google Maps";
            if ("mappls".equals(appId)) return "Mappls";
            return "Navigation app";
        }

        // External music and phone app launch. KittaCarDeck only opens an already
        // installed handler; it never embeds a media or dialer SDK.
        @JavascriptInterface public boolean musicIsAvailable() {
            try {
                Intent intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_APP_MUSIC);
                return getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) != null;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public String launchMusic() {
            try {
                Intent intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_APP_MUSIC);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return "{\"ok\":true,\"app\":\"music\",\"message\":\"Music app opened.\"}";
            } catch (Exception e) {
                return "{\"ok\":false,\"app\":\"music\",\"message\":\"Could not open music app.\"}";
            }
        }

        @JavascriptInterface public boolean phoneIsAvailable() {
            try {
                Intent intent = new Intent(Intent.ACTION_DIAL);
                return getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) != null;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public String launchPhone() {
            try {
                Intent intent = new Intent(Intent.ACTION_DIAL);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return "{\"ok\":true,\"app\":\"phone\",\"message\":\"Phone app opened.\"}";
            } catch (Exception e) {
                return "{\"ok\":false,\"app\":\"phone\",\"message\":\"Could not open phone app.\"}";
            }
        }

        private String navResult(boolean ok, String appId, String message) {
            try {
                org.json.JSONObject result = new org.json.JSONObject();
                result.put("ok", ok);
                result.put("app", appId == null ? "" : appId);
                result.put("message", message == null ? "" : message);
                return result.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"app\":\"\",\"message\":\"Navigation launch failed.\"}";
            }
        }
    }

    private void callback(String method, String value) {
        final String safe = JSONObject.quote(value);
        runOnUiThread(() -> webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('" + method + "',{detail:" + safe + "}))", null));
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 20) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (pendingGeoCallback != null) {
                pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
                pendingGeoCallback = null;
                pendingGeoOrigin = null;
            }
            if (granted) new CarDeckBridge().startGpsUpdates();
        }
    }

    @Override public void onBackPressed() { /* Dashboard stays foreground as launcher. */ }
    @Override protected void onDestroy() {
        try { if (locationManager != null && gpsListener != null) locationManager.removeUpdates(gpsListener); } catch (Exception ignored) {}
        try { if (obdBridge != null) obdBridge.shutdown(); } catch (Exception ignored) {}
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
