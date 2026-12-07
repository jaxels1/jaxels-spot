package com.jaxels.spot;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Random;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

/**
 * The wake word ("computer" or "hey computer"), heard on the Spot itself with openWakeWord: small models made only to
 * spot one word, run offline. No sound leaves the Spot and nothing it hears is kept.
 * The page asks for it while jaxels may be woken (listen(true)) and stops it (listen(false)) while it records, speaks or
 * is muted, so only one of them holds the microphone. When the word is heard, the microphone is let go at once and the
 * page gets a "wake" event; it plays a short chime and starts listening, as a tap on the eyes does.
 */
final class WakeWord {
    static final int RATE = 16000;
    /** The word's model, in assets/wake/ with openWakeWord's two shared models. */
    static final String MODEL = "computer_v2.onnx";
    /** How sure the model must be (0 to 1): openWakeWord's usual 0.5, and higher while music plays, whose singing can
     * sound like the word. Not measured on the Spot: chosen Dec 6 2026 after too many wakes from music and talk. */
    static final float THRESHOLD = .5f, MUSIC_THRESHOLD = .7f;
    /** How many 80 ms steps in a row must reach it: one moment that only looks like the word is not enough. */
    static final int IN_A_ROW = 2;

    private final HomeActivity home;
    private final Object lock = new Object();
    private boolean wanted, closed;
    private Thread worker;
    private Detector detector;

    WakeWord(HomeActivity home) { this.home = home; }

    /** Listens from now on, or stops listening and lets the microphone go. */
    void listen(boolean on) {
        synchronized (lock) {
            if (closed || on == wanted) return;
            wanted = on;
            lock.notifyAll();
            if (on && worker == null) {
                worker = new Thread(this::run, "jaxels-wake");
                worker.setPriority(Thread.NORM_PRIORITY - 1);
                worker.start();
            }
        }
    }

    private volatile boolean strict;

    /** True while music plays: a higher score is needed (MUSIC_THRESHOLD). */
    void strict(boolean on) { strict = on; }

    void close() {
        synchronized (lock) { closed = true; wanted = false; lock.notifyAll(); }
    }

    private boolean wanted() { synchronized (lock) { return wanted; } }

    private void run() {
        try {
            while (true) {
                synchronized (lock) {
                    while (!wanted && !closed) lock.wait();
                    if (closed) return;
                }
                session();
            }
        } catch (InterruptedException ignored) {
        } catch (Throwable e) {
            Log.e(HomeActivity.TAG, "wake word", e);
            state("error", String.valueOf(e.getMessage()));
        } finally {
            synchronized (lock) { worker = null; wanted = false; }
        }
    }

    /** Listens until the word is heard or the page asks it to stop. */
    private void session() throws IOException, OrtException {
        if (home.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw new IOException("no microphone permission");
        }
        if (detector == null) {
            state("loading", null);
            detector = new Detector(asset(home, "wake/melspectrogram.onnx"), asset(home, "wake/embedding_model.onnx"), asset(home, "wake/" + MODEL));
        }
        detector.reset();
        int size = Math.max(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), Detector.CHUNK * 4);
        AudioRecord mic = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, size);
        boolean woke = false;
        try {
            if (mic.getState() != AudioRecord.STATE_INITIALIZED) throw new IOException("the microphone did not open");
            mic.startRecording();
            state("listening", null);
            short[] chunk = new short[Detector.CHUNK];
            int sure = 0;
            while (wanted()) {
                int read = 0;
                while (read < chunk.length && wanted()) {
                    int n = mic.read(chunk, read, chunk.length - read);
                    if (n < 0) throw new IOException("the microphone stopped (" + n + ")");
                    read += n;
                }
                if (read < chunk.length) continue;
                sure = detector.feed(chunk) >= (strict ? MUSIC_THRESHOLD : THRESHOLD) ? sure + 1 : 0;
                if (sure >= IN_A_ROW) { woke = true; break; }
            }
        } finally {
            try { mic.stop(); } catch (IllegalStateException ignored) { }
            mic.release();
        }
        if (woke) {
            synchronized (lock) { wanted = false; }
            Log.i(HomeActivity.TAG, "wake word heard");
            home.send("wake", new JSONObject());
        }
        state(wanted() ? "listening" : "off", null);
    }

    private void state(String state, String problem) {
        try {
            JSONObject data = new JSONObject().put("state", state);
            if (problem != null) data.put("problem", problem);
            home.send("wake-state", data);
        } catch (JSONException ignored) { }
    }

    private static byte[] asset(Context context, String name) throws IOException {
        try (InputStream in = context.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    /**
     * openWakeWord's streaming detection, as in its Python package (openwakeword/utils.py, AudioFeatures, and
     * model.py): every 80 ms of sound becomes mel spectrogram frames (with 30 ms of the sound before it), the last 76
     * frames become one 96-number speech feature, and the word's model scores the last 16 features (1.28 s).
     */
    static final class Detector implements AutoCloseable {
        static final int CHUNK = 1280;                       // 80 ms at 16 kHz
        private static final int CONTEXT = 160 * 3;
        private static final int MEL_BINS = 32, MEL_WINDOW = 76, MEL_STEP = 8, FEATURE = 96, FEATURE_KEEP = 120;
        private final OrtEnvironment env = OrtEnvironment.getEnvironment();
        private final OrtSession mel, embedding, word;
        private final String wordInput;
        private final int wordFrames;
        private final List<float[]> startFeatures = new ArrayList<>();
        private final ArrayDeque<float[]> mels = new ArrayDeque<>(), features = new ArrayDeque<>();
        private short[] recent = new short[0];
        private int scored;

        Detector(byte[] melModel, byte[] embeddingModel, byte[] wordModel) throws OrtException {
            OrtSession.SessionOptions options = new OrtSession.SessionOptions();
            options.setIntraOpNumThreads(1);
            options.setInterOpNumThreads(1);
            options.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
            String engine = System.getProperty("wake.engine", "xnnpack"); // about twice as fast on the Spot (measured)
            if (engine.equals("xnnpack")) options.addXnnpack(Collections.singletonMap("intra_op_num_threads", "1"));
            if (engine.equals("nnapi")) options.addNnapi();
            mel = env.createSession(melModel, options);
            embedding = env.createSession(embeddingModel, options);
            word = env.createSession(wordModel, options);
            wordInput = word.getInputNames().iterator().next();
            long[] shape = ((ai.onnxruntime.TensorInfo) word.getInputInfo().get(wordInput).getInfo()).getShape();
            wordFrames = (int) shape[1];
            // Like openWakeWord, the features start out as those of 4 s of faint noise.
            Random random = new Random(1);
            short[] noise = new short[RATE * 4];
            for (int i = 0; i < noise.length; i++) noise[i] = (short) (random.nextInt(2000) - 1000);
            List<float[]> spectrogram = melspectrogram(noise);
            for (int i = 0; i + MEL_WINDOW <= spectrogram.size(); i += MEL_STEP) startFeatures.add(embed(spectrogram.subList(i, i + MEL_WINDOW)));
            reset();
        }

        /** Forgets what it heard, as at the start. */
        void reset() {
            mels.clear();
            for (int i = 0; i < MEL_WINDOW; i++) { float[] ones = new float[MEL_BINS]; java.util.Arrays.fill(ones, 1f); mels.add(ones); }
            features.clear();
            features.addAll(startFeatures);
            while (features.size() > FEATURE_KEEP) features.removeFirst();
            recent = new short[0];
            scored = 0;
        }

        /** Takes the next 80 ms of sound (CHUNK samples); the word's score, 0 to 1 (0 for the first 5, as it settles). */
        float feed(short[] chunk) throws OrtException {
            short[] sound = new short[Math.min(recent.length + CHUNK, CHUNK + CONTEXT)];
            int keep = sound.length - CHUNK;
            System.arraycopy(recent, recent.length - keep, sound, 0, keep);
            System.arraycopy(chunk, 0, sound, keep, CHUNK);
            recent = sound;
            long t0 = System.nanoTime();
            for (float[] row : melspectrogram(sound)) { mels.addLast(row); if (mels.size() > MEL_WINDOW) mels.removeFirst(); }
            long t1 = System.nanoTime();
            features.addLast(embed(new ArrayList<>(mels)));
            while (features.size() > FEATURE_KEEP) features.removeFirst();
            long t2 = System.nanoTime();
            float score = score();
            timing[0] += t1 - t0; timing[1] += t2 - t1; timing[2] += System.nanoTime() - t2;
            return ++scored <= 5 ? 0f : score;
        }

        /** Time spent in the three models (for tests), in nanoseconds: spectrogram, features, the word. */
        final long[] timing = new long[3];

        private List<float[]> melspectrogram(short[] sound) throws OrtException {
            FloatBuffer input = FloatBuffer.allocate(sound.length);
            for (short s : sound) input.put(s);
            input.flip();
            try (OnnxTensor tensor = OnnxTensor.createTensor(env, input, new long[] { 1, sound.length });
                 OrtSession.Result result = mel.run(Collections.singletonMap(mel.getInputNames().iterator().next(), tensor))) {
                FloatBuffer out = ((OnnxTensor) result.get(0)).getFloatBuffer();
                List<float[]> rows = new ArrayList<>();
                while (out.remaining() >= MEL_BINS) {
                    float[] row = new float[MEL_BINS];
                    out.get(row);
                    for (int i = 0; i < MEL_BINS; i++) row[i] = row[i] / 10f + 2f;
                    rows.add(row);
                }
                return rows;
            }
        }

        private float[] embed(List<float[]> window) throws OrtException {
            FloatBuffer input = FloatBuffer.allocate(MEL_WINDOW * MEL_BINS);
            for (float[] row : window) input.put(row);
            input.flip();
            try (OnnxTensor tensor = OnnxTensor.createTensor(env, input, new long[] { 1, MEL_WINDOW, MEL_BINS, 1 });
                 OrtSession.Result result = embedding.run(Collections.singletonMap(embedding.getInputNames().iterator().next(), tensor))) {
                FloatBuffer out = ((OnnxTensor) result.get(0)).getFloatBuffer();
                float[] feature = new float[FEATURE];
                out.get(feature);
                return feature;
            }
        }

        private float score() throws OrtException {
            FloatBuffer input = FloatBuffer.allocate(wordFrames * FEATURE);
            Iterator<float[]> last = features.descendingIterator();
            float[][] rows = new float[wordFrames][];
            for (int i = wordFrames - 1; i >= 0; i--) rows[i] = last.next();
            for (float[] row : rows) input.put(row);
            input.flip();
            try (OnnxTensor tensor = OnnxTensor.createTensor(env, input, new long[] { 1, wordFrames, FEATURE });
                 OrtSession.Result result = word.run(Collections.singletonMap(wordInput, tensor))) {
                return ((OnnxTensor) result.get(0)).getFloatBuffer().get(0);
            }
        }

        @Override
        public void close() {
            for (OrtSession session : new OrtSession[] { mel, embedding, word }) {
                try { session.close(); } catch (OrtException ignored) { }
            }
        }
    }

    /**
     * For tests over USB, with no microphone: feeds 16 kHz mono 16-bit PCM files to the same detector and says the
     * highest score, when the word was heard, how long detection took against the sound's length, and the memory used.
     * adb shell CLASSPATH=<apk> app_process -Djava.library.path=<lib dir> / com.jaxels.spot.WakeWord <model dir> <pcm>...
     */
    public static void main(String[] args) throws Exception {
        File dir = new File(args[0]);
        long start = System.nanoTime();
        Detector detector = new Detector(Files.readAllBytes(new File(dir, "melspectrogram.onnx").toPath()),
            Files.readAllBytes(new File(dir, "embedding_model.onnx").toPath()), Files.readAllBytes(new File(dir, MODEL).toPath()));
        System.out.printf(Locale.ROOT, "models loaded in %.1f s, memory %s%n", (System.nanoTime() - start) / 1e9, rss());
        for (int i = 1; i < args.length; i++) {
            byte[] bytes = Files.readAllBytes(new File(args[i]).toPath());
            short[] pcm = new short[bytes.length / 2];
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
            detector.reset();
            long began = System.nanoTime();
            float best = 0;
            String at = "never";
            short[] chunk = new short[Detector.CHUNK];
            for (int offset = 0; offset + Detector.CHUNK <= pcm.length; offset += Detector.CHUNK) {
                System.arraycopy(pcm, offset, chunk, 0, Detector.CHUNK);
                float score = detector.feed(chunk);
                best = Math.max(best, score);
                if (score >= THRESHOLD && at.equals("never")) at = String.format(Locale.ROOT, "at %.2f s", (offset + Detector.CHUNK) / (double) RATE);
            }
            double sound = pcm.length / (double) RATE, took = (System.nanoTime() - began) / 1e9;
            System.out.printf(Locale.ROOT, "%-22s best %.3f, heard %s (%.1f s of sound took %.2f s)%n", new File(args[i]).getName(), best, at, sound, took);
        }
        System.out.printf(Locale.ROOT, "time in the models: spectrogram %.2f s, features %.2f s, word %.2f s%n",
            detector.timing[0] / 1e9, detector.timing[1] / 1e9, detector.timing[2] / 1e9);
        System.out.println("memory " + rss());
        detector.close();
    }

    private static String rss() {
        try {
            for (String line : Files.readAllLines(new File("/proc/self/status").toPath())) {
                if (line.startsWith("VmRSS")) return line.replaceAll("\\s+", " ").substring(6).trim();
            }
        } catch (IOException ignored) { }
        return "?";
    }
}
