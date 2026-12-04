package com.jaxels.spot;

import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;

import java.io.InputStream;
import java.util.Arrays;

/**
 * The loading lights, drawn natively while the brain starts and the page loads. They pick up where Android's boot
 * animation left off: it plays the same frames (assets/boot/loop, rendered from the eyes' own shell), so the screen
 * never changes look between boot, launcher and page. If the frames are missing it draws the lights itself.
 */
final class LoadingView extends View {
    private static final int FPS = 30;
    private static final float PERIOD = .9f; // seconds for the light to go once around
    private static final int[] ICE = { 83, 220, 255 };

    private volatile Bitmap[] frames;
    private final Paint image = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG), light = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Rect target = new Rect();
    private volatile long started;
    private boolean running;

    LoadingView(Context context) {
        super(context);
        setBackgroundColor(Color.BLACK);
        new Thread(() -> load(context.getAssets()), "jaxels-loading").start();
        start();
    }

    private void load(AssetManager assets) {
        try {
            String[] names = assets.list("boot/loop");
            if (names == null || names.length == 0) return;
            Arrays.sort(names);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inPreferredConfig = Bitmap.Config.RGB_565; // black background, no alpha: half the memory
            Bitmap[] decoded = new Bitmap[names.length];
            for (int i = 0; i < names.length; i++) {
                try (InputStream in = assets.open("boot/loop/" + names[i])) { decoded[i] = BitmapFactory.decodeStream(in, null, options); }
                if (decoded[i] == null) return;
            }
            frames = decoded;
            postInvalidateOnAnimation();
        } catch (Exception e) {
            Log.w(HomeActivity.TAG, "loading frames unavailable; drawing the lights instead", e);
        }
    }

    void start() { if (!running) { running = true; started = SystemClock.uptimeMillis(); postInvalidateOnAnimation(); } }

    void stop() { running = false; }

    /** Seconds into the current trip around the ring, so the page can carry on from the same point. */
    float phase() { return ((SystemClock.uptimeMillis() - started) / 1000f) % PERIOD; }

    @Override
    protected void onDraw(Canvas canvas) {
        float seconds = (SystemClock.uptimeMillis() - started) / 1000f;
        int size = Math.min(getWidth(), getHeight()), left = (getWidth() - size) / 2, top = (getHeight() - size) / 2;
        Bitmap[] f = frames;
        if (f != null) {
            target.set(left, top, left + size, top + size);
            canvas.drawBitmap(f[(int) (seconds * FPS) % f.length], null, target, image);
        } else {
            drawLights(canvas, left, top, size / 480f, seconds);
        }
        if (running) postInvalidateOnAnimation();
    }

    /** Same geometry as the shell's loading state: eight lights on a ring, the top and bottom ones shaped like eyes. */
    private void drawLights(Canvas canvas, float left, float top, float scale, float seconds) {
        float phase = seconds * 8 / PERIOD;
        canvas.save();
        canvas.translate(left, top);
        canvas.scale(scale, scale);
        for (int i = 0; i < 8; i++) {
            double angle = i * Math.PI / 4 - Math.PI / 2;
            float x = 240 + (float) (53 * Math.cos(angle)), y = 240 + (float) (53 * Math.sin(angle));
            float ink = intensity(i, phase), w = i % 4 == 0 ? 14 : 12, h = i % 4 == 0 ? 15 : 12, r = i % 4 == 0 ? 5.3f : 1.6f;
            int color = Color.rgb(Math.round(ICE[0] * ink), Math.round(ICE[1] * ink), Math.round(ICE[2] * ink));
            light.setColor(color);
            light.setShadowLayer(9, 0, 0, Color.argb(140, Color.red(color), Color.green(color), Color.blue(color)));
            canvas.drawRoundRect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, r, r, light);
        }
        canvas.restore();
    }

    private static float intensity(int index, float phase) {
        float distance = Math.abs(((index - phase % 8 + 12) % 8) - 4);
        return .30f + .70f * Math.max(0, 1 - distance / 2.15f);
    }
}
