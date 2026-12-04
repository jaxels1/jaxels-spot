package com.jaxels.spot;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Updates jaxels from GitHub releases, so the Spot never needs reflashing for new versions.
 * Every 6 hours (and shortly after boot) it reads the latest release of BuildInfo.REPO. The release carries
 * jaxels-spot.json ({versionCode, versionName, apk, sha256}) and the APK. A newer APK is installed silently
 * (the launcher holds INSTALL_PACKAGES as a privileged system app) only if:
 *  - its SHA-256 matches jaxels-spot.json,
 *  - it is signed with the same key as the installed launcher (Android also enforces this), and
 *  - it asks for no permission the installed launcher does not already have (a new privileged permission
 *    would need the flash zip's whitelist updated first).
 */
public final class Updater extends JobService {
    private static final int PERIODIC = 42, SOON = 43;
    private static final String AGENT = "jaxels-spot-updater/" + BuildInfo.VERSION_NAME;

    static void schedule(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(PERIODIC) == null) {
            jobs.schedule(new JobInfo.Builder(PERIODIC, new ComponentName(context, Updater.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(6 * 3600_000L, 3600_000L).setPersisted(true).build());
        }
        later(context, 3 * 60_000L);
    }

    static void checkNow(Context context) { later(context, 0); }

    private static void later(Context context, long delay) {
        context.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(SOON, new ComponentName(context, Updater.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(delay).build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try { check(this); }
            catch (Exception e) { Log.e(HomeActivity.TAG, "update check failed", e); record(this, "error", String.valueOf(e.getMessage()), null); }
            jobFinished(params, false);
        }, "jaxels-update").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }

    static void check(Context context) throws Exception {
        JSONObject release = new JSONObject(new String(get("https://api.github.com/repos/" + BuildInfo.REPO + "/releases/latest"), StandardCharsets.UTF_8));
        JSONArray assets = release.getJSONArray("assets");
        String metaUrl = asset(assets, "jaxels-spot.json");
        if (metaUrl == null) { record(context, "current", "The latest release has no jaxels-spot.json.", release.optString("tag_name")); return; }
        JSONObject meta = new JSONObject(new String(get(metaUrl), StandardCharsets.UTF_8));
        int latest = meta.getInt("versionCode");
        if (latest <= BuildInfo.VERSION_CODE) { record(context, "current", "Up to date.", meta.optString("versionName")); return; }
        String apkUrl = asset(assets, meta.optString("apk", "jaxels-spot.apk"));
        if (apkUrl == null) throw new IOException("release is missing " + meta.optString("apk"));
        record(context, "downloading", "Downloading " + meta.optString("versionName") + ".", meta.optString("versionName"));
        File apk = new File(context.getCacheDir(), "update.apk");
        String digest = download(apkUrl, apk);
        if (!digest.equalsIgnoreCase(meta.getString("sha256"))) throw new IOException("the download did not match its checksum");
        verify(context, apk, latest);
        install(context, apk);
        record(context, "installing", "Installing " + meta.optString("versionName") + ".", meta.optString("versionName"));
    }

    private static void verify(Context context, File apk, int versionCode) throws Exception {
        PackageManager pm = context.getPackageManager();
        int flags = PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_PERMISSIONS;
        PackageInfo update = pm.getPackageArchiveInfo(apk.getPath(), flags), installed = pm.getPackageInfo(context.getPackageName(), flags);
        if (update == null || !context.getPackageName().equals(update.packageName)) throw new IOException("not a jaxels launcher APK");
        if (update.getLongVersionCode() != versionCode) throw new IOException("version code does not match the release");
        if (update.signingInfo != null && installed.signingInfo != null) {
            Signature[] mine = installed.signingInfo.getApkContentsSigners(), theirs = update.signingInfo.getApkContentsSigners();
            if (!Arrays.equals(mine, theirs)) throw new IOException("signed with a different key");
        } else {
            Log.w(HomeActivity.TAG, "update signature unreadable here; Android's installer still rejects a different key");
        }
        Set<String> allowed = new HashSet<>(Arrays.asList(installed.requestedPermissions == null ? new String[0] : installed.requestedPermissions));
        if (update.requestedPermissions != null) for (String p : update.requestedPermissions)
            if (!allowed.contains(p)) throw new IOException("asks for a new permission (" + p + "); reflash the jaxels zip for this version");
    }

    private static void install(Context context, File apk) throws IOException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("jaxels-spot.apk", 0, apk.length())) {
                copy(in, out, null);
                session.fsync(out);
            }
            PendingIntent done = PendingIntent.getBroadcast(context, id, new Intent(context, InstallReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT);
            session.commit(done.getIntentSender());
        }
    }

    private static String asset(JSONArray assets, String name) throws JSONException {
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.getJSONObject(i);
            if (name.equals(a.getString("name"))) return a.getString("browser_download_url");
        }
        return null;
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15_000); c.setReadTimeout(60_000);
        c.setRequestProperty("User-Agent", AGENT);
        c.setRequestProperty("Accept", url.contains("api.github.com") ? "application/vnd.github+json" : "application/octet-stream");
        c.setInstanceFollowRedirects(true);
        if (c.getResponseCode() / 100 != 2) throw new IOException(url + " returned " + c.getResponseCode());
        return c;
    }

    private static byte[] get(String url) throws IOException {
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream()) { ByteArrayOutputStream out = new ByteArrayOutputStream(); copy(in, out, null); return out.toByteArray(); }
        finally { c.disconnect(); }
    }

    private static String download(String url, File target) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(target)) { copy(in, out, sha); }
        finally { c.disconnect(); }
        StringBuilder hex = new StringBuilder();
        for (byte b : sha.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private static void copy(InputStream in, OutputStream out, MessageDigest sha) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        for (int n; (n = in.read(buffer)) > 0; ) { out.write(buffer, 0, n); if (sha != null) sha.update(buffer, 0, n); }
    }

    static synchronized void record(Context context, String state, String message, String latest) {
        try {
            JSONObject status = new JSONObject().put("state", state).put("message", message).put("checked", System.currentTimeMillis());
            if (latest != null) status.put("latest", latest);
            try (OutputStream out = new FileOutputStream(new File(context.getFilesDir(), "update.json"))) { out.write(status.toString().getBytes(StandardCharsets.UTF_8)); }
        } catch (Exception e) { Log.e(HomeActivity.TAG, "update status", e); }
    }

    static synchronized JSONObject status(Context context) {
        File file = new File(context.getFilesDir(), "update.json");
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(); copy(in, out, null);
            return new JSONObject(out.toString("UTF-8"));
        } catch (Exception e) { return new JSONObject(); }
    }
}
