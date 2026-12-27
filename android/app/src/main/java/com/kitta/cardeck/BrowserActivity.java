package com.kitta.cardeck;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Dedicated embedded browser. Uses Android System WebView only.
 * Each tab owns one WebView. Cookies and website storage stay on the device.
 * No JavaScript bridge is exposed to web pages, file access is off, and SSL
 * errors are never bypassed.
 */
public class BrowserActivity extends Activity {
    public static final String EXTRA_URL = "com.kitta.cardeck.BROWSER_URL";

    private static final String PREFS = "kitta_browser";
    private static final String KEY_HOMEPAGE = "homepage";
    private static final String KEY_ENGINE = "engine";
    private static final String KEY_TABS = "tabs";
    private static final String KEY_ACTIVE = "active";
    private static final int MAX_TABS = 8;

    private static final String DEFAULT_HOMEPAGE = "https://www.google.com";
    private static final int COLOR_BG = 0xFF061020;
    private static final int COLOR_PANEL = 0xFF0B1C34;
    private static final int COLOR_PANEL_2 = 0xFF112A4A;
    private static final int COLOR_BORDER = 0xFF2A5A8C;
    private static final int COLOR_ACCENT = 0xFF20A8FF;
    private static final int COLOR_TEXT = 0xFFEAF5FF;
    private static final int COLOR_MUTED = 0xFF9DB8D6;

    private static final Pattern SCHEME_PATTERN = Pattern.compile("^([a-zA-Z][a-zA-Z0-9+.-]*):");
    private static final String[] EXTERNAL_SCHEMES = {"tel:", "mailto:", "sms:", "geo:", "market:", "mappls:"};

    private class Tab {
        WebView webView;
        String url = "";
        String title = "";
        boolean loading = false;
        LinearLayout chip;
        TextView chipTitle;
    }

    private LinearLayout root;
    private EditText addressBar;
    private ProgressBar progressBar;
    private FrameLayout webContainer;
    private LinearLayout tabStrip;
    private View errorView;
    private TextView errorText;
    private TextView reloadButton;
    private final List<Tab> tabs = new ArrayList<>();
    private Tab active;
    private boolean activeLoading = false;

    private SharedPreferences prefs;
    private String homepage = DEFAULT_HOMEPAGE;
    private String searchEngine = "google";

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyFullscreen();
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        homepage = sanitizeHomepage(prefs.getString(KEY_HOMEPAGE, DEFAULT_HOMEPAGE));
        String savedEngine = prefs.getString(KEY_ENGINE, "google");
        searchEngine = isSearchEngine(savedEngine) ? savedEngine : "google";
        buildUi();
        restoreState(getIntent().getStringExtra(EXTRA_URL));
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

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable rounded(int fillColor, int strokeColor, float radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fillColor);
        drawable.setCornerRadius(dp((int) radiusDp));
        if (strokeColor != 0) drawable.setStroke(dp(1), strokeColor);
        return drawable;
    }

    private TextView makeToolbarButton(String label, String description, View.OnClickListener listener) {
        TextView button = new TextView(this);
        button.setText(label);
        button.setContentDescription(description);
        button.setTextColor(COLOR_TEXT);
        button.setTextSize(13);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setMinWidth(dp(44));
        button.setMinHeight(dp(44));
        button.setPadding(dp(8), dp(6), dp(8), dp(6));
        button.setBackground(rounded(COLOR_PANEL_2, COLOR_BORDER, 9));
        button.setOnClickListener(listener);
        return button;
    }

    private void buildUi() {
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COLOR_BG);
        root.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setBackgroundColor(COLOR_PANEL);
        toolbar.setPadding(dp(6), dp(5), dp(6), dp(5));

        toolbar.addView(makeToolbarButton("Back", "Back", v -> onBackPressed()));
        toolbar.addView(makeToolbarButton("Forward", "Forward", v -> goForward()));
        reloadButton = makeToolbarButton("Reload", "Reload or stop", v -> toggleReload());
        toolbar.addView(reloadButton);
        toolbar.addView(makeToolbarButton("Home", "Home page", v -> loadHome()));

        addressBar = new EditText(this);
        addressBar.setSingleLine(true);
        addressBar.setHint("Search or type URL");
        addressBar.setTextColor(COLOR_TEXT);
        addressBar.setHintTextColor(COLOR_MUTED);
        addressBar.setTextSize(14);
        addressBar.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressBar.setImeOptions(EditorInfo.IME_ACTION_GO);
        addressBar.setPadding(dp(10), dp(8), dp(10), dp(8));
        addressBar.setBackground(rounded(0xFF071A33, COLOR_BORDER, 10));
        addressBar.setSelectAllOnFocus(true);
        addressBar.setOnClickListener(v -> addressBar.selectAll());
        LinearLayout.LayoutParams addressParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        addressParams.setMargins(dp(4), 0, dp(4), 0);
        addressBar.setLayoutParams(addressParams);
        addressBar.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                navigateActive(addressBar.getText().toString());
                return true;
            }
            return false;
        });
        toolbar.addView(addressBar);

        toolbar.addView(makeToolbarButton("Go", "Open address", v -> navigateActive(addressBar.getText().toString())));
        toolbar.addView(makeToolbarButton("+", "New tab", v -> openNewTab(homepage)));
        toolbar.addView(makeToolbarButton("⋮", "Browser settings", v -> showSettings()));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        HorizontalScrollView tabScroll = new HorizontalScrollView(this);
        tabScroll.setHorizontalScrollBarEnabled(false);
        tabScroll.setBackgroundColor(COLOR_PANEL_2);
        tabStrip = new LinearLayout(this);
        tabStrip.setOrientation(LinearLayout.HORIZONTAL);
        tabStrip.setPadding(dp(4), dp(3), dp(4), dp(3));
        tabScroll.addView(tabStrip);

        webContainer = new FrameLayout(this);
        webContainer.setBackgroundColor(COLOR_BG);
        LinearLayout.LayoutParams containerParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        webContainer.setLayoutParams(containerParams);

        errorView = buildErrorView();
        errorView.setVisibility(View.GONE);

        root.addView(toolbar);
        root.addView(progressBar);
        root.addView(tabScroll);
        root.addView(webContainer);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(0, 0, 0, ime.bottom);
            return windowInsets;
        });
        setContentView(root);
        ViewCompat.requestApplyInsets(root);
        webContainer.addView(errorView);
    }

    private View buildErrorView() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setPadding(dp(24), dp(24), dp(24), dp(24));
        layout.setBackgroundColor(COLOR_BG);
        layout.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorText = new TextView(this);
        errorText.setTextColor(COLOR_TEXT);
        errorText.setTextSize(16);
        errorText.setGravity(Gravity.CENTER);
        errorText.setPadding(0, 0, 0, dp(14));
        layout.addView(errorText);

        TextView retry = makeToolbarButton("Retry", "Retry loading the page", v -> retryActive());
        retry.setPadding(dp(20), dp(10), dp(20), dp(10));
        layout.addView(retry);
        return layout;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView webView) {
        webView.setBackgroundColor(COLOR_BG);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setGeolocationEnabled(false);
        if (Build.VERSION.SDK_INT >= 26) {
            settings.setSafeBrowsingEnabled(true);
        }
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, false);
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) ->
            toast("Downloads are not supported in KittaCarDeck Browser."));
    }

    private Tab createTab(String urlToLoad, boolean select) {
        if (tabs.size() >= MAX_TABS) {
            toast("Maximum " + MAX_TABS + " tabs.");
            return null;
        }
        final Tab tab = new Tab();
        WebView webView = new WebView(this);
        configureWebView(webView);
        tab.webView = webView;

        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    tab.loading = true;
                    if (tab == active) {
                        activeLoading = true;
                        progressBar.setVisibility(View.VISIBLE);
                        progressBar.setProgress(newProgress);
                        updateReloadButton();
                    }
                } else {
                    tab.loading = false;
                    if (tab == active) {
                        activeLoading = false;
                        progressBar.setVisibility(View.GONE);
                        updateReloadButton();
                    }
                }
            }

            @Override public void onReceivedTitle(WebView view, String title) {
                tab.title = title == null ? "" : title.trim();
                updateTabChip(tab);
            }

            @Override public void onPermissionRequest(PermissionRequest request) {
                // Camera, microphone, and other page permissions are denied by policy.
                request.deny();
                toast("Permission requests are blocked in KittaCarDeck Browser.");
            }

            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, false, false);
            }

            @Override public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                Tab newTab = createTab(null, false);
                if (newTab == null || resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) return false;
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(newTab.webView);
                resultMsg.sendToTarget();
                selectTab(newTab);
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return true;
                return handleUrl(request.getUrl().toString());
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(url);
            }

            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (isHttpUrl(url)) {
                    tab.url = url;
                    if (TextUtils.isEmpty(tab.title)) tab.title = shortenUrl(url);
                    updateTabChip(tab);
                }
                if (tab == active) {
                    hideError();
                    addressBar.setText(tab.url);
                    tab.loading = true;
                    activeLoading = true;
                    progressBar.setVisibility(View.VISIBLE);
                    updateReloadButton();
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (isHttpUrl(url)) tab.url = url;
                tab.loading = false;
                if (TextUtils.isEmpty(tab.title)) tab.title = shortenUrl(tab.url);
                updateTabChip(tab);
                if (tab == active) {
                    activeLoading = false;
                    progressBar.setVisibility(View.GONE);
                    updateReloadButton();
                    addressBar.setText(tab.url);
                    hideError();
                }
                saveState();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    String description = error != null && error.getDescription() != null
                        ? error.getDescription().toString() : "Page load failed.";
                    if (tab == active) showError("Could not load the page.\n" + description);
                }
            }

            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Never bypass certificate errors. Cancel and show an error with retry.
                handler.cancel();
                if (tab == active) {
                    tab.loading = false;
                    activeLoading = false;
                    progressBar.setVisibility(View.GONE);
                    updateReloadButton();
                    showError("Secure connection failed. The site certificate is not trusted.");
                }
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (tab == active) toast("A tab was closed to free memory.");
                closeTab(tab);
                return true;
            }
        });

        webView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        webView.setVisibility(View.GONE);
        webContainer.addView(webView);
        tab.chip = buildTabChip(tab);
        tabStrip.addView(tab.chip);
        tabs.add(tab);
        if (select || active == null) selectTab(tab);
        if (!TextUtils.isEmpty(urlToLoad)) webView.loadUrl(urlToLoad);
        return tab;
    }

    private LinearLayout buildTabChip(Tab tab) {
        LinearLayout chip = new LinearLayout(this);
        chip.setOrientation(LinearLayout.HORIZONTAL);
        chip.setGravity(Gravity.CENTER_VERTICAL);
        chip.setPadding(dp(9), dp(5), dp(4), dp(5));
        LinearLayout.LayoutParams chipParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        chipParams.setMargins(0, 0, dp(5), 0);
        chip.setLayoutParams(chipParams);
        chip.setBackground(rounded(COLOR_PANEL, COLOR_BORDER, 8));

        TextView title = new TextView(this);
        title.setTextColor(COLOR_TEXT);
        title.setTextSize(12);
        title.setMaxWidth(dp(170));
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setPadding(0, 0, dp(6), 0);
        title.setText("New tab");
        chip.addView(title);

        TextView close = new TextView(this);
        close.setText("✕");
        close.setContentDescription("Close tab");
        close.setTextColor(COLOR_MUTED);
        close.setTextSize(12);
        close.setGravity(Gravity.CENTER);
        close.setMinWidth(dp(30));
        close.setMinHeight(dp(30));
        close.setPadding(dp(6), dp(2), dp(6), dp(2));
        close.setOnClickListener(v -> closeTab(tab));
        chip.addView(close);

        chip.setOnClickListener(v -> selectTab(tab));
        tab.chip = chip;
        tab.chipTitle = title;
        return chip;
    }

    private void updateTabChip(Tab tab) {
        if (tab == null || tab.chip == null || tab.chipTitle == null) return;
        String label = TextUtils.isEmpty(tab.title) ? shortenUrl(tab.url) : tab.title;
        if (TextUtils.isEmpty(label)) label = "New tab";
        tab.chipTitle.setText(label);
        tab.chip.setBackground(rounded(tab == active ? 0xFF124B86 : COLOR_PANEL,
            tab == active ? COLOR_ACCENT : COLOR_BORDER, 8));
    }

    private String shortenUrl(String url) {
        if (TextUtils.isEmpty(url)) return "";
        try {
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            return host == null ? url : host;
        } catch (Exception e) {
            return url;
        }
    }

    private void selectTab(Tab tab) {
        if (tab == null || !tabs.contains(tab)) return;
        active = tab;
        activeLoading = tab.loading;
        for (Tab t : tabs) {
            t.webView.setVisibility(t == tab ? View.VISIBLE : View.GONE);
            updateTabChip(t);
        }
        hideError();
        addressBar.setText(tab.url);
        hideKeyboard();
        if (tab.loading) {
            progressBar.setVisibility(View.VISIBLE);
        } else {
            progressBar.setVisibility(View.GONE);
        }
        updateReloadButton();
    }

    private void closeTab(Tab tab) {
        if (tab == null || !tabs.contains(tab)) return;
        int index = tabs.indexOf(tab);
        boolean wasActive = tab == active;
        tabs.remove(tab);
        try { if (tab.webView != null) tab.webView.stopLoading(); } catch (Exception ignored) { }
        if (tab.webView != null) {
            ViewGroup parent = (ViewGroup) tab.webView.getParent();
            if (parent != null) parent.removeView(tab.webView);
            try { tab.webView.destroy(); } catch (Exception ignored) { }
        }
        if (tab.chip != null && tab.chip.getParent() instanceof ViewGroup) {
            ((ViewGroup) tab.chip.getParent()).removeView(tab.chip);
        }
        if (tabs.isEmpty()) {
            active = null;
            createTab(homepage, true);
        } else if (wasActive) {
            selectTab(tabs.get(Math.min(index, tabs.size() - 1)));
        }
        saveState();
    }

    private void openNewTab(String url) {
        Tab tab = createTab(url, true);
        if (tab != null) {
            addressBar.requestFocus();
            addressBar.selectAll();
        }
    }

    private boolean isHttpUrl(String url) {
        if (url == null) return false;
        String trimmed = url.trim();
        if (!trimmed.regionMatches(true, 0, "http://", 0, 7)
            && !trimmed.regionMatches(true, 0, "https://", 0, 8)) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String host = uri.getHost();
            return host != null && !host.isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private boolean handleUrl(String url) {
        if (url == null) return true;
        String lower = url.trim().toLowerCase(Locale.US);
        if (lower.startsWith("http://") || lower.startsWith("https://")) return false;
        if (lower.startsWith("about:blank")) return false;
        for (String scheme : EXTERNAL_SCHEMES) {
            if (lower.startsWith(scheme)) {
                openExternal(url.trim());
                return true;
            }
        }
        // Block file:, content:, javascript:, data:, intent: and other schemes.
        return true;
    }

    private void openExternal(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            toast("No installed app can open this link.");
        }
    }

    private String buildSearchUrl(String query) {
        String encoded = Uri.encode(query.trim());
        if ("bing".equals(searchEngine)) return "https://www.bing.com/search?q=" + encoded;
        if ("duckduckgo".equals(searchEngine)) return "https://duckduckgo.com/?q=" + encoded;
        return "https://www.google.com/search?q=" + encoded;
    }

    private boolean looksLikeHost(String value) {
        if (value == null || value.isEmpty() || value.matches(".*\\s+.*")) return false;
        if (value.equals("localhost") || value.startsWith("localhost:")) return true;
        if (value.matches("^\\d{1,3}(\\.\\d{1,3}){3}(:\\d+)?(/.*)?$")) return true;
        return value.matches("^[a-zA-Z0-9-]+(\\.[a-zA-Z0-9-]+)+(:\\d+)?(/.*)?$");
    }

    /**
     * Resolves address-bar input. Returns a URL to open, or null when the input
     * was empty. Allowed external schemes are launched through another app.
     * Dangerous schemes fall through to a search query and are never executed.
     */
    private String resolveAddress(String raw, boolean[] externalOut) {
        if (externalOut != null) externalOut[0] = false;
        if (raw == null) return null;
        String text = raw.trim();
        if (text.isEmpty()) return null;
        Matcher matcher = SCHEME_PATTERN.matcher(text);
        if (matcher.find()) {
            String scheme = matcher.group(1).toLowerCase(Locale.US) + ":";
            if (scheme.equals("http:") || scheme.equals("https:")) {
                return isHttpUrl(text) ? text : buildSearchUrl(text);
            }
            for (String allowed : EXTERNAL_SCHEMES) {
                if (scheme.equals(allowed)) {
                    if (externalOut != null) externalOut[0] = true;
                    return text;
                }
            }
            if (looksLikeHost(text)) {
                String candidate = "https://" + text;
                if (isHttpUrl(candidate)) return candidate;
            }
            return buildSearchUrl(text);
        }
        if (looksLikeHost(text)) {
            String candidate = "https://" + text;
            if (isHttpUrl(candidate)) return candidate;
        }
        return buildSearchUrl(text);
    }

    private void navigateActive(String rawInput) {
        boolean[] external = new boolean[]{false};
        String target = resolveAddress(rawInput, external);
        if (target == null) return;
        if (external[0]) {
            openExternal(target);
            return;
        }
        if (active == null) {
            createTab(target, true);
        } else {
            hideError();
            active.webView.loadUrl(target);
        }
        addressBar.setText(target);
        hideKeyboard();
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null && addressBar.getWindowToken() != null) {
                imm.hideSoftInputFromWindow(addressBar.getWindowToken(), 0);
            }
            addressBar.clearFocus();
        } catch (Exception ignored) { }
    }

    private void loadHome() {
        if (active == null) createTab(homepage, true);
        else {
            hideError();
            active.webView.loadUrl(homepage);
        }
        addressBar.setText(homepage);
        hideKeyboard();
    }

    private void retryActive() {
        if (active == null) return;
        hideError();
        hideKeyboard();
        if (isHttpUrl(active.url)) active.webView.loadUrl(active.url);
        else active.webView.loadUrl(homepage);
    }

    private void goForward() {
        if (active != null && active.webView.canGoForward()) active.webView.goForward();
    }

    private void toggleReload() {
        if (active == null) return;
        if (activeLoading) {
            active.webView.stopLoading();
            activeLoading = false;
            active.loading = false;
            progressBar.setVisibility(View.GONE);
            updateReloadButton();
        } else {
            active.webView.reload();
        }
    }

    private void updateReloadButton() {
        if (reloadButton != null) reloadButton.setText(activeLoading ? "Stop" : "Reload");
    }

    private void showError(String message) {
        if (errorText != null) errorText.setText(message);
        if (errorView != null) {
            errorView.setVisibility(View.VISIBLE);
            errorView.bringToFront();
        }
    }

    private void hideError() {
        if (errorView != null) errorView.setVisibility(View.GONE);
    }

    private boolean isSearchEngine(String value) {
        return "google".equals(value) || "bing".equals(value) || "duckduckgo".equals(value);
    }

    private String sanitizeHomepage(String value) {
        if (value == null) return DEFAULT_HOMEPAGE;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return DEFAULT_HOMEPAGE;
        if (isHttpUrl(trimmed)) return trimmed;
        if (looksLikeHost(trimmed)) {
            String candidate = "https://" + trimmed;
            if (isHttpUrl(candidate)) return candidate;
        }
        return DEFAULT_HOMEPAGE;
    }

    private void showSettings() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(20), dp(14), dp(20), dp(6));

        TextView homeLabel = new TextView(this);
        homeLabel.setText("Homepage URL");
        homeLabel.setTextColor(COLOR_TEXT);
        homeLabel.setTextSize(13);
        homeLabel.setPadding(0, 0, 0, dp(4));
        layout.addView(homeLabel);

        EditText homeInput = new EditText(this);
        homeInput.setSingleLine(true);
        homeInput.setText(homepage);
        homeInput.setTextSize(13);
        homeInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        homeInput.setBackground(rounded(COLOR_PANEL_2, COLOR_BORDER, 8));
        homeInput.setPadding(dp(10), dp(8), dp(10), dp(8));
        layout.addView(homeInput);

        TextView engineLabel = new TextView(this);
        engineLabel.setText("Search engine");
        engineLabel.setTextColor(COLOR_TEXT);
        engineLabel.setTextSize(13);
        engineLabel.setPadding(0, dp(12), 0, dp(4));
        layout.addView(engineLabel);

        final String[] engines = {"google", "bing", "duckduckgo"};
        final String[] engineLabels = {"Google", "Bing", "DuckDuckGo"};
        final int[] selectedEngine = new int[]{0};
        for (int i = 0; i < engines.length; i++) {
            if (engines[i].equals(searchEngine)) selectedEngine[0] = i;
        }
        LinearLayout engineRow = new LinearLayout(this);
        engineRow.setOrientation(LinearLayout.HORIZONTAL);
        TextView[] engineButtons = new TextView[engines.length];
        for (int i = 0; i < engines.length; i++) {
            final int index = i;
            TextView button = makeToolbarButton(engineLabels[i], engineLabels[i] + " search", v -> {
                selectedEngine[0] = index;
                for (int j = 0; j < engineButtons.length; j++) {
                    engineButtons[j].setBackground(rounded(selectedEngine[0] == j ? 0xFF124B86 : COLOR_PANEL_2,
                        selectedEngine[0] == j ? COLOR_ACCENT : COLOR_BORDER, 8));
                }
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            params.setMargins(0, 0, dp(6), 0);
            button.setLayoutParams(params);
            engineButtons[i] = button;
            engineRow.addView(button);
        }
        engineButtons[selectedEngine[0]].setBackground(rounded(0xFF124B86, COLOR_ACCENT, 8));
        layout.addView(engineRow);

        LinearLayout dataRow = new LinearLayout(this);
        dataRow.setOrientation(LinearLayout.HORIZONTAL);
        dataRow.setPadding(0, dp(14), 0, 0);
        TextView clearCache = makeToolbarButton("Clear cache", "Clear browser cache", v -> clearBrowserCache());
        LinearLayout.LayoutParams params1 = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params1.setMargins(0, 0, dp(6), 0);
        clearCache.setLayoutParams(params1);
        dataRow.addView(clearCache);
        TextView clearData = makeToolbarButton("Clear browsing data", "Clear cookies and site storage", v -> confirmClearData());
        dataRow.addView(clearData);
        layout.addView(dataRow);

        new AlertDialog.Builder(this)
            .setTitle("Browser settings")
            .setView(layout)
            .setPositiveButton("Save", (dialog, which) -> {
                homepage = sanitizeHomepage(homeInput.getText().toString());
                searchEngine = engines[selectedEngine[0]];
                prefs.edit().putString(KEY_HOMEPAGE, homepage).putString(KEY_ENGINE, searchEngine).apply();
                toast("Browser settings saved.");
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void clearBrowserCache() {
        try {
            for (Tab tab : tabs) {
                if (tab.webView != null) tab.webView.clearCache(true);
            }
            toast("Browser cache cleared.");
        } catch (Exception e) {
            toast("Could not clear the cache.");
        }
    }

    private void confirmClearData() {
        new AlertDialog.Builder(this)
            .setTitle("Clear browsing data")
            .setMessage("Remove all cookies and website storage? Open tabs stay open.")
            .setPositiveButton("Clear", (dialog, which) -> {
                try {
                    CookieManager cookieManager = CookieManager.getInstance();
                    cookieManager.removeAllCookies(null);
                    cookieManager.flush();
                    WebStorage.getInstance().deleteAllData();
                    toast("Browsing data cleared.");
                } catch (Exception e) {
                    toast("Could not clear browsing data.");
                }
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void saveState() {
        try {
            JSONArray array = new JSONArray();
            int activeIndex = -1;
            int savedCount = 0;
            for (Tab tab : tabs) {
                if (!isHttpUrl(tab.url)) continue;
                JSONObject item = new JSONObject();
                item.put("url", tab.url);
                item.put("title", tab.title == null ? "" : tab.title);
                array.put(item);
                if (tab == active) activeIndex = savedCount;
                savedCount += 1;
            }
            prefs.edit().putString(KEY_TABS, array.toString()).putInt(KEY_ACTIVE, activeIndex).apply();
        } catch (Exception ignored) { }
    }

    private void restoreState(String extraUrl) {
        boolean restoredAny = false;
        try {
            String saved = prefs.getString(KEY_TABS, "[]");
            JSONArray array = new JSONArray(saved);
            for (int i = 0; i < array.length() && tabs.size() < MAX_TABS; i++) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                String url = item.optString("url", "");
                if (!isHttpUrl(url)) continue;
                String title = item.optString("title", "");
                Tab tab = createTab(url, false);
                if (tab != null) {
                    tab.title = title;
                    updateTabChip(tab);
                    restoredAny = true;
                }
            }
            if (restoredAny) {
                int activeIndex = prefs.getInt(KEY_ACTIVE, 0);
                if (activeIndex < 0 || activeIndex >= tabs.size()) activeIndex = 0;
                selectTab(tabs.get(activeIndex));
            }
        } catch (Exception ignored) { }

        if (!TextUtils.isEmpty(extraUrl)) {
            boolean[] external = new boolean[]{false};
            String target = resolveAddress(extraUrl, external);
            if (target != null && !external[0]) createTab(target, true);
        }
        if (tabs.isEmpty()) createTab(homepage, true);
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    @Override protected void onPause() {
        saveState();
        super.onPause();
    }

    @Override protected void onDestroy() {
        for (Tab tab : tabs) {
            if (tab.webView != null) {
                try { tab.webView.stopLoading(); } catch (Exception ignored) { }
                try { tab.webView.destroy(); } catch (Exception ignored) { }
            }
        }
        tabs.clear();
        active = null;
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (active != null && active.webView != null && active.webView.canGoBack()) {
            active.webView.goBack();
            return;
        }
        super.onBackPressed();
    }
}
