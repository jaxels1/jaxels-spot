package com.jaxels.spot;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.AutomaticGainControl;
import android.media.audiofx.NoiseSuppressor;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/**
 * Microphone mode: the Spot's microphone becomes a microphone of the computer it is plugged into ("hey computer, turn
 * on microphone mode"). What it hears goes over USB to the jaxels relay on that computer (tools/relay.mjs, linked to the
 * Spot's port 3128 with adb reverse), which plays it into VB-Audio Virtual Cable: programs there use "CABLE Output" as
 * their microphone. Muted, the computer gets silence. Nothing is kept, and nothing goes anywhere else.
 * It asks for Android's call clean-up (noise suppression, gain control), but on the Spot those are switched off in its
 * audio configuration (measured Dec 6 2026: "unavailable"), so the relay's player on the PC (mic-sink.ps1) does the
 * noise suppression and the even level instead.
 * (A true USB microphone was tried first, Dec 6 2026: the Spot's port switched to Android's audio source and Windows
 * took it, but Android refuses an app the step that connects the audio to it.)
 */
final class PcMic {
    private static final int RATE = 48000, RELAY = 3128;

    private final HomeActivity home;
    private final Object lock = new Object();
    private Thread worker;
    private volatile boolean wanted, muted, silent;
    private volatile long until;

    PcMic(HomeActivity home) { this.home = home; }

    /** Starts microphone mode. silent: the computer gets silence and the microphone is never opened (for checks).
     * seconds > 0: it ends by itself after that long (for checks). */
    void start(boolean silent, int seconds) {
        synchronized (lock) {
            if (wanted || worker != null) return;
            wanted = true;
            this.silent = silent;
            until = seconds > 0 ? SystemClock.elapsedRealtime() + seconds * 1000L : 0;
            worker = new Thread(this::run, "jaxels-pc-mic");
            worker.start();
        }
    }

    void stop() { wanted = false; }

    void mute(boolean on) { muted = on; }

    private void run() {
        String failure = null, ended = null;
        AudioRecord mic = null;
        NoiseSuppressor noise = null;
        AutomaticGainControl gain = null;
        Socket socket = null;
        try {
            state("connecting", null);
            JSONObject check;
            try { check = new JSONObject(get("/jaxels/mic/check")); }
            catch (Exception e) { failure = "no-relay"; return; }
            if (!check.optBoolean("ok")) { failure = check.optString("reason", "no-cable"); return; }
            if (!wanted) return;
            int size = Math.max(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), RATE / 10);
            if (!silent) {
                if (home.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { failure = "no-permission"; return; }
                mic = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2);
                if (mic.getState() != AudioRecord.STATE_INITIALIZED) { failure = "mic"; return; }
                int session = mic.getAudioSessionId();
                if (NoiseSuppressor.isAvailable()) { noise = NoiseSuppressor.create(session); if (noise != null) noise.setEnabled(true); }
                if (AutomaticGainControl.isAvailable()) { gain = AutomaticGainControl.create(session); if (gain != null) gain.setEnabled(true); }
                Log.i(HomeActivity.TAG, "pc mic: noise suppression " + (noise != null && noise.getEnabled() ? "on" : "unavailable")
                    + ", gain control " + (gain != null && gain.getEnabled() ? "on" : "unavailable"));
            }
            socket = new Socket();
            socket.connect(new InetSocketAddress("127.0.0.1", RELAY), 3000);
            socket.setTcpNoDelay(true);
            OutputStream out = socket.getOutputStream();
            out.write(("POST /jaxels/mic HTTP/1.1\r\nHost: 127.0.0.1:" + RELAY + "\r\nContent-Type: application/octet-stream\r\n"
                + "Transfer-Encoding: chunked\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            if (mic != null) mic.startRecording();
            state("on", null);
            short[] chunk = new short[RATE / 50]; // 20 ms
            byte[] bytes = new byte[chunk.length * 2];
            byte[] head = (Integer.toHexString(bytes.length) + "\r\n").getBytes(StandardCharsets.US_ASCII), tail = { '\r', '\n' };
            while (wanted) {
                if (until > 0 && SystemClock.elapsedRealtime() > until) break;
                int n;
                if (mic != null) {
                    n = mic.read(chunk, 0, chunk.length);
                    if (n <= 0) { failure = "mic"; break; }
                } else {
                    SystemClock.sleep(20);
                    n = chunk.length;
                }
                boolean quiet = muted || mic == null;
                for (int i = 0; i < chunk.length; i++) {
                    short value = quiet || i >= n ? 0 : chunk[i];
                    bytes[i * 2] = (byte) value;
                    bytes[i * 2 + 1] = (byte) (value >> 8);
                }
                try {
                    out.write(head); out.write(bytes); out.write(tail); out.flush();
                } catch (java.io.IOException e) {
                    // The relay stopped, or the cable came out.
                    ended = "relay-lost"; break;
                }
            }
            if (ended == null && failure == null) {
                try { out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII)); out.flush(); } catch (java.io.IOException ignored) { }
            }
        } catch (Throwable e) {
            Log.e(HomeActivity.TAG, "pc mic", e);
            failure = "relay-lost";
        } finally {
            if (noise != null) noise.release();
            if (gain != null) gain.release();
            if (mic != null) { try { mic.stop(); } catch (Throwable ignored) { } mic.release(); }
            if (socket != null) { try { socket.close(); } catch (Exception ignored) { } }
            synchronized (lock) { worker = null; wanted = false; }
            if (failure != null) state("failed", failure);
            else state("off", ended);
        }
    }

    /** A small GET to the relay, through the same USB link. */
    private static String get(String path) throws Exception {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", RELAY), 2000);
            socket.setSoTimeout(8000); // the relay's first look for the cable starts PowerShell: about a second
            socket.getOutputStream().write(("GET " + path + " HTTP/1.1\r\nHost: 127.0.0.1:" + RELAY + "\r\nConnection: close\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII));
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buffer = new byte[2048];
            for (int n; (n = in.read(buffer)) > 0; ) all.write(buffer, 0, n);
            String text = all.toString("UTF-8");
            int body = text.indexOf("\r\n\r\n");
            if (!text.startsWith("HTTP/1.1 200") || body < 0) throw new java.io.IOException("relay answered " + text.split("\r\n", 2)[0]);
            return text.substring(body + 4);
        }
    }

    private void state(String state, String reason) {
        try {
            JSONObject data = new JSONObject().put("state", state);
            if (reason != null) data.put("reason", reason);
            home.send("mic", data);
        } catch (JSONException ignored) { }
    }
}
