package com.jaxels.spot;

import android.app.AlarmManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Keeps the Spot's clock right. The Spot has no clock battery: unplugged, it wakes up on an old date. Android corrects
 * that with NTP, but some routers block NTP (the one it shipped to does), and with the date months off, secure
 * connections fail too (certificates look not yet valid), so Gemini stops working as well.
 *
 * Each time the Wi-Fi comes up, this reads the time from an ordinary web reply (the Date header of Android's own
 * connectivity check, plain HTTP so a wrong clock cannot break it). Only Google's real reply counts (204, no body, a
 * plausible date): a router that blocks or pauses a device answers every plain web request with its own page, and one
 * such page carried a 1970 date. If the clock is off by more than a minute and a half, or no such reply
 * came and the clock reads earlier than this release was built:
 *  - with SET_TIME (granted once the jaxels flash zip has whitelisted it), it sets the clock itself;
 *  - otherwise, if a home server is set in jaxels, it makes that Android's time server (the home server setup runs one)
 *    and asks Android to sync again.
 */
final class Clock {
    private static final String WEB = "http://connectivitycheck.gstatic.com/generate_204";
    private static final long TOLERANCE = 90_000;
    /** 29 November 2026: no correct clock reads earlier than this. */
    private static final long FLOOR = 1_796_000_000_000L;
    /** And none reads twenty years later. */
    private static final long CEILING = FLOOR + 20L * 365 * 86_400_000L;
    private static long lastRun;

    private Clock() {}

    /** Checks in the background; at most once a minute. */
    static void check(Context context) {
        synchronized (Clock.class) {
            long now = SystemClock.elapsedRealtime();
            if (lastRun != 0 && now - lastRun < 60_000) return;
            lastRun = now;
        }
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try { correct(app); } catch (Exception e) { Log.w(HomeActivity.TAG, "clock check failed", e); }
        }, "jaxels-clock").start();
    }

    private static void correct(Context context) throws Exception {
        long now = System.currentTimeMillis();
        Long web = webTime();
        if (web != null ? Math.abs(web - now) <= TOLERANCE : now >= FLOOR) return;
        Log.i(HomeActivity.TAG, web != null ? "clock is off by " + (web - now) / 1000 + " s" : "clock reads before this release was built");
        if (web != null && context.checkSelfPermission("android.permission.SET_TIME") == PackageManager.PERMISSION_GRANTED) {
            context.getSystemService(AlarmManager.class).setTime(web);
            Log.i(HomeActivity.TAG, "clock set from the web");
            return;
        }
        String host = homeServerHost();
        if (host == null) { Log.i(HomeActivity.TAG, "cannot set the clock: no trusted web time with SET_TIME, and no home server"); return; }
        Settings.Global.putString(context.getContentResolver(), "ntp_server", host);
        // Turning network time off and on makes Android ask the time server now, not tomorrow.
        Settings.Global.putInt(context.getContentResolver(), Settings.Global.AUTO_TIME, 0);
        Settings.Global.putInt(context.getContentResolver(), Settings.Global.AUTO_TIME, 1);
        Log.i(HomeActivity.TAG, "asked Android to take the time from the home server " + host);
    }

    /** The time in Google's reply's Date header, corrected for half the round trip (whole seconds), or null. */
    private static Long webTime() {
        HttpURLConnection connection;
        try { connection = (HttpURLConnection) new URL(WEB).openConnection(); } catch (Exception e) { return null; }
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(6000);
        connection.setUseCaches(false);
        long sent = SystemClock.elapsedRealtime();
        try {
            if (connection.getResponseCode() != 204 || connection.getContentLength() > 0) return null;
            long date = connection.getHeaderFieldDate("Date", 0);
            if (date < FLOOR || date > CEILING) return null;
            long trip = SystemClock.elapsedRealtime() - sent;
            return date + 500 + trip / 2;
        } catch (Exception e) {
            return null;
        } finally {
            connection.disconnect();
        }
    }

    /** The home server's host name or address from the brain's settings, or null. */
    private static String homeServerHost() {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL("http://127.0.0.1:" + BrainService.PORT + "/api/state").openConnection();
            connection.setRequestProperty("Host", "localhost:" + BrainService.PORT);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(5000);
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) > 0; ) body.write(buffer, 0, n);
                JSONObject home = new JSONObject(body.toString("UTF-8")).optJSONObject("settings");
                home = home == null ? null : home.optJSONObject("homeServer");
                String url = home == null ? "" : home.optString("url", "").trim();
                String host = url.replaceFirst("^[a-zA-Z]+://", "").replaceFirst("[:/].*$", "");
                return host.matches("[\\w.-]+") ? host : null;
            } finally {
                connection.disconnect();
            }
        } catch (Exception e) {
            return null;
        }
    }
}
