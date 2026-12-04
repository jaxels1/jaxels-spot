package com.jaxels.spot;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the brain at boot and after a self-update, and reopens the eyes after an update replaced the app. */
public final class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        context.startForegroundService(new Intent(context, BrainService.class));
        Updater.schedule(context);
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            Updater.record(context, "current", "Updated to " + BuildInfo.VERSION_NAME + ".", BuildInfo.VERSION_NAME);
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setPackage(context.getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(home);
        }
    }
}
