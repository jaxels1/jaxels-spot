package com.jaxels.spot;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.io.File;

/**
 * Runs an update from a given address through every step the GitHub updater uses (checksum, signature, permissions,
 * test run, waiting, keeping the old APK, trial and going back), to try those steps without publishing a release.
 * Only a caller holding INSTALL_PACKAGES can send it (Android's shell over USB can; ordinary apps cannot):
 *   adb shell am broadcast -n com.jaxels.spot/.UpdateTestReceiver --es url http://127.0.0.1:18300/x.apk --es sha256 ... --ei code 28 --es name 0.3.1
 */
public final class UpdateTestReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String url = intent.getStringExtra("url"), sha = intent.getStringExtra("sha256"), name = intent.getStringExtra("name");
        int code = intent.getIntExtra("code", 0);
        if (url == null || sha == null || name == null || code <= BuildInfo.VERSION_CODE) { Log.w(HomeActivity.TAG, "update test: url, sha256, name and a newer code are needed"); return; }
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                File apk = new File(context.getCacheDir(), "update.apk");
                String digest = Updater.downloadTo(url, apk);
                if (!digest.equalsIgnoreCase(sha)) throw new java.io.IOException("the download did not match its checksum");
                Updater.apply(context, apk, code, name);
                Log.i(HomeActivity.TAG, "update test: " + name + " handed to the installer");
            } catch (Exception e) {
                Log.w(HomeActivity.TAG, "update test: " + e.getMessage());
                Updater.record(context, "error", e.getMessage(), name);
            } finally { pending.finish(); }
        }, "jaxels-update-test").start();
    }
}
