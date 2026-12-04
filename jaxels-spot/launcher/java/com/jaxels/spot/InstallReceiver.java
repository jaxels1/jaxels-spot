package com.jaxels.spot;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Result of a self-update. On success Android replaces the app, and BootReceiver brings jaxels back up. */
public final class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Log.i(HomeActivity.TAG, "update install status " + status + " " + message);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Only happens if the privileged install permission is missing; show Android's confirmation as a fallback.
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); context.startActivity(confirm); }
            return;
        }
        if (status != PackageInstaller.STATUS_SUCCESS) Updater.record(context, "error", "Install failed: " + message, null);
    }
}
