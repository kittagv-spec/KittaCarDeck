package com.kitta.cardeck;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.app.ActivityCompat;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private WebView webView;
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
        getWindow().getDecorView().setSystemUiVisibility(5894 | 512 | 1024 | 4096);
        webView = new WebView(this);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setGeolocationEnabled(true);
        webView.getSettings().setAllowFileAccess(false);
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
        setContentView(webView);
        // Serve the bundled assets from a local HTTPS origin instead of file://.
        // file:// blocks ES module scripts (CORS) and breaks absolute paths like
        // /assets/... which caused a white screen and 404s.
        webView.loadUrl(APP_START_URL);
        locationManager = (LocationManager)getSystemService(Context.LOCATION_SERVICE);
        requestPermissionsIfNeeded();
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
