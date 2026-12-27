package com.kitta.cardeck;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoRuntimeSettings;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSession.PermissionDelegate;
import org.mozilla.geckoview.GeckoSession.PromptDelegate;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.AlertPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.AuthPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.BeforeUnloadPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ButtonPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ChoicePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ColorPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.DateTimePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.FilePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.FolderUploadPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PopupPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.RepostConfirmPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.SharePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.TextPrompt;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.StorageController;
import org.mozilla.geckoview.WebRequestError;
import org.mozilla.geckoview.WebResponse;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Dedicated embedded browser backed by Mozilla GeckoView (bundled Firefox engine).
 * Each tab owns one GeckoSession. Android System WebView is not used for web pages.
 * Cookies and website storage stay in the Gecko profile on the device. No JavaScript
 * bridge is exposed to web pages, local file schemes are blocked, and certificate
 * errors are never bypassed.
 */
public class BrowserActivity extends Activity {
    public static final String EXTRA_URL = "com.kitta.cardeck.BROWSER_URL";

    private static final String TAG = "KittaBrowser";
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

    private static GeckoRuntime sRuntime;
    private static long sRuntimeInitMs = -1;

    private class Tab {
        GeckoSession session;
        String url = "";
        String title = "";
        boolean loading = false;
        boolean canGoBack = false;
        boolean canGoForward = false;
        boolean errorShown = false;
        String errorMessage = "";
        LinearLayout chip;
        TextView chipTitle;
    }

    private LinearLayout root;
    private EditText addressBar;
    private ProgressBar progressBar;
    private FrameLayout webContainer;
    private GeckoView geckoView;
    private LinearLayout tabStrip;
    private View errorView;
    private TextView errorText;
    private TextView backButton;
    private TextView forwardButton;
    private TextView reloadButton;
    private final List<Tab> tabs = new ArrayList<>();
    private Tab active;
    private boolean activeLoading = false;
    private long activityStartMs = 0;
    private boolean firstPaintLogged = false;
    private boolean firstPageLogged = false;

    private SharedPreferences prefs;
    private String homepage = DEFAULT_HOMEPAGE;
    private String searchEngine = "google";

    /**
     * Creates the GeckoView runtime once per process. Fission is disabled to
     * reduce the content process count, which helps memory on the 2 GB TS7 head
     * unit. Web content still runs in sandboxed processes outside the app process.
     */
    private static synchronized GeckoRuntime ensureRuntime(Context context) {
        if (sRuntime == null) {
            long start = SystemClock.elapsedRealtime();
            GeckoRuntimeSettings settings = new GeckoRuntimeSettings.Builder()
                .javaScriptEnabled(true)
                .webFontsEnabled(true)
                .remoteDebuggingEnabled(false)
                .consoleOutput(false)
                .aboutConfigEnabled(false)
                .fissionEnabled(false)
                .extensionsProcessEnabled(false)
                .loginAutofillEnabled(false)
                .creditCardSecurityCodeEnabled(false)
                .webManifest(false)
                .translationsOfferPopup(false)
                .lowMemoryDetection(true)
                .automaticFontSizeAdjustment(false)
                .build();
            sRuntime = GeckoRuntime.create(context.getApplicationContext(), settings);
            sRuntime.warmUp();
            sRuntimeInitMs = SystemClock.elapsedRealtime() - start;
            Log.i(TAG, "GeckoView runtime initialized in " + sRuntimeInitMs + " ms");
        }
        return sRuntime;
    }

    /** Engine metadata exposed to the dashboard Settings screen and browser settings. */
    public static String engineInfoJson() {
        try {
            JSONObject info = new JSONObject();
            info.put("ok", true);
            info.put("engine", "Mozilla GeckoView");
            info.put("version", org.mozilla.geckoview.BuildConfig.MOZ_APP_VERSION);
            info.put("build", org.mozilla.geckoview.BuildConfig.MOZ_APP_BUILDID);
            info.put("independent", true);
            info.put("systemWebViewUsed", false);
            return info.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activityStartMs = SystemClock.elapsedRealtime();
        applyFullscreen();
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        homepage = sanitizeHomepage(prefs.getString(KEY_HOMEPAGE, DEFAULT_HOMEPAGE));
        String savedEngine = prefs.getString(KEY_ENGINE, "google");
        searchEngine = isSearchEngine(savedEngine) ? savedEngine : "google";
        buildUi();
        ensureRuntime(this);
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

        backButton = makeToolbarButton("Back", "Back", v -> onBackPressed());
        toolbar.addView(backButton);
        forwardButton = makeToolbarButton("Forward", "Forward", v -> goForward());
        toolbar.addView(forwardButton);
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

        geckoView = new GeckoView(this);
        geckoView.setBackgroundColor(COLOR_BG);
        geckoView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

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
        webContainer.addView(geckoView);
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

    private void attachDelegates(final Tab tab) {
        GeckoSession session = tab.session;

        session.setNavigationDelegate(new GeckoSession.NavigationDelegate() {
            @Override public void onLocationChange(GeckoSession s, String url, List<PermissionDelegate.ContentPermission> perms, Boolean hasUserGesture) {
                if (!tab.errorShown && isHttpUrl(url)) {
                    tab.url = url;
                    if (TextUtils.isEmpty(tab.title)) tab.title = shortenUrl(url);
                    updateTabChip(tab);
                    if (tab == active && !addressBar.hasFocus()) addressBar.setText(tab.url);
                }
            }

            @Override public void onCanGoBack(GeckoSession s, boolean canGoBack) {
                tab.canGoBack = canGoBack;
                if (tab == active) updateNavButtons();
            }

            @Override public void onCanGoForward(GeckoSession s, boolean canGoForward) {
                tab.canGoForward = canGoForward;
                if (tab == active) updateNavButtons();
            }

            @Override public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest request) {
                return handleLoadRequest(request);
            }

            @Override public GeckoResult<AllowOrDeny> onSubframeLoadRequest(GeckoSession s, LoadRequest request) {
                if (request == null || request.uri == null) return null;
                String lower = request.uri.trim().toLowerCase(Locale.US);
                // Ordinary embedded frames stay allowed. Local file and content
                // schemes are blocked in frames as well as top-level loads.
                if (lower.startsWith("file:") || lower.startsWith("content:") || lower.startsWith("javascript:")) {
                    return GeckoResult.fromValue(AllowOrDeny.DENY);
                }
                return null;
            }

            @Override public GeckoResult<GeckoSession> onNewSession(GeckoSession s, String uri) {
                if (!isHttpUrl(uri) && !isAboutBlank(uri)) {
                    if (isAllowedExternalScheme(uri)) openExternal(uri);
                    return GeckoResult.fromValue(null);
                }
                Tab newTab = createTab(uri, true, false);
                return GeckoResult.fromValue(newTab == null ? null : newTab.session);
            }

            @Override public GeckoResult<String> onLoadError(GeckoSession s, String uri, WebRequestError error) {
                String message = describeLoadError(error);
                Log.w(TAG, "Load error: " + message + " uri=" + uri + " code=" + (error == null ? -1 : error.code)
                    + " category=" + (error == null ? -1 : error.category));
                tab.loading = false;
                tab.errorShown = true;
                tab.errorMessage = message;
                if (tab == active) {
                    activeLoading = false;
                    progressBar.setVisibility(View.GONE);
                    updateReloadButton();
                    updateNavButtons();
                    showError(message);
                }
                return null;
            }
        });

        session.setProgressDelegate(new GeckoSession.ProgressDelegate() {
            @Override public void onPageStart(GeckoSession s, String url) {
                if (tab.errorShown) {
                    // GeckoView starts its internal error page after onLoadError.
                    // Keep the error screen visible and the loading state off.
                    tab.loading = false;
                    if (tab == active) {
                        activeLoading = false;
                        progressBar.setVisibility(View.GONE);
                        updateReloadButton();
                        if (tab.errorMessage != null) showError(tab.errorMessage);
                    }
                    return;
                }
                if (isHttpUrl(url)) {
                    tab.url = url;
                    tab.title = shortenUrl(url);
                }
                tab.loading = true;
                updateTabChip(tab);
                if (tab == active) {
                    hideError();
                    activeLoading = true;
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(0);
                    if (!addressBar.hasFocus()) addressBar.setText(tab.url);
                    updateReloadButton();
                    updateNavButtons();
                }
            }

            @Override public void onProgressChange(GeckoSession s, int progress) {
                if (tab == active) {
                    if (tab.errorShown) { progressBar.setVisibility(View.GONE); return; }
                    progressBar.setVisibility(progress >= 100 ? View.GONE : View.VISIBLE);
                    progressBar.setProgress(progress);
                }
            }

            @Override public void onPageStop(GeckoSession s, boolean success) {
                tab.loading = false;
                if (tab.errorShown) {
                    if (tab == active) {
                        activeLoading = false;
                        progressBar.setVisibility(View.GONE);
                        updateReloadButton();
                        updateNavButtons();
                        if (tab.errorMessage != null) showError(tab.errorMessage);
                    }
                    return;
                }
                if (TextUtils.isEmpty(tab.title)) tab.title = shortenUrl(tab.url);
                updateTabChip(tab);
                if (tab == active) {
                    activeLoading = false;
                    progressBar.setVisibility(View.GONE);
                    updateReloadButton();
                    updateNavButtons();
                    if (!addressBar.hasFocus()) addressBar.setText(tab.url);
                }
                if (!firstPageLogged) {
                    firstPageLogged = true;
                    Log.i(TAG, "First page load finished in " + (SystemClock.elapsedRealtime() - activityStartMs)
                        + " ms (success=" + success + ")");
                }
                saveState();
            }
        });

        session.setContentDelegate(new GeckoSession.ContentDelegate() {
            @Override public void onTitleChange(GeckoSession s, String title) {
                tab.title = title == null ? "" : title.trim();
                updateTabChip(tab);
            }

            @Override public void onFirstContentfulPaint(GeckoSession s) {
                if (!firstPaintLogged) {
                    firstPaintLogged = true;
                    Log.i(TAG, "First contentful paint in " + (SystemClock.elapsedRealtime() - activityStartMs) + " ms");
                }
            }

            @Override public void onExternalResponse(GeckoSession s, WebResponse response) {
                // Downloads are rejected. The response body is never stored; close it
                // so the content stream is released without writing any file.
                if (response != null && response.body != null) {
                    try { response.body.close(); } catch (Exception ignored) { }
                }
                toast("Downloads are not supported in KittaCarDeck Browser.");
            }

            @Override public void onCrash(GeckoSession s) {
                recoverRenderer(tab, "crashed");
            }

            @Override public void onKill(GeckoSession s) {
                recoverRenderer(tab, "was stopped by the system");
            }
        });

        session.setPermissionDelegate(new PermissionDelegate() {
            @Override public void onAndroidPermissionsRequest(GeckoSession s, String[] permissions, Callback callback) {
                callback.reject();
            }

            @Override public GeckoResult<Integer> onContentPermissionRequest(GeckoSession s, ContentPermission perm) {
                // Geolocation, notifications, persistent storage, autoplay and all
                // other website permissions are denied by policy.
                return GeckoResult.fromValue(ContentPermission.VALUE_DENY);
            }

            @Override public void onMediaPermissionRequest(GeckoSession s, String uri, MediaSource[] video, MediaSource[] audio, MediaCallback callback) {
                callback.reject();
            }
        });

        session.setPromptDelegate(promptDelegate);
    }

    private final PromptDelegate promptDelegate = new PromptDelegate() {
        @Override public GeckoResult<PromptResponse> onAlertPrompt(GeckoSession session, AlertPrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this);
            if (!TextUtils.isEmpty(prompt.title)) builder.setTitle(prompt.title);
            builder.setMessage(prompt.message == null ? "" : prompt.message);
            builder.setPositiveButton(android.R.string.ok, (dialog, which) -> res.complete(prompt.dismiss()));
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onButtonPrompt(GeckoSession session, ButtonPrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this);
            if (!TextUtils.isEmpty(prompt.title)) builder.setTitle(prompt.title);
            builder.setMessage(prompt.message == null ? "" : prompt.message);
            builder.setPositiveButton(android.R.string.ok, (dialog, which) ->
                res.complete(prompt.confirm(ButtonPrompt.Type.POSITIVE)));
            builder.setNegativeButton(android.R.string.cancel, (dialog, which) ->
                res.complete(prompt.confirm(ButtonPrompt.Type.NEGATIVE)));
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onTextPrompt(GeckoSession session, TextPrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            EditText input = new EditText(BrowserActivity.this);
            input.setSingleLine(true);
            input.setText(prompt.defaultValue == null ? "" : prompt.defaultValue);
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this);
            if (!TextUtils.isEmpty(prompt.title)) builder.setTitle(prompt.title);
            if (!TextUtils.isEmpty(prompt.message)) builder.setMessage(prompt.message);
            builder.setView(input);
            builder.setPositiveButton(android.R.string.ok, (dialog, which) ->
                res.complete(prompt.confirm(input.getText().toString())));
            builder.setNegativeButton(android.R.string.cancel, (dialog, which) ->
                res.complete(prompt.dismiss()));
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onChoicePrompt(GeckoSession session, ChoicePrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            ChoicePrompt.Choice[] choices = prompt.choices == null ? new ChoicePrompt.Choice[0] : prompt.choices;
            List<ChoicePrompt.Choice> usable = new ArrayList<>();
            List<String> labelList = new ArrayList<>();
            for (ChoicePrompt.Choice choice : choices) {
                if (choice == null || choice.separator || choice.disabled) continue;
                usable.add(choice);
                labelList.add(choice.label == null ? "" : choice.label);
            }
            if (usable.isEmpty()) return GeckoResult.fromValue(prompt.dismiss());
            CharSequence[] labels = labelList.toArray(new CharSequence[0]);
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this);
            if (!TextUtils.isEmpty(prompt.title)) builder.setTitle(prompt.title);
            if (prompt.type == ChoicePrompt.Type.MULTIPLE) {
                final boolean[] checked = new boolean[usable.size()];
                for (int i = 0; i < usable.size(); i++) checked[i] = usable.get(i).selected;
                builder.setMultiChoiceItems(labels, checked, (dialog, which, isChecked) -> checked[which] = isChecked);
                builder.setPositiveButton(android.R.string.ok, (dialog, which) -> {
                    List<ChoicePrompt.Choice> selected = new ArrayList<>();
                    for (int i = 0; i < usable.size(); i++) {
                        if (checked[i]) selected.add(usable.get(i));
                    }
                    res.complete(prompt.confirm(selected.toArray(new ChoicePrompt.Choice[0])));
                });
                builder.setNegativeButton(android.R.string.cancel, (dialog, which) ->
                    res.complete(prompt.dismiss()));
            } else {
                builder.setItems(labels, (dialog, which) -> res.complete(prompt.confirm(usable.get(which))));
            }
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onBeforeUnloadPrompt(GeckoSession session, BeforeUnloadPrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this)
                .setTitle("Leave page?")
                .setMessage("Changes you made may not be saved.");
            builder.setPositiveButton("Leave", (dialog, which) ->
                res.complete(prompt.confirm(AllowOrDeny.ALLOW)));
            builder.setNegativeButton("Stay", (dialog, which) ->
                res.complete(prompt.confirm(AllowOrDeny.DENY)));
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onRepostConfirmPrompt(GeckoSession session, RepostConfirmPrompt prompt) {
            if (isFinishing()) return GeckoResult.fromValue(prompt.dismiss());
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            AlertDialog.Builder builder = new AlertDialog.Builder(BrowserActivity.this)
                .setTitle("Resubmit form?")
                .setMessage("This page was loaded with data you entered. Send it again?");
            builder.setPositiveButton("Resubmit", (dialog, which) ->
                res.complete(prompt.confirm(AllowOrDeny.ALLOW)));
            builder.setNegativeButton(android.R.string.cancel, (dialog, which) ->
                res.complete(prompt.confirm(AllowOrDeny.DENY)));
            builder.setOnCancelListener(dialog -> res.complete(prompt.dismiss()));
            builder.show();
            return res;
        }

        @Override public GeckoResult<PromptResponse> onAuthPrompt(GeckoSession session, AuthPrompt prompt) {
            toast("HTTP authentication is not supported in KittaCarDeck Browser.");
            return GeckoResult.fromValue(prompt.dismiss());
        }

        @Override public GeckoResult<PromptResponse> onFilePrompt(GeckoSession session, FilePrompt prompt) {
            toast("File uploads are not supported in KittaCarDeck Browser.");
            return GeckoResult.fromValue(prompt.dismiss());
        }

        @Override public GeckoResult<PromptResponse> onFolderUploadPrompt(GeckoSession session, FolderUploadPrompt prompt) {
            toast("Folder uploads are not supported in KittaCarDeck Browser.");
            return GeckoResult.fromValue(prompt.dismiss());
        }

        @Override public GeckoResult<PromptResponse> onPopupPrompt(GeckoSession session, PopupPrompt prompt) {
            return GeckoResult.fromValue(prompt.confirm(AllowOrDeny.DENY));
        }

        @Override public GeckoResult<PromptResponse> onSharePrompt(GeckoSession session, SharePrompt prompt) {
            return GeckoResult.fromValue(prompt.dismiss());
        }

        @Override public GeckoResult<PromptResponse> onColorPrompt(GeckoSession session, ColorPrompt prompt) {
            return GeckoResult.fromValue(prompt.dismiss());
        }

        @Override public GeckoResult<PromptResponse> onDateTimePrompt(GeckoSession session, DateTimePrompt prompt) {
            return GeckoResult.fromValue(prompt.dismiss());
        }
    };

    private Tab createTab(String urlToLoad, boolean select) {
        return createTab(urlToLoad, select, true);
    }

    private Tab createTab(String urlToLoad, boolean select, boolean loadUrl) {
        if (tabs.size() >= MAX_TABS) {
            toast("Maximum " + MAX_TABS + " tabs.");
            return null;
        }
        final Tab tab = new Tab();
        if (isHttpUrl(urlToLoad)) tab.url = urlToLoad;
        GeckoSession session = new GeckoSession();
        GeckoSessionSettings sessionSettings = session.getSettings();
        sessionSettings.setUserAgentMode(GeckoSessionSettings.USER_AGENT_MODE_MOBILE);
        sessionSettings.setViewportMode(GeckoSessionSettings.VIEWPORT_MODE_MOBILE);
        sessionSettings.setDisplayMode(GeckoSessionSettings.DISPLAY_MODE_BROWSER);
        sessionSettings.setSuspendMediaWhenInactive(true);
        tab.session = session;
        attachDelegates(tab);

        tab.chip = buildTabChip(tab);
        tabStrip.addView(tab.chip);
        tabs.add(tab);
        session.open(sRuntime);

        boolean makeActive = select || active == null;
        if (makeActive) {
            selectTab(tab);
        } else {
            session.setActive(false);
        }
        if (loadUrl && !TextUtils.isEmpty(urlToLoad)) {
            session.loadUri(urlToLoad);
        }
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
        if (active != null && active != tab && active.session != null) {
            active.session.setActive(false);
        }
        active = tab;
        activeLoading = tab.loading;
        if (geckoView.getSession() != tab.session) {
            geckoView.setSession(tab.session);
        }
        tab.session.setActive(true);
        for (Tab t : tabs) updateTabChip(t);
        if (tab.errorShown && tab.errorMessage != null) showError(tab.errorMessage);
        else hideError();
        if (!addressBar.hasFocus()) addressBar.setText(tab.url);
        hideKeyboard();
        progressBar.setVisibility(tab.loading ? View.VISIBLE : View.GONE);
        updateReloadButton();
        updateNavButtons();
    }

    private void closeSession(Tab tab) {
        if (tab == null || tab.session == null) return;
        try { tab.session.setActive(false); } catch (Exception ignored) { }
        try { tab.session.close(); } catch (Exception ignored) { }
    }

    private void closeTab(Tab tab) {
        if (tab == null || !tabs.contains(tab)) return;
        int index = tabs.indexOf(tab);
        boolean wasActive = tab == active;
        tabs.remove(tab);
        if (tab.chip != null && tab.chip.getParent() instanceof ViewGroup) {
            ((ViewGroup) tab.chip.getParent()).removeView(tab.chip);
        }
        if (wasActive) {
            if (tabs.isEmpty()) {
                active = null;
                if (geckoView.getSession() == tab.session) {
                    try { geckoView.releaseSession(); } catch (Exception ignored) { }
                }
                closeSession(tab);
                createTab(homepage, true);
            } else {
                Tab next = tabs.get(Math.min(index, tabs.size() - 1));
                active = null;
                selectTab(next);
                closeSession(tab);
            }
        } else {
            closeSession(tab);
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

    private boolean isAboutBlank(String url) {
        return url != null && url.trim().equalsIgnoreCase("about:blank");
    }

    private boolean isAllowedExternalScheme(String url) {
        if (url == null) return false;
        String lower = url.trim().toLowerCase(Locale.US);
        for (String scheme : EXTERNAL_SCHEMES) {
            if (lower.startsWith(scheme)) return true;
        }
        return false;
    }

    private GeckoResult<AllowOrDeny> handleLoadRequest(GeckoSession.NavigationDelegate.LoadRequest request) {
        if (request == null || request.uri == null) return GeckoResult.fromValue(AllowOrDeny.DENY);
        String uri = request.uri.trim();
        String lower = uri.toLowerCase(Locale.US);
        if (lower.startsWith("http://") || lower.startsWith("https://") || isAboutBlank(uri)) {
            return null; // ALLOW: load in the session (new-window requests go to onNewSession)
        }
        if (isAllowedExternalScheme(uri)) {
            openExternal(uri);
            return GeckoResult.fromValue(AllowOrDeny.DENY);
        }
        // Block file:, content:, javascript:, data:, intent:, about:config and all other schemes.
        return GeckoResult.fromValue(AllowOrDeny.DENY);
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
            active.errorShown = false;
            active.errorMessage = null;
            hideError();
            active.session.loadUri(target);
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
        if (active == null) {
            createTab(homepage, true);
        } else {
            active.errorShown = false;
            active.errorMessage = null;
            hideError();
            active.session.loadUri(homepage);
        }
        addressBar.setText(homepage);
        hideKeyboard();
    }

    private void retryActive() {
        if (active == null) return;
        active.errorShown = false;
        active.errorMessage = null;
        hideError();
        hideKeyboard();
        active.session.loadUri(isHttpUrl(active.url) ? active.url : homepage);
    }

    private void goForward() {
        if (active != null && active.canGoForward) active.session.goForward();
    }

    private void toggleReload() {
        if (active == null) return;
        if (activeLoading) {
            active.session.stop();
            activeLoading = false;
            active.loading = false;
            progressBar.setVisibility(View.GONE);
            updateReloadButton();
        } else if (active.errorShown) {
            retryActive();
        } else {
            active.session.reload();
        }
    }

    private void updateReloadButton() {
        if (reloadButton != null) reloadButton.setText(activeLoading ? "Stop" : "Reload");
    }

    private void updateNavButtons() {
        boolean canBack = active != null && active.canGoBack;
        boolean canForward = active != null && active.canGoForward;
        if (backButton != null) {
            backButton.setEnabled(canBack);
            backButton.setAlpha(canBack ? 1f : 0.45f);
        }
        if (forwardButton != null) {
            forwardButton.setEnabled(canForward);
            forwardButton.setAlpha(canForward ? 1f : 0.45f);
        }
    }

    private void recoverRenderer(Tab tab, String reason) {
        if (tab == null || !tabs.contains(tab)) return;
        Log.w(TAG, "Page renderer " + reason + " for " + tab.url);
        toast("The page stopped. Reloading.");
        tab.loading = false;
        if (tab.errorShown) { tab.errorShown = false; tab.errorMessage = null; if (tab == active) hideError(); }
        if (tab == active) {
            activeLoading = false;
            progressBar.setVisibility(View.GONE);
            updateReloadButton();
        }
        String target = isHttpUrl(tab.url) ? tab.url : homepage;
        try {
            tab.session.setActive(tab == active);
            tab.session.open(sRuntime);
            tab.session.loadUri(target);
        } catch (Exception e) {
            Log.e(TAG, "Could not recover renderer", e);
        }
    }

    private String describeLoadError(WebRequestError error) {
        if (error == null) return "Could not load the page.";
        if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) {
            return "Secure connection failed. The site certificate is not trusted.";
        }
        if (error.category == WebRequestError.ERROR_CATEGORY_NETWORK) {
            return "Could not load the page. Check the network connection.";
        }
        if (error.category == WebRequestError.ERROR_CATEGORY_URI) {
            return "Could not load the page. The address is not valid.";
        }
        if (error.category == WebRequestError.ERROR_CATEGORY_SAFEBROWSING) {
            return "This site was blocked for your safety.";
        }
        if (error.category == WebRequestError.ERROR_CATEGORY_CONTENT) {
            return "The page could not be displayed.";
        }
        return "Could not load the page.";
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

        TextView engineInfo = new TextView(this);
        engineInfo.setText("Browser engine\nMozilla GeckoView " + org.mozilla.geckoview.BuildConfig.MOZ_APP_VERSION
            + " (build " + org.mozilla.geckoview.BuildConfig.MOZ_APP_BUILDID + ")\n"
            + "Bundled in KittaCarDeck. Web pages do not use Android System WebView.");
        engineInfo.setTextColor(COLOR_MUTED);
        engineInfo.setTextSize(12);
        engineInfo.setPadding(0, dp(14), 0, dp(4));
        layout.addView(engineInfo);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(layout);

        new AlertDialog.Builder(this)
            .setTitle("Browser settings")
            .setView(scroll)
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
            GeckoResult<Void> result = sRuntime.getStorageController().clearData(StorageController.ClearFlags.ALL_CACHES);
            result.accept(
                value -> runOnUiThread(() -> toast("Browser cache cleared.")),
                error -> runOnUiThread(() -> toast("Could not clear the cache."))
            );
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
                    long flags = StorageController.ClearFlags.COOKIES
                        | StorageController.ClearFlags.DOM_STORAGES
                        | StorageController.ClearFlags.AUTH_SESSIONS
                        | StorageController.ClearFlags.SITE_DATA;
                    GeckoResult<Void> result = sRuntime.getStorageController().clearData(flags);
                    result.accept(
                        value -> runOnUiThread(() -> toast("Browsing data cleared.")),
                        error -> runOnUiThread(() -> toast("Could not clear browsing data."))
                    );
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
        saveState();
        if (geckoView != null) {
            try { geckoView.releaseSession(); } catch (Exception ignored) { }
        }
        for (Tab tab : tabs) closeSession(tab);
        tabs.clear();
        active = null;
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (active != null && active.canGoBack) {
            active.session.goBack();
            return;
        }
        super.onBackPressed();
    }
}
