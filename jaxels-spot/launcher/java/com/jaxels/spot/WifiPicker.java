package com.jaxels.spot;

import android.Manifest;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The Wi-Fi picker on the settings page (Settings, Wi-Fi, Independent): the networks nearby, joining one, forgetting one.
 * jaxels is a system app, so WifiManager's addNetwork, enableNetwork and removeNetwork still work for it on Android 11.
 * Android shows nearby networks only to apps with the location permission: without it the Spot asks for it on its screen.
 * Every answer is a JSON string; a failure carries "error" with a plain sentence for the settings page.
 */
final class WifiPicker {
    private static final long SCAN_EVERY_MS = 15_000;
    private final HomeActivity home;
    private final WifiManager wifi;
    private long scanned;

    WifiPicker(HomeActivity home) {
        this.home = home;
        wifi = home.getApplicationContext().getSystemService(WifiManager.class);
    }

    /** { enabled, current, networks: [{ ssid, bars 0-4, secure, saved }], scanning, needsPermission }. */
    String networks() {
        JSONObject out = new JSONObject();
        try {
            out.put("enabled", wifi.isWifiEnabled());
            out.put("current", currentSsid());
            if (!home.has(Manifest.permission.ACCESS_FINE_LOCATION)) {
                home.askFor(Manifest.permission.ACCESS_FINE_LOCATION);
                return out.put("needsPermission", true).put("networks", new JSONArray()).toString();
            }
            long now = System.currentTimeMillis();
            boolean scanning = false;
            if (wifi.isWifiEnabled() && now - scanned > SCAN_EVERY_MS) { scanned = now; scanning = wifi.startScan(); }
            Set<String> saved = savedSsids();
            // One row per network name: its strongest access point.
            Map<String, ScanResult> best = new LinkedHashMap<>();
            for (ScanResult result : wifi.getScanResults()) {
                if (result.SSID == null || result.SSID.isEmpty()) continue;
                ScanResult before = best.get(result.SSID);
                if (before == null || result.level > before.level) best.put(result.SSID, result);
            }
            List<ScanResult> sorted = new ArrayList<>(best.values());
            sorted.sort((a, b) -> b.level - a.level);
            JSONArray list = new JSONArray();
            for (ScanResult result : sorted) {
                list.put(new JSONObject().put("ssid", result.SSID).put("bars", bars(result.level))
                    .put("secure", kind(result.capabilities)).put("saved", saved.contains(result.SSID)));
            }
            return out.put("networks", list).put("scanning", scanning).toString();
        } catch (Exception e) {
            Log.e(HomeActivity.TAG, "wifi list", e);
            return error("Android did not give the Wi-Fi list: " + e.getMessage());
        }
    }

    /** Joins a network: with a password for a new or changed one; without, a saved one or an open one. */
    String join(String ssid, String password) {
        if (ssid == null || ssid.isEmpty() || ssid.length() > 32) return error("Choose a network.");
        password = password == null ? "" : password;
        try {
            if (!wifi.isWifiEnabled()) wifi.setWifiEnabled(true);
            String security = securityOf(ssid);
            if ("enterprise".equals(security)) return error(ssid + " needs a company sign-in: join it from Android's Wi-Fi screen (the Wi-Fi button in quick settings).");
            if ("wep".equals(security)) return error(ssid + " uses old WEP security, which jaxels does not join. Android's Wi-Fi screen can.");
            WifiConfiguration known = saved(ssid);
            int id;
            if (known != null && password.isEmpty()) id = known.networkId;
            else {
                if (!"open".equals(security) && password.length() < 8) return error("Enter the Wi-Fi password for " + ssid + " (8 characters or more).");
                if (known != null) wifi.removeNetwork(known.networkId);
                WifiConfiguration config = new WifiConfiguration();
                config.SSID = quote(ssid);
                if ("open".equals(security)) config.setSecurityParams(WifiConfiguration.SECURITY_TYPE_OPEN);
                else {
                    config.setSecurityParams("sae".equals(security) ? WifiConfiguration.SECURITY_TYPE_SAE : WifiConfiguration.SECURITY_TYPE_PSK);
                    config.preSharedKey = quote(password);
                }
                id = wifi.addNetwork(config);
                if (id < 0) return error("Android would not add " + ssid + ".");
            }
            if (!wifi.enableNetwork(id, true)) return error("Android would not switch to " + ssid + ".");
            wifi.reconnect();
            Log.i(HomeActivity.TAG, "wifi joining a network");
            return new JSONObject().put("ok", true).put("ssid", ssid).toString();
        } catch (Exception e) {
            Log.e(HomeActivity.TAG, "wifi join", e);
            return error("Android could not join " + ssid + ": " + e.getMessage());
        }
    }

    /** Forgets a saved network (its password too). */
    String forget(String ssid) {
        try {
            WifiConfiguration known = saved(ssid);
            if (known == null) return error(ssid + " is not saved on the Spot.");
            if (!wifi.removeNetwork(known.networkId)) return error("Android would not forget " + ssid + ".");
            return new JSONObject().put("ok", true).toString();
        } catch (Exception e) {
            Log.e(HomeActivity.TAG, "wifi forget", e);
            return error("Android could not forget " + ssid + ": " + e.getMessage());
        }
    }

    private String currentSsid() {
        WifiInfo info = wifi.getConnectionInfo();
        String ssid = info == null ? "" : unquote(info.getSSID());
        return WifiManager.UNKNOWN_SSID.equals(ssid) || "<unknown ssid>".equals(ssid) ? "" : ssid;
    }

    private Set<String> savedSsids() {
        Set<String> names = new HashSet<>();
        try { for (WifiConfiguration config : wifi.getConfiguredNetworks()) names.add(unquote(config.SSID)); }
        catch (SecurityException ignored) { }
        return names;
    }

    private WifiConfiguration saved(String ssid) {
        try { for (WifiConfiguration config : wifi.getConfiguredNetworks()) if (ssid.equals(unquote(config.SSID))) return config; }
        catch (SecurityException ignored) { }
        return null;
    }

    /** The security of a network in range (open, psk, sae, wep or enterprise); psk when it is not in range. */
    private String securityOf(String ssid) {
        try { for (ScanResult result : wifi.getScanResults()) if (ssid.equals(result.SSID)) return kind(result.capabilities); }
        catch (SecurityException ignored) { }
        return "psk";
    }

    private static String kind(String capabilities) {
        String c = capabilities == null ? "" : capabilities;
        if (c.contains("EAP")) return "enterprise";
        if (c.contains("PSK")) return "psk";  // WPA2 and WPA2/WPA3 mixed
        if (c.contains("SAE")) return "sae";  // WPA3 only
        if (c.contains("WEP")) return "wep";
        return "open";
    }

    /** Signal as 0 to 4 bars, from the strength in dBm. */
    private static int bars(int level) { return level >= -55 ? 4 : level >= -66 ? 3 : level >= -77 ? 2 : level >= -88 ? 1 : 0; }

    private static String quote(String text) { return "\"" + text + "\""; }

    private static String unquote(String text) {
        if (text == null) return "";
        return text.length() >= 2 && text.startsWith("\"") && text.endsWith("\"") ? text.substring(1, text.length() - 1) : text;
    }

    private static String error(String message) {
        try { return new JSONObject().put("error", message).toString(); } catch (JSONException e) { return "{\"error\":\"Wi-Fi failed.\"}"; }
    }
}
