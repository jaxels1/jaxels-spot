package com.jaxels.spot;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * "Stop" with no wake word: microWakeWord's "stop" model (Kevin Ahrendt, Apache-2.0; the one Home Assistant Voice uses
 * while a timer rings), heard on the Spot itself. Plain Java, no extra runtime: TensorFlow Lite's micro audio frontend
 * (window, fixed-point kissfft, mel filterbank, noise reduction, PCAN gain control, log scale), with ESPHome's settings,
 * and the model's int8 layers with TensorFlow Lite's own integer arithmetic. Checked against TensorFlow (work/verify-stop):
 * the same features and the same scores, number for number.
 * Feed 16 kHz mono 16-bit sound to {@link #feed}; it answers true when "stop" was heard. Nothing is kept.
 */
final class StopWord {
    // ---- the frontend (tensorflow/lite/experimental/microfrontend), 30 ms windows every 10 ms, 40 channels ----
    private static final int RATE = 16000, WINDOW = 480, STEP = 160, FFT = 512, CHANNELS = 40;
    private final short[] coefficients = new short[WINDOW], windowIn = new short[WINDOW], windowed = new short[WINDOW];
    private int used;
    private final short[] twr = new short[FFT / 2], twi = new short[FFT / 2], superR = new short[FFT / 4], superI = new short[FFT / 4];
    private final int[] factors = new int[16];
    private final short[] bufR = new short[FFT / 2], bufI = new short[FFT / 2], inR = new short[FFT / 2], inI = new short[FFT / 2];
    private final short[] outR = new short[FFT / 2 + 1], outI = new short[FFT / 2 + 1];
    private int startIndex, endIndex;
    private final int[] chanFreqStart = new int[CHANNELS + 1], chanWidth = new int[CHANNELS + 1], chanWeightStart = new int[CHANNELS + 1];
    private short[] weights, unweights;
    private final long[] work = new long[CHANNELS + 1];
    private final long[] estimate = new long[CHANNELS];
    private static final int NR_BITS = 14, SMOOTHING_BITS = 10, EVEN = (int) (0.025f * (1 << NR_BITS)), ODD = (int) (0.06f * (1 << NR_BITS)),
        MIN_REMAINING = (int) (0.05f * (1 << NR_BITS));
    private final short[] gainLut = new short[4 * 32 - 3];
    private static final int CORRECTION_BITS = 3; // MostSignificantBit(512) - 1 - kFilterbankBits / 2
    private static final int SNR_SHIFT = 21 - CORRECTION_BITS - 12;
    private static final int[] LOG_LUT = { 0, 224, 442, 654, 861, 1063, 1259, 1450, 1636, 1817, 1992, 2163, 2329, 2490, 2646, 2797, 2944, 3087, 3224,
        3358, 3487, 3611, 3732, 3848, 3960, 4068, 4172, 4272, 4368, 4460, 4549, 4633, 4714, 4791, 4864, 4934, 5001, 5063, 5123, 5178, 5231, 5280,
        5326, 5368, 5408, 5444, 5477, 5507, 5533, 5557, 5578, 5595, 5610, 5622, 5631, 5637, 5640, 5641, 5638, 5633, 5626, 5615, 5602, 5586, 5568,
        5547, 5524, 5498, 5470, 5439, 5406, 5370, 5332, 5291, 5249, 5203, 5156, 5106, 5054, 5000, 4944, 4885, 4825, 4762, 4697, 4630, 4561, 4490,
        4416, 4341, 4264, 4184, 4103, 4020, 3935, 3848, 3759, 3668, 3575, 3481, 3384, 3286, 3186, 3084, 2981, 2875, 2768, 2659, 2549, 2437, 2323,
        2207, 2090, 1971, 1851, 1729, 1605, 1480, 1353, 1224, 1094, 963, 830, 695, 559, 421, 282, 142, 0, 0 };
    /** The last window's 40 features, as the frontend gives them (0 to about 670). For the checks. */
    final int[] features = new int[CHANNELS];

    // ---- the model ----
    private final Layer conv1, dw1, conv2, dw2a, dw2b, conv3, dw3, conv4, dense;
    private final float logisticScale; private final int logisticZero;
    private final byte[] s5, s6, s7, s8, s9; // the streams' remembered rows
    private final byte[] input = new byte[3 * CHANNELS];
    private int inputRows;
    /** The last score (0-255), the highest since reset, and how many scores so far. For the checks. */
    int probability, peak, scores;
    private final int[] recent = new int[5];
    // ESPHome's cool-off, in 10 ms feature slices: 1 s after a detection (MIN_SLICES_BEFORE_DETECTION); 0.3 s when listening
    // starts, since the model starts from silence.
    private static final int AFTER_DETECTION = -100, AT_START = -30;
    private int recentAt, ignore = AT_START;
    static final int CUTOFF = 127; // ESPHome: probability_cutoff 0.5 of 255, averaged over 5 scores (sliding_window_size)

    StopWord(byte[] model) {
        // Window: a Hann window in fixed point (window_util.c).
        final float arg = (float) (Math.PI * 2.0 / ((float) WINDOW));
        for (int i = 0; i < WINDOW; i++) {
            float value = (float) (0.5 - (0.5 * Math.cos(arg * (i + 0.5))));
            coefficients[i] = (short) Math.floor(value * (1 << 12) + 0.5);
        }
        // kissfft, 256-point complex (fixed point, 16 bits) and the real-input twiddles.
        int n = FFT / 2;
        for (int i = 0; i < n; i++) { double phase = -2 * Math.PI * i / n; twr[i] = (short) Math.floor(.5 + 32767 * Math.cos(phase)); twi[i] = (short) Math.floor(.5 + 32767 * Math.sin(phase)); }
        for (int i = 0; i < n / 2; i++) { double phase = -Math.PI * ((double) (i + 1) / n + .5); superR[i] = (short) Math.floor(.5 + 32767 * Math.cos(phase)); superI[i] = (short) Math.floor(.5 + 32767 * Math.sin(phase)); }
        { int p = 4, left = n, at = 0; double floorSqrt = Math.floor(Math.sqrt(n));
            do { while (left % p != 0) { p = p == 4 ? 2 : p == 2 ? 3 : p + 2; if (p > floorSqrt) p = left; } left /= p; factors[at++] = p; factors[at++] = left; } while (left > 1); }
        filterbank();
        pcanLut();
        // The model's layers, from stop.jxw (written from stop.tflite by work/stop-model/export.py).
        ByteBuffer b = ByteBuffer.wrap(model).order(ByteOrder.LITTLE_ENDIAN);
        if (model.length < 8 || model[0] != 'J' || model[1] != 'X' || model[2] != 'S' || model[3] != 'W' || model[4] != '1') throw new IllegalArgumentException("not a stop model");
        b.position(8);
        conv1 = new Layer(b); dw1 = new Layer(b); conv2 = new Layer(b); dw2a = new Layer(b); dw2b = new Layer(b); conv3 = new Layer(b); dw3 = new Layer(b); conv4 = new Layer(b); dense = new Layer(b);
        logisticScale = b.getFloat(); logisticZero = b.getInt();
        s5 = state(b); s6 = state(b); s7 = state(b); s8 = state(b); s9 = state(b);
    }

    private static byte[] state(ByteBuffer b) { byte[] s = new byte[b.getInt()]; b.get(s); return s; }

    /** Feeds sound; true when "stop" was just heard. */
    boolean feed(short[] samples, int count) {
        boolean heard = false;
        int at = 0;
        while (at < count) {
            int take = Math.min(WINDOW - used, count - at);
            System.arraycopy(samples, at, windowIn, used, take);
            used += take; at += take;
            if (used < WINDOW) break;
            frame();
            System.arraycopy(windowIn, STEP, windowIn, 0, WINDOW - STEP);
            used -= STEP;
            for (int i = 0; i < CHANNELS; i++) {
                int value = (features[i] * 256 + 333) / 666 - 128;
                input[inputRows * CHANNELS + i] = (byte) Math.max(-128, Math.min(127, value));
            }
            if (++inputRows == 3) { inputRows = 0; if (infer()) heard = true; }
        }
        return heard;
    }

    /** Forgets what it heard (a new listening). */
    void reset() {
        used = 0; inputRows = 0; java.util.Arrays.fill(estimate, 0); java.util.Arrays.fill(windowIn, (short) 0);
        for (byte[] s : new byte[][] { s5, s6, s7, s8, s9 }) java.util.Arrays.fill(s, (byte) -128);
        java.util.Arrays.fill(recent, 0); ignore = AT_START; peak = 0;
    }

    // ------------------------------------------------------------------ frontend
    private void frame() {
        int max = 0;
        for (int i = 0; i < WINDOW; i++) {
            short v = (short) ((windowIn[i] * coefficients[i]) >> 12);
            windowed[i] = v;
            int a = v < 0 ? (short) -v : v;
            if (a > max) max = a;
        }
        int shift = 15 - msb(max);
        // Real input as 256 complex pairs, scaled up for resolution, zero-padded to 512.
        for (int k = 0; k < FFT / 2; k++) {
            int i0 = 2 * k, i1 = 2 * k + 1;
            inR[k] = i0 < WINDOW ? (short) (windowed[i0] << shift) : 0;
            inI[k] = i1 < WINDOW ? (short) (windowed[i1] << shift) : 0;
        }
        work(bufR, bufI, 0, inR, inI, 0, 1, 0);
        fftr();
        // Energy, then the mel channels.
        long[] energy = new long[FFT / 2 + 1];
        for (int i = startIndex; i < endIndex; i++) { int r = outR[i], im = outI[i]; energy[i] = (long) (r * r + im * im); }
        long weighted = 0, unweighted = 0;
        for (int c = 0; c <= CHANNELS; c++) {
            int f = chanFreqStart[c], w = chanWeightStart[c];
            for (int j = 0; j < chanWidth[c]; j++) { weighted += weights[w + j] * energy[f + j]; unweighted += unweights[w + j] * energy[f + j]; }
            work[c] = weighted; weighted = unweighted; unweighted = 0;
        }
        long[] signal = new long[CHANNELS];
        for (int i = 0; i < CHANNELS; i++) signal[i] = (sqrt64(work[i + 1]) & 0xFFFFFFFFL) >>> shift;
        // Noise reduction (noise_reduction.c).
        for (int i = 0; i < CHANNELS; i++) {
            long smoothing = (i & 1) == 0 ? EVEN : ODD, oneMinus = (1 << NR_BITS) - smoothing;
            long scaledUp = (signal[i] << SMOOTHING_BITS) & 0xFFFFFFFFL;
            long est = ((scaledUp * smoothing + estimate[i] * oneMinus) >>> NR_BITS) & 0xFFFFFFFFL;
            estimate[i] = est;
            if (est > scaledUp) est = scaledUp;
            long floor = (signal[i] * MIN_REMAINING) >>> NR_BITS & 0xFFFFFFFFL;
            long subtracted = (scaledUp - est) >>> SMOOTHING_BITS;
            signal[i] = subtracted > floor ? subtracted : floor;
        }
        // PCAN gain control (pcan_gain_control.c).
        for (int i = 0; i < CHANNELS; i++) {
            long gain = wideDynamic(estimate[i]) & 0xFFFFFFFFL;
            long snr = ((signal[i] * gain) >>> SNR_SHIFT) & 0xFFFFFFFFL;
            signal[i] = snr < (2 << 12) ? (snr * snr) >>> (2 + 2 * 12 - 6) : (snr >>> (12 - 6)) - (1 << 6);
            signal[i] &= 0xFFFFFFFFL;
        }
        // Log scale (log_scale.c).
        for (int i = 0; i < CHANNELS; i++) {
            long value = (signal[i] << CORRECTION_BITS) & 0xFFFFFFFFL;
            value = value > 1 ? log(value) : 0;
            features[i] = (int) Math.min(value, 0xFFFF);
        }
    }

    /**
     * On the Spot, for the checks: how long "stop" takes to run against the sound's length, and what it hears.
     * adb shell CLASSPATH=<apk> app_process / com.jaxels.spot.StopWord <stop.jxw> <16 kHz 16-bit pcm>...
     */
    public static void main(String[] args) throws Exception {
        StopWord stop = new StopWord(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(args[0])));
        for (int i = 1; i < args.length; i++) {
            byte[] bytes = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(args[i]));
            short[] pcm = new short[bytes.length / 2];
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
            stop.reset();
            int heard = 0, best = 0, before = stop.scores;
            short[] chunk = new short[1280];
            long began = System.nanoTime();
            for (int at = 0; at + chunk.length <= pcm.length; at += chunk.length) {
                System.arraycopy(pcm, at, chunk, 0, chunk.length);
                if (stop.feed(chunk, chunk.length)) heard++;
            }
            double took = (System.nanoTime() - began) / 1e6, length = pcm.length / 16.0;
            best = stop.peak;
            System.out.printf(java.util.Locale.ROOT, "%s: heard %d, best score %d, %d scores, %.1f ms for %.0f ms of sound (%.2f%%)%n",
                java.nio.file.Paths.get(args[i]).getFileName(), heard, best, stop.scores - before, took, length, 100 * took / length);
        }
    }

    private static int msb(long n) { return 64 - Long.numberOfLeadingZeros(n); }

    private static long sqrt32(long num) {
        if (num == 0) return 0;
        long res = 0;
        int maxBit = (32 - msb(num)) | 1;
        long bit = 1L << (31 - maxBit);
        int iterations = (31 - maxBit) / 2 + 1;
        while (iterations-- > 0) {
            if (num >= res + bit) { num -= res + bit; res = (res >>> 1) + bit; } else res >>>= 1;
            bit >>>= 2;
        }
        if (num > res && res != 0xFFFF) ++res;
        return res & 0xFFFF;
    }

    private static long sqrt64(long num) {
        if ((num >>> 32) == 0) return sqrt32(num);
        long res = 0;
        int maxBit = (64 - msb(num)) | 1;
        long bit = 1L << (63 - maxBit);
        int iterations = (63 - maxBit) / 2 + 1;
        while (iterations-- > 0) {
            if (Long.compareUnsigned(num, res + bit) >= 0) { num -= res + bit; res = (res >>> 1) + bit; } else res >>>= 1;
            bit >>>= 2;
        }
        if (Long.compareUnsigned(num, res) > 0 && res != 0xFFFFFFFFL) ++res;
        return res;
    }

    private static float freqToMel(float freq) { return (float) (1127.0 * Math.log1p(freq / 700.0)); }

    private void filterbank() {
        final int channels = CHANNELS + 1;
        float[] center = new float[channels];
        float melLow = freqToMel(125.0f), melHi = freqToMel(7500.0f), span = melHi - melLow, spacing = span / ((float) channels);
        for (int i = 0; i < channels; i++) center[i] = melLow + (spacing * (i + 1));
        float hzPerSbin = (float) (0.5 * RATE / ((float) (FFT / 2 + 1) - 1));
        startIndex = (int) (1.5 + 125.0f / hzPerSbin);
        int[] actualStart = new int[channels], actualWidth = new int[channels];
        int freqStart = startIndex, total = 0;
        for (int c = 0; c < channels; c++) {
            int f = freqStart;
            while (freqToMel(f * hzPerSbin) <= center[c]) ++f;
            actualStart[c] = freqStart; actualWidth[c] = f - freqStart;
            chanFreqStart[c] = freqStart; chanWidth[c] = f - freqStart; chanWeightStart[c] = total; total += f - freqStart;
            freqStart = f;
        }
        weights = new short[total]; unweights = new short[total];
        for (int c = 0; c < channels; c++) {
            int frequency = actualStart[c];
            float denom = c == 0 ? melLow : center[c - 1];
            for (int j = 0; j < actualWidth[c]; j++, frequency++) {
                float weight = (center[c] - freqToMel(frequency * hzPerSbin)) / (center[c] - denom);
                weights[chanWeightStart[c] + j] = (short) Math.floor(weight * (1 << 12) + 0.5);
                unweights[chanWeightStart[c] + j] = (short) Math.floor((1.0 - weight) * (1 << 12) + 0.5);
            }
            if (frequency > endIndex) endIndex = frequency;
        }
    }

    private short pcanGain(int inputBits, long x) {
        float xf = ((float) x) / (1L << inputBits);
        float gain = (float) ((1L << 21) * (float) Math.pow(xf + 80.0f, -0.95f));
        return gain > 0x7FFF ? 0x7FFF : (short) (gain + 0.5f);
    }

    private void pcanLut() {
        int inputBits = SMOOTHING_BITS - CORRECTION_BITS;
        gainLut[0] = pcanGain(inputBits, 0); gainLut[1] = pcanGain(inputBits, 1);
        for (int interval = 2; interval <= 32; ++interval) {
            long x0 = 1L << (interval - 1), x1 = x0 + (x0 >> 1), x2 = interval == 32 ? x0 + (x0 - 1) : 2 * x0;
            short y0 = pcanGain(inputBits, x0), y1 = pcanGain(inputBits, x1), y2 = pcanGain(inputBits, x2);
            int diff1 = y1 - y0, diff2 = y2 - y0, a1 = 4 * diff1 - diff2, a2 = diff2 - a1;
            gainLut[4 * interval - 6] = y0; gainLut[4 * interval - 5] = (short) a1; gainLut[4 * interval - 4] = (short) a2;
        }
    }

    private int wideDynamic(long x) {
        if (x <= 2) return gainLut[(int) x];
        int interval = msb(x), base = 4 * interval - 6;
        int frac = (int) ((interval < 11 ? (x << (11 - interval)) : (x >>> (interval - 11))) & 0x3FF);
        int result = (gainLut[base + 2] * frac) >> 5;
        result += gainLut[base + 1] << 5;
        result *= frac;
        result = (result + (1 << 14)) >> 15;
        result += gainLut[base];
        return (short) result;
    }

    private static long log(long x) {
        int integer = msb(x) - 1;
        int frac = (int) (x - (1L << integer));
        if (integer < 16) frac <<= 16 - integer; else frac >>= integer - 16;
        int baseSeg = frac >>> 9;
        int c0 = LOG_LUT[baseSeg], c1 = LOG_LUT[baseSeg + 1], segBase = 512 * baseSeg;
        int relPos = ((c1 - c0) * (frac - segBase)) >> 16;
        long fraction = (frac + c0 + relPos) & 0xFFFFFFFFL;
        long log2 = (((long) integer << 16) + fraction) & 0xFFFFFFFFL;
        long loge = ((45426L * log2 + 32768) >>> 16) & 0xFFFFFFFFL;
        return (((loge << 6) & 0xFFFFFFFFL) + 32768) >>> 16;
    }

    // kissfft in 16-bit fixed point (kiss_fft.c, kiss_fftr.c), as TensorFlow builds it.
    private static short sround(int x) { return (short) ((x + (1 << 14)) >> 15); }
    private static short div(short x, int k) { return sround(x * (32767 / k)); }

    private void work(short[] oR, short[] oI, int o, short[] fR, short[] fI, int f, int fstride, int fi) {
        int p = factors[fi], m = factors[fi + 1], end = o + p * m, begin = o;
        if (m == 1) { do { oR[o] = fR[f]; oI[o] = fI[f]; f += fstride; } while (++o != end); }
        else { do { work(oR, oI, o, fR, fI, f, fstride * p, fi + 2); f += fstride; } while ((o += m) != end); }
        if (p == 4) bfly4(oR, oI, begin, fstride, m);
        else if (p == 2) bfly2(oR, oI, begin, fstride, m);
        else throw new IllegalStateException("radix " + p);
    }

    private void bfly2(short[] r, short[] im, int o, int fstride, int m) {
        int o2 = o + m, tw = 0;
        do {
            r[o] = div(r[o], 2); im[o] = div(im[o], 2); r[o2] = div(r[o2], 2); im[o2] = div(im[o2], 2);
            short tr = sround(r[o2] * twr[tw] - im[o2] * twi[tw]), ti = sround(r[o2] * twi[tw] + im[o2] * twr[tw]);
            tw += fstride;
            r[o2] = (short) (r[o] - tr); im[o2] = (short) (im[o] - ti);
            r[o] = (short) (r[o] + tr); im[o] = (short) (im[o] + ti);
            ++o2; ++o;
        } while (--m > 0);
    }

    private void bfly4(short[] r, short[] im, int o, int fstride, int m) {
        int t1 = 0, t2 = 0, t3 = 0, k = m, m2 = 2 * m, m3 = 3 * m;
        do {
            r[o] = div(r[o], 4); im[o] = div(im[o], 4); r[o + m] = div(r[o + m], 4); im[o + m] = div(im[o + m], 4);
            r[o + m2] = div(r[o + m2], 4); im[o + m2] = div(im[o + m2], 4); r[o + m3] = div(r[o + m3], 4); im[o + m3] = div(im[o + m3], 4);
            short s0r = sround(r[o + m] * twr[t1] - im[o + m] * twi[t1]), s0i = sround(r[o + m] * twi[t1] + im[o + m] * twr[t1]);
            short s1r = sround(r[o + m2] * twr[t2] - im[o + m2] * twi[t2]), s1i = sround(r[o + m2] * twi[t2] + im[o + m2] * twr[t2]);
            short s2r = sround(r[o + m3] * twr[t3] - im[o + m3] * twi[t3]), s2i = sround(r[o + m3] * twi[t3] + im[o + m3] * twr[t3]);
            short s5r = (short) (r[o] - s1r), s5i = (short) (im[o] - s1i);
            r[o] = (short) (r[o] + s1r); im[o] = (short) (im[o] + s1i);
            short s3r = (short) (s0r + s2r), s3i = (short) (s0i + s2i), s4r = (short) (s0r - s2r), s4i = (short) (s0i - s2i);
            r[o + m2] = (short) (r[o] - s3r); im[o + m2] = (short) (im[o] - s3i);
            t1 += fstride; t2 += fstride * 2; t3 += fstride * 3;
            r[o] = (short) (r[o] + s3r); im[o] = (short) (im[o] + s3i);
            r[o + m] = (short) (s5r + s4i); im[o + m] = (short) (s5i - s4r);
            r[o + m3] = (short) (s5r - s4i); im[o + m3] = (short) (s5i + s4r);
            ++o;
        } while (--k > 0);
    }

    private void fftr() {
        int n = FFT / 2;
        short dcR = div(bufR[0], 2), dcI = div(bufI[0], 2);
        outR[0] = (short) (dcR + dcI); outR[n] = (short) (dcR - dcI); outI[0] = 0; outI[n] = 0;
        for (int k = 1; k <= n / 2; ++k) {
            short pkR = div(bufR[k], 2), pkI = div(bufI[k], 2);
            short pnkR = div(bufR[n - k], 2), pnkI = div((short) -bufI[n - k], 2);
            short f1r = (short) (pkR + pnkR), f1i = (short) (pkI + pnkI), f2r = (short) (pkR - pnkR), f2i = (short) (pkI - pnkI);
            short twR = sround(f2r * superR[k - 1] - f2i * superI[k - 1]), twI = sround(f2r * superI[k - 1] + f2i * superR[k - 1]);
            outR[k] = (short) ((f1r + twR) >> 1); outI[k] = (short) ((f1i + twI) >> 1);
            outR[n - k] = (short) ((f1r - twR) >> 1); outI[n - k] = (short) ((twI - f1i) >> 1);
        }
    }

    // ------------------------------------------------------------------ model
    /** One int8 layer: 0 convolution over time (all channels), 1 depthwise over time, 2 fully connected. */
    private static final class Layer {
        final int kind, k, in, out, inZero, outZero, min, max;
        final byte[] w; final int[] bias, mult, shift;
        Layer(ByteBuffer b) {
            kind = b.getInt(); k = b.getInt(); in = b.getInt(); out = b.getInt(); inZero = b.getInt(); outZero = b.getInt(); min = b.getInt(); max = b.getInt();
            w = new byte[kind == 1 ? out * k : out * k * in]; b.get(w);
            bias = ints(b, out); mult = ints(b, out); shift = ints(b, out);
        }
        private static int[] ints(ByteBuffer b, int n) { int[] v = new int[n]; for (int i = 0; i < n; i++) v[i] = b.getInt(); return v; }
        /** rows: k rows of `in` values (row-major), starting at `from` with `stride` between rows; channel offset `ch`. */
        void run(byte[] x, int from, int stride, int ch, byte[] y, int at) {
            for (int o = 0; o < out; o++) {
                long acc = 0;
                if (kind == 1) { for (int t = 0; t < k; t++) acc += w[o * k + t] * (x[from + t * stride + ch + o] - inZero); }
                else { int base = o * k * in; for (int t = 0; t < k; t++) for (int c = 0; c < in; c++) acc += w[base + t * in + c] * (x[from + t * stride + ch + c] - inZero); }
                int v = scale((int) acc + bias[o], mult[o], shift[o]) + outZero;
                y[at + o] = (byte) Math.max(min, Math.min(max, v));
            }
        }
    }

    // TensorFlow Lite's MultiplyByQuantizedMultiplier (double rounding).
    static int scale(int x, int multiplier, int shift) {
        int left = shift > 0 ? shift : 0, right = shift > 0 ? 0 : -shift;
        int a = x * (1 << left);
        int high;
        if (a == Integer.MIN_VALUE && multiplier == Integer.MIN_VALUE) high = Integer.MAX_VALUE;
        else { long ab = (long) a * multiplier; long nudge = ab >= 0 ? (1L << 30) : (1 - (1L << 30)); high = (int) ((ab + nudge) / (1L << 31)); }
        int mask = (1 << right) - 1, remainder = high & mask, threshold = (mask >> 1) + (high < 0 ? 1 : 0);
        return (high >> right) + (remainder > threshold ? 1 : 0);
    }

    private final byte[] c5 = new byte[5 * 40], c6 = new byte[5 * 32], c7 = new byte[9 * 64], c8 = new byte[13 * 64], c9 = new byte[6 * 64];
    private final byte[] a1 = new byte[32], a2 = new byte[32], a3 = new byte[64], a4 = new byte[64], a5 = new byte[64], a6 = new byte[64], a7 = new byte[64], score = new byte[1];

    /** Joins a stream's remembered rows and the new row(s), keeps the last ones for next time. */
    private static void stream(byte[] kept, byte[] fresh, int freshLength, byte[] joined) {
        System.arraycopy(kept, 0, joined, 0, kept.length);
        System.arraycopy(fresh, 0, joined, kept.length, freshLength);
        System.arraycopy(joined, joined.length - kept.length, kept, 0, kept.length);
    }

    private boolean infer() {
        stream(s5, input, 3 * 40, c5); conv1.run(c5, 0, 40, 0, a1, 0);
        stream(s6, a1, 32, c6); dw1.run(c6, 0, 32, 0, a2, 0);
        conv2.run(a2, 0, 32, 0, a3, 0);
        stream(s7, a3, 64, c7);
        dw2a.run(c7, 2 * 64, 64, 0, a4, 0);   // first 32 channels, last 7 rows
        dw2b.run(c7, 0, 64, 32, a4, 32);      // last 32 channels, all 9 rows
        conv3.run(a4, 0, 64, 0, a5, 0);
        stream(s8, a5, 64, c8); dw3.run(c8, 0, 64, 0, a6, 0);
        conv4.run(a6, 0, 64, 0, a7, 0);
        stream(s9, a7, 64, c9); dense.run(c9, 0, 384, 0, score, 0);
        // Logistic to int8 with scale 1/256, zero -128; then to uint8 (+128).
        double x = logisticScale * (score[0] - logisticZero);
        int q = (int) Math.round(256.0 / (1.0 + Math.exp(-x))) - 128;
        probability = Math.max(-128, Math.min(127, q)) + 128;
        peak = Math.max(peak, probability);
        scores++;
        // ESPHome's decision: the average of the last 5 scores above the cutoff, after a cool-off.
        recent[recentAt] = probability; recentAt = (recentAt + 1) % recent.length;
        if (probability < CUTOFF) ignore = Math.min(ignore + 3, 0); // 3 slices a score
        if (ignore < 0) return false;
        int sum = 0; for (int p : recent) sum += p;
        if (sum > CUTOFF * recent.length) { java.util.Arrays.fill(recent, 0); ignore = AFTER_DETECTION; return true; }
        return false;
    }
}
