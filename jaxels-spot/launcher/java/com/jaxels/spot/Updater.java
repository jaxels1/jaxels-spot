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
import android.os.SystemClock;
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
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;

/**
 * Updates jaxels from GitHub releases, so the Spot never needs reflashing for new versions.
 * Every 6 hours (and shortly after boot) it reads the latest release of BuildInfo.REPO. The release carries
 * jaxels-spot.json ({versionCode, versionName, apk, sha256}) and the APK. A newer APK is installed silently
 * (the launcher holds INSTALL_PACKAGES as a privileged system app) only if:
 *  - its SHA-256 matches jaxels-spot.json,
 *  - it is signed with the same key as the installed launcher (Android also enforces this), and
 *  - it asks for no permission the installed launcher does not already have (a new privileged permission
 *    would need the flash zip's whitelist updated first), and
 *  - its brain, taken from the downloaded APK, starts and answers on 127.0.0.1:18199 with an empty data folder
 *    (preflight). An update that fails this is never installed.
 * It waits while music or speech plays. The APK it replaces is kept; if the new version's brain does not answer within
 * 4 minutes of its first start (trial), that APK goes back on, and the version that failed is not tried again.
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
        JSONObject held = read(new File(context.getFilesDir(), "held-back.json"));
        if (held != null && held.optInt("code") == latest) { record(context, "current", meta.optString("versionName") + " is held back: it did not start on this Spot. Waiting for a newer one.", meta.optString("versionName")); return; }
        String apkUrl = asset(assets, meta.optString("apk", "jaxels-spot.apk"));
        if (apkUrl == null) throw new IOException("release is missing " + meta.optString("apk"));
        record(context, "downloading", "Downloading " + meta.optString("versionName") + ".", meta.optString("versionName"));
        File apk = new File(context.getCacheDir(), "update.apk");
        String digest = download(apkUrl, apk);
        if (!digest.equalsIgnoreCase(meta.getString("sha256"))) throw new IOException("the download did not match its checksum");
        apply(context, apk, latest, meta.optString("versionName"));
    }

    /** Verified, tested, then installed when nothing plays; the current APK is kept for going back. */
    static void apply(Context context, File apk, int code, String name) throws Exception {
        verify(context, apk, code);
        record(context, "testing", "Testing " + name + " before installing it.", name);
        preflight(context, apk, name);
        android.media.AudioManager audio = context.getSystemService(android.media.AudioManager.class);
        if (audio != null && audio.isMusicActive()) {
            record(context, "waiting", name + " passed its test; it installs when nothing is playing.", name);
            later(context, 10 * 60_000L);
            return;
        }
        keepForGoingBack(context, code, name);
        install(context, apk, false);
        record(context, "installing", "Installing " + name + " (it passed its test).", name);
    }

    static final int PREFLIGHT_PORT = 18199;
    /** Starts the update's own brain (assets/brain.zip of the APK) with an empty data folder, on 127.0.0.1 only. */
    static void preflight(Context context, File apk, String name) throws Exception {
        File root = new File(context.getCacheDir(), "preflight"), brain = new File(root, "brain"), data = new File(root, "data");
        deleteTree(root);
        if (!brain.mkdirs() || !data.mkdirs()) throw new IOException("no room to test " + name);
        try (ZipFile zip = new ZipFile(apk)) {
            ZipEntry inner = zip.getEntry("assets/brain.zip");
            if (inner == null) throw new IOException(name + " has no brain");
            String top = brain.getCanonicalPath() + File.separator;
            try (ZipInputStream in = new ZipInputStream(zip.getInputStream(inner))) {
                for (ZipEntry e; (e = in.getNextEntry()) != null; ) {
                    File out = new File(brain, e.getName());
                    if (!out.getCanonicalPath().startsWith(top)) throw new IOException(name + " has a bad path in its brain");
                    if (e.isDirectory()) { //noinspection ResultOfMethodCallIgnored
                        out.mkdirs(); continue; }
                    //noinspection ResultOfMethodCallIgnored
                    out.getParentFile().mkdirs();
                    try (OutputStream o = new FileOutputStream(out)) { copy(in, o, null); }
                }
            }
        }
        String libs = new File(context.getApplicationInfo().nativeLibraryDir, "libjxnode.so").exists() ? context.getApplicationInfo().nativeLibraryDir : BrainService.SYSTEM_LIBS;
        ProcessBuilder builder = new ProcessBuilder(libs + "/libjxnode.so", "--use-bundled-ca", new File(brain, "server.mjs").getPath());
        Map<String, String> env = builder.environment();
        env.put("HOME", root.getPath()); env.put("TMPDIR", root.getPath()); env.put("LD_LIBRARY_PATH", libs);
        env.put("JAXELS_DATA_DIR", data.getPath()); env.put("JAXELS_HOST", "127.0.0.1"); env.put("JAXELS_PORT", String.valueOf(PREFLIGHT_PORT));
        env.put("JAXELS_AIRPLAY_PORT", String.valueOf(PREFLIGHT_PORT - 1)); env.put("JAXELS_NO_SSDP", "1"); env.put("JAXELS_NO_MDNS", "1");
        env.put("JAXELS_PREFLIGHT", "1"); env.put("JAXELS_DEVICE", "spot"); env.put("JAXELS_VERSION", name);
        env.put("TZ", java.util.TimeZone.getDefault().getID()); env.put("SSL_CERT_DIR", "/system/etc/security/cacerts");
        File log = new File(root, "brain.log");
        builder.directory(brain).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.to(log));
        long started = SystemClock.elapsedRealtime();
        Process node = builder.start();
        try {
            while (SystemClock.elapsedRealtime() - started < 90_000) {
                if (!node.isAlive()) throw new IOException(name + "'s brain stopped at once (exit " + node.exitValue() + "): " + lastLine(log));
                if (answers(PREFLIGHT_PORT)) {
                    long ms = SystemClock.elapsedRealtime() - started;
                    SystemClock.sleep(5000); // and still up a moment later
                    if (!node.isAlive() || !answers(PREFLIGHT_PORT)) throw new IOException(name + "'s brain stopped after starting: " + lastLine(log));
                    Log.i(HomeActivity.TAG, "update " + name + " passed its test: brain answered in " + ms + " ms");
                    return;
                }
                SystemClock.sleep(1500);
            }
            throw new IOException(name + "'s brain did not answer within 90 s: " + lastLine(log));
        } finally {
            node.destroy(); SystemClock.sleep(500); if (node.isAlive()) node.destroyForcibly();
            deleteTree(root);
        }
    }

    /** True when a brain on this port answers its page and its API (any answer below 500). */
    static boolean answers(int port) {
        for (String path : new String[] { "/", "/api/state" }) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
                c.setConnectTimeout(2000); c.setReadTimeout(4000);
                try { if (c.getResponseCode() >= 500) return false; } finally { c.disconnect(); }
            } catch (IOException e) { return false; }
        }
        return true;
    }

    private static String lastLine(File log) {
        try (InputStream in = new FileInputStream(log)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(); copy(in, out, null);
            // The error itself, not Node's version line or the stack under it.
            String[] lines = out.toString("UTF-8").trim().split("\n");
            String last = lines[lines.length - 1];
            for (int i = lines.length - 1; i >= 0; i--) if (lines[i].matches("^\\w*Error\\b.*")) { last = lines[i]; break; }
            return last.length() > 160 ? last.substring(0, 160) : last;
        } catch (Exception e) { return "no log"; }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    // Going back: the APK being replaced is kept as files/previous.apk, and trial.json says which version is on trial.
    private static void keepForGoingBack(Context context, int code, String name) throws Exception {
        File previous = new File(context.getFilesDir(), "previous.apk");
        try (InputStream in = new FileInputStream(context.getApplicationInfo().sourceDir); OutputStream out = new FileOutputStream(previous)) { copy(in, out, null); }
        JSONObject trial = new JSONObject().put("to", code).put("toName", name).put("from", BuildInfo.VERSION_CODE).put("fromName", BuildInfo.VERSION_NAME);
        write(new File(context.getFilesDir(), "trial.json"), trial);
    }

    /** At each start: a version on trial must answer within 4 minutes, or the one before it goes back on. */
    private static boolean onTrial;
    static synchronized void trial(Context context) {
        if (onTrial) return;
        File file = new File(context.getFilesDir(), "trial.json");
        JSONObject trial = read(file);
        if (trial == null) return;
        if (trial.optInt("to") != BuildInfo.VERSION_CODE) {
            // This is the version it came from: it went back (or the install never happened).
            if (trial.optBoolean("wentBack") && trial.optInt("from") == BuildInfo.VERSION_CODE)
                record(context, "error", trial.optString("toName") + " did not start on this Spot, so it went back to " + BuildInfo.VERSION_NAME + ". It will not be tried again.", trial.optString("toName"));
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            return;
        }
        onTrial = true;
        new Thread(() -> {
            long started = SystemClock.elapsedRealtime();
            while (SystemClock.elapsedRealtime() - started < 240_000) {
                if (answers(BrainService.PORT)) {
                    SystemClock.sleep(20_000);
                    if (answers(BrainService.PORT)) {
                        //noinspection ResultOfMethodCallIgnored
                        file.delete();
                        //noinspection ResultOfMethodCallIgnored
                        new File(context.getFilesDir(), "previous.apk").delete();
                        record(context, "current", "Updated to " + BuildInfo.VERSION_NAME + "; it passed its test and its first start.", BuildInfo.VERSION_NAME);
                        Log.i(HomeActivity.TAG, "trial passed: " + BuildInfo.VERSION_NAME + " answered");
                        return;
                    }
                }
                SystemClock.sleep(5000);
            }
            Log.w(HomeActivity.TAG, "trial failed: " + BuildInfo.VERSION_NAME + " did not answer in 4 minutes; going back to " + trial.optString("fromName"));
            try {
                trial.put("wentBack", true);
                write(file, trial);
                write(new File(context.getFilesDir(), "held-back.json"), new JSONObject().put("code", BuildInfo.VERSION_CODE).put("name", BuildInfo.VERSION_NAME));
                install(context, new File(context.getFilesDir(), "previous.apk"), true);
            } catch (Exception e) {
                Log.e(HomeActivity.TAG, "going back failed", e);
                record(context, "error", BuildInfo.VERSION_NAME + " did not start, and going back failed: " + e.getMessage(), null);
            }
        }, "jaxels-trial").start();
    }

    private static JSONObject read(File file) {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(); copy(in, out, null);
            return new JSONObject(out.toString("UTF-8"));
        } catch (Exception e) { return null; }
    }
    private static void write(File file, JSONObject value) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) { out.write(value.toString().getBytes(StandardCharsets.UTF_8)); }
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

    private static void install(Context context, File apk, boolean goingBack) throws IOException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        // Going back installs a lower version code: Android allows it on a debuggable build (the Spot's LineageOS is
        // userdebug) when the installer asks; the call is a system API, so it is reached by reflection.
        if (goingBack) {
            try { PackageInstaller.SessionParams.class.getMethod("setRequestDowngrade", boolean.class).invoke(params, true); }
            catch (ReflectiveOperationException e) {
                try { java.lang.reflect.Field flags = PackageInstaller.SessionParams.class.getField("installFlags"); flags.setInt(params, flags.getInt(params) | 0x80); }
                catch (ReflectiveOperationException again) { throw new IOException("this Android does not let jaxels go back a version"); }
            }
        }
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

    static String downloadTo(String url, File target) throws Exception { return download(url, target); }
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
