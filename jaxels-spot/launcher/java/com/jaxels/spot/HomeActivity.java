package com.jaxels.spot;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONException;
import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * The Spot's home screen: the jaxels page fullscreen, edge to edge on the round display.
 * The brain (BrainService) serves the page on localhost; until it answers, the loading lights keep playing.
 * Hardware buttons are handled here: volume changes the real volume and the eyes show it; the mute button
 * (remapped to F12 by the flash zip) mutes the mics on a tap and opens the power menu when held for 3 seconds.
 */
public final class HomeActivity extends Activity {
    static final String TAG = "jaxels";
    static final String PAGE = "http://localhost:" + BrainService.PORT + "/";
    private static final long HOLD_FOR_POWER_MS = 3000;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView web;
    private LoadingView loading;
    private View sleepCover;
    private SpotBridge bridge;
    private AudioManager audio;
    private boolean pageLoaded, asleep, powerFired, waiting;
    /** The brightness slider in quick settings (a window override, so it needs no permission); none until it is moved. */
    private float brightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
    private final Runnable powerHold = () -> { powerFired = true; send("power-menu", new JSONObject()); };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setDecorFitsSystemWindows(false);
        audio = getSystemService(AudioManager.class);
        stayAwake();
        registerReceiver(zoneChanged, new IntentFilter(Intent.ACTION_TIMEZONE_CHANGED));
        // The Spot has no lock: jaxels shows over Android's lock screen and dismisses it, so a boot lands on the eyes.
        android.app.KeyguardManager keyguard = getSystemService(android.app.KeyguardManager.class);
        if (keyguard != null && !keyguard.isDeviceSecure()) keyguard.requestDismissKeyguard(this, null);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        web = new WebView(this);
        loading = new LoadingView(this);
        sleepCover = new View(this);
        sleepCover.setBackgroundColor(Color.BLACK);
        sleepCover.setVisibility(View.GONE);
        sleepCover.setOnClickListener((v) -> wake());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(loading, new FrameLayout.LayoutParams(-1, -1));
        root.addView(sleepCover, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        // Android shows its bars for a few seconds after a swipe from the screen's edge, even in full screen (no app can
        // turn that off): the moment they come up, they are put away again. While jaxels is in front they are empty
        // anyway (SystemUi.lock: no back, home or recents buttons, no clock or icons).
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (hasWindowFocus() && insets.isVisible(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars())) view.post(this::hideSystemBars);
            return view.onApplyWindowInsets(insets);
        });

        configureWeb();
        bridge = new SpotBridge(this);
        web.addJavascriptInterface(bridge, "JaxelsSpot");
        startForegroundService(new Intent(this, BrainService.class));
        Updater.schedule(this);
        askForPermissions();
        waitForBrain();
    }

    private void configureWeb() {
        WebView.setWebContentsDebuggingEnabled(true); // chrome://inspect over USB debugging, for diagnosing the Spot
        web.setBackgroundColor(Color.BLACK);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);
        web.setOnLongClickListener((v) -> true);
        web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // replies play without a tap
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.getUrl().toString().startsWith(PAGE); // the Spot only ever shows its own page
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (url.startsWith(PAGE)) { pageLoaded = true; sendVolume(false); ui.postDelayed(() -> { if (pageLoaded) pageReady(); }, 20_000); }
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) { pageLoaded = false; showLoading(); ui.postDelayed(() -> waitForBrain(), 1500); }
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.e(TAG, "WebView renderer gone; restarting the page");
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!request.getOrigin().toString().startsWith(PAGE.substring(0, PAGE.length() - 1))) { request.deny(); return; }
                List<String> granted = new ArrayList<>();
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource) && has(Manifest.permission.RECORD_AUDIO)) granted.add(resource);
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource) && has(Manifest.permission.CAMERA)) granted.add(resource);
                }
                if (granted.isEmpty()) request.deny(); else request.grant(granted.toArray(new String[0]));
            }
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                Log.i(TAG, "page: " + message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }
        });
    }

    /** Polls the brain until it answers, then opens the page. The loading lights play meanwhile. */
    private void waitForBrain() {
        if (waiting) return;
        waiting = true;
        new Thread(() -> {
            while (!isDestroyed()) {
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(PAGE + "api/state").openConnection();
                    c.setConnectTimeout(800); c.setReadTimeout(2500);
                    int code = c.getResponseCode(); c.disconnect();
                    if (code == 200) break;
                } catch (Exception ignored) { }
                try { Thread.sleep(400); } catch (InterruptedException e) { return; }
            }
            ui.post(() -> { waiting = false; if (!isDestroyed()) web.loadUrl(PAGE); });
        }, "jaxels-wait").start();
    }

    void showLoading() { loading.animate().cancel(); loading.setAlpha(1f); loading.setVisibility(View.VISIBLE); loading.start(); }

    /** The page calls this once its eyes are on screen; the loading lights hand over to the page's own. */
    void pageReady() {
        ui.post(() -> loading.animate().alpha(0f).setDuration(220).withEndAction(() -> { loading.setVisibility(View.GONE); loading.stop(); }));
    }

    float loadingPhase() { return loading.phase(); }

    /** The Spot is always on mains power and its mute key no longer acts as a power key, so the screen never sleeps by
     *  itself, even in Android's own settings screens. "Sleep the screen" in the power menu dims it instead. */
    private void stayAwake() {
        try { android.provider.Settings.Global.putInt(getContentResolver(), android.provider.Settings.Global.STAY_ON_WHILE_PLUGGED_IN, 7); }
        catch (SecurityException e) { Log.w(TAG, "cannot keep the screen on while plugged in", e); }
    }

    private boolean has(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

    private void askForPermissions() {
        List<String> missing = new ArrayList<>();
        for (String p : new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA }) if (!has(p)) missing.add(p);
        if (!missing.isEmpty()) requestPermissions(missing.toArray(new String[0]), 1);
    }

    /** Sends an event to the page as a `jaxels-spot` DOM event. */
    void send(String type, JSONObject data) {
        ui.post(() -> {
            if (!pageLoaded || web == null) return;
            try {
                data.put("type", type);
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('jaxels-spot',{detail:" + data + "}))", null);
            } catch (JSONException e) { Log.e(TAG, "event", e); }
        });
    }

    private void sendVolume(boolean show) {
        int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC), now = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
        try { send("volume", new JSONObject().put("value", Math.round(100f * now / Math.max(1, max))).put("show", show)); } catch (JSONException ignored) { }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
            if (down && asleep) { wake(); return true; }
            if (down) {
                audio.adjustStreamVolume(AudioManager.STREAM_MUSIC,
                    code == KeyEvent.KEYCODE_VOLUME_UP ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER, 0);
                sendVolume(true);
            }
            return true; // never show Android's volume bar
        }
        if (code == KeyEvent.KEYCODE_F12 || code == KeyEvent.KEYCODE_MUTE) {
            if (down && event.getRepeatCount() == 0) { powerFired = false; ui.postDelayed(powerHold, HOLD_FOR_POWER_MS); }
            else if (!down) {
                ui.removeCallbacks(powerHold);
                if (!powerFired) { if (asleep) wake(); else send("key", keyEvent("mute")); }
            }
            return true;
        }
        if (asleep && down) { wake(); return true; }
        return super.dispatchKeyEvent(event);
    }

    private static JSONObject keyEvent(String key) {
        try { return new JSONObject().put("key", key); } catch (JSONException e) { return new JSONObject(); }
    }

    @Override public void onBackPressed() { /* the Spot is always home */ }

    /** "Sleep the screen" from the power menu: the backlight goes off but jaxels keeps listening, ringing and updating. */
    void sleep() {
        ui.post(() -> {
            asleep = true;
            sleepCover.setVisibility(View.VISIBLE);
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.screenBrightness = 0f;
            getWindow().setAttributes(lp);
        });
    }

    void wake() {
        ui.post(() -> {
            if (!asleep) return;
            asleep = false;
            sleepCover.setVisibility(View.GONE);
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.screenBrightness = brightness;
            getWindow().setAttributes(lp);
            send("resume", new JSONObject());
        });
    }

    /** The volume slider in quick settings, 0 to 100. The page already shows the level, so nothing is sent back. */
    void setVolume(double percent) {
        int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (int) Math.round(Math.max(0, Math.min(100, percent)) / 100 * max), 0);
    }

    /** The brightness slider in quick settings, 5 to 100. A sleeping screen stays dark and wakes at this level. */
    void setBrightness(double percent) {
        float level = (float) (Math.max(5, Math.min(100, percent)) / 100);
        ui.post(() -> {
            brightness = level;
            if (asleep) return;
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.screenBrightness = level;
            getWindow().setAttributes(lp);
        });
    }

    /** Android's own brightness setting as a percentage, the slider's starting point; -1 if it cannot be read. */
    double systemBrightness() {
        try { return Math.round(android.provider.Settings.System.getInt(getContentResolver(), android.provider.Settings.System.SCREEN_BRIGHTNESS) * 100 / 255.0); }
        catch (android.provider.Settings.SettingNotFoundException e) { return -1; }
    }

    void openSettings(String kind) {
        ui.post(() -> {
            Intent intent = new Intent("wifi".equals(kind) ? android.provider.Settings.ACTION_WIFI_SETTINGS : android.provider.Settings.ACTION_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { startActivity(intent); } catch (Exception e) { Log.e(TAG, "settings", e); }
        });
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowInsetsController bars = getWindow().getInsetsController();
        if (bars == null) return;
        bars.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
        bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    @Override protected void onResume() { super.onResume(); SystemUi.lock(this, true); hideSystemBars(); if (pageLoaded) sendVolume(false); }
    @Override protected void onPause() { super.onPause(); SystemUi.lock(this, false); }

    /**
     * The page keeps the time zone it started with, so a new time zone reloads it. The brain restarts
     * on its own for the same change; the reload waits a few seconds for it.
     */
    private final BroadcastReceiver zoneChanged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            ui.postDelayed(() -> { if (web != null && !isDestroyed()) web.loadUrl(PAGE); }, 4000);
        }
    };

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(zoneChanged); } catch (IllegalArgumentException ignored) { }
        ui.removeCallbacksAndMessages(null);
        if (bridge != null) bridge.close();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
