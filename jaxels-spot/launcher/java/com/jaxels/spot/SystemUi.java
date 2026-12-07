package com.jaxels.spot;

import android.content.Context;
import android.util.Log;

/**
 * Keeps Android's status bar, notification shade and navigation buttons (back, home, recents) out of the way while
 * jaxels is on screen, so a swipe down from the top edge opens jaxels' own quick settings and nothing else. They come
 * back when another screen opens (Android's Wi-Fi settings), which needs back and home. Uses StatusBarManager.disable, which needs
 * the privileged STATUS_BAR permission and the hidden-API exemption the flash zip adds in sysconfig.
 */
final class SystemUi {
    private static final int DISABLE_EXPAND = 0x00010000, DISABLE_NOTIFICATION_ICONS = 0x00020000,
        DISABLE_NOTIFICATION_ALERTS = 0x00040000, DISABLE_SYSTEM_INFO = 0x00100000, DISABLE_HOME = 0x00200000,
        DISABLE_BACK = 0x00400000, DISABLE_CLOCK = 0x00800000,
        DISABLE_RECENT = 0x01000000, DISABLE_SEARCH = 0x02000000;
    private static final int DISABLE2_QUICK_SETTINGS = 1, DISABLE2_NOTIFICATION_SHADE = 1 << 2;

    static void lock(Context context, boolean locked) {
        try {
            Object bar = context.getSystemService("statusbar");
            int flags = locked ? DISABLE_EXPAND | DISABLE_NOTIFICATION_ICONS | DISABLE_NOTIFICATION_ALERTS | DISABLE_SYSTEM_INFO
                | DISABLE_HOME | DISABLE_BACK | DISABLE_CLOCK | DISABLE_RECENT | DISABLE_SEARCH : 0;
            bar.getClass().getMethod("disable", int.class).invoke(bar, flags);
            bar.getClass().getMethod("disable2", int.class).invoke(bar, locked ? DISABLE2_QUICK_SETTINGS | DISABLE2_NOTIFICATION_SHADE : 0);
        } catch (Exception e) {
            Log.w(HomeActivity.TAG, "status bar lock unavailable: " + e);
        }
    }

    private SystemUi() { }
}
