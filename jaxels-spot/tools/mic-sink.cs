// Microphone mode's player on the PC (mic-sink.ps1 loads it; relay.mjs starts that): cleans up the Spot's microphone
// and plays it into a Windows playback device, normally VB-Cable's "CABLE Input". Windows' own audio APIs only.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

/** What this computer's speakers play, kept for a few seconds as power spectra (one per 512 samples, 10.7 ms): the
 * echo canceller looks there for the sound the Spot's microphone hears back from the speakers. Sample positions are
 * on the speakers' own clock (Windows' QPC time in 100 ns units, qpc0 being sample 0); silence where nothing played. */
public sealed class JaxelsEcho {
    public const int N = 1024, H = 512, BINS = N / 2 + 1, RING = 1200, LOW = 6, LOW_RING = 1 << 17;
    readonly float[] window = new float[N], frame = new float[N];
    readonly double[] re = new double[N], im = new double[N];
    readonly double[][] power = new double[RING][];
    readonly double[] band = new double[RING];
    readonly float[] low = new float[LOW_RING]; // what played at 8 kHz (one sample per LOW), for finding the delay
    long lowWritten;
    float lowSum;
    readonly object gate = new object();
    long written, hops; // samples placed so far; hops made so far (hop g ends at sample (g + 1) * H)
    int inFrame;
    public long Qpc0 = -1;
    public readonly int Rate;
    public string Source = "none";
    public long Loud; // hops the speakers played something

    public JaxelsEcho(int rate) {
        Rate = rate;
        for (int i = 0; i < N; i++) window[i] = (float)Math.Sqrt(0.5 - 0.5 * Math.Cos(2 * Math.PI * i / N));
        for (int i = 0; i < RING; i++) power[i] = new double[BINS];
    }

    /** Samples the speakers played, starting at the given time (100 ns QPC units); a gap before it is silence. */
    public void AddAt(float[] samples, int count, long qpc) {
        lock (gate) {
            if (Qpc0 < 0) Qpc0 = qpc;
            long at = (qpc - Qpc0) * Rate / 10000000L;
            // Only a real gap (more than 20 ms) is filled: small differences are the two clocks drifting apart.
            if (at > written + Rate / 50) { long gap = Math.Min(at - written, (long)RING * H); for (long i = 0; i < gap; i++) Put(0f); }
            for (int i = 0; i < count; i++) Put(samples[i]);
        }
    }

    /** For checks: samples at sample positions, with no clock. */
    public void AddSamples(float[] samples) { lock (gate) { if (Qpc0 < 0) Qpc0 = 0; foreach (float s in samples) Put(s); } }

    void Put(float sample) {
        frame[N - H + inFrame++] = sample;
        lowSum += sample;
        if (written % LOW == LOW - 1) { low[lowWritten++ % LOW_RING] = lowSum / LOW; lowSum = 0; }
        written++;
        if (inFrame < H) return;
        inFrame = 0;
        for (int i = 0; i < N; i++) { re[i] = frame[i] * window[i]; im[i] = 0; }
        JaxelsFft.Run(re, im, false);
        double[] slot = power[hops % RING];
        double sum = 0;
        for (int k = 0; k < BINS; k++) { slot[k] = re[k] * re[k] + im[k] * im[k]; if (k >= 6 && k <= 170) sum += slot[k]; }
        band[hops % RING] = sum;
        hops++;
        if (sum > 0.01) Loud++;
        Array.Copy(frame, H, frame, 0, N - H);
    }

    /** What played at 8 kHz from low sample start on, into into (silence where nothing is known). */
    public void Low(long start, float[] into) {
        lock (gate) {
            for (int i = 0; i < into.Length; i++) {
                long at = start + i;
                into[i] = at < 0 || at >= lowWritten || at < lowWritten - LOW_RING ? 0f : low[at % LOW_RING];
            }
        }
    }

    /** Hop g's power spectrum (null: silence, or not kept). */
    public double[] Power(long g) { lock (gate) { return g < 0 || g >= hops || g < hops - RING ? null : power[g % RING]; } }
    /** Hop g's loudness in the voice band (0: silence). */
    public double Band(long g) { lock (gate) { return g < 0 || g >= hops || g < hops - RING ? 0 : band[g % RING]; } }
}

/** Listens to what the default speakers play (Windows loopback: the sound being played, not a microphone) and hands it to
 * a JaxelsEcho. Nothing is kept or sent anywhere: the spectra are used only to take the speakers out of the Spot's
 * microphone. */
public static class JaxelsLoopback {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object client); }
    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient {
        [PreserveSig] int Initialize(int shareMode, int flags, long bufferDuration, long periodicity, IntPtr format, IntPtr session);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }
    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }
    static readonly Guid FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");
    static volatile bool running;

    /** Starts listening; returns at once. The echo's Source says what it hears, or why not. */
    public static void Start(JaxelsEcho echo) {
        running = true;
        var thread = new Thread(() => Run(echo)) { IsBackground = true, Name = "jaxels-loopback" };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
    }
    public static void Stop() { running = false; }

    static void Run(JaxelsEcho echo) {
        IAudioClient client = null;
        try {
            var devices = (IMMDeviceEnumerator)new DeviceEnumerator();
            IMMDevice speakers;
            int hr = devices.GetDefaultAudioEndpoint(0, 0, out speakers); // render, console
            if (hr != 0) { echo.Source = "no speakers (" + hr.ToString("X") + ")"; return; }
            Guid clientId = typeof(IAudioClient).GUID;
            object made;
            hr = speakers.Activate(ref clientId, 23, IntPtr.Zero, out made);
            if (hr != 0) { echo.Source = "speakers would not open (" + hr.ToString("X") + ")"; return; }
            client = (IAudioClient)made;
            IntPtr format;
            client.GetMixFormat(out format);
            int tag = Marshal.ReadInt16(format, 0) & 0xFFFF, channels = Marshal.ReadInt16(format, 2), rate = Marshal.ReadInt32(format, 4), bits = Marshal.ReadInt16(format, 14);
            bool isFloat = tag == 3 || tag == 0xFFFE && new Guid(ReadBytes(format, 24, 16)) == FLOAT;
            if (rate != echo.Rate || !(isFloat && bits == 32 || !isFloat && bits == 16)) { echo.Source = "speakers at " + rate + " Hz, " + bits + " bit: not used"; return; }
            hr = client.Initialize(0, 0x00020000, 10000000, 0, format, IntPtr.Zero); // shared, loopback, 1 s buffer
            Marshal.FreeCoTaskMem(format);
            if (hr != 0) { echo.Source = "loopback refused (" + hr.ToString("X") + ")"; return; }
            Guid captureId = typeof(IAudioCaptureClient).GUID;
            object service;
            client.GetService(ref captureId, out service);
            var capture = (IAudioCaptureClient)service;
            client.Start();
            echo.Source = "default speakers, " + channels + " ch";
            float[] mono = new float[rate];
            while (running) {
                Thread.Sleep(5);
                uint size;
                while (running && capture.GetNextPacketSize(out size) == 0 && size > 0) {
                    IntPtr data; uint frames, flags; ulong position, qpc;
                    if (capture.GetBuffer(out data, out frames, out flags, out position, out qpc) != 0) break;
                    if (mono.Length < frames) mono = new float[frames];
                    bool silent = (flags & 2) != 0;
                    for (int i = 0; i < frames; i++) {
                        double sum = 0;
                        if (!silent) for (int c = 0; c < channels; c++) {
                            int at = (i * channels + c) * (bits / 8);
                            sum += isFloat ? BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(data, at)), 0) : Marshal.ReadInt16(data, at) / 32768.0;
                        }
                        mono[i] = (float)(sum / channels);
                    }
                    capture.ReleaseBuffer(frames);
                    echo.AddAt(mono, (int)frames, (long)qpc);
                }
            }
            client.Stop();
        } catch (Exception error) {
            echo.Source = "loopback failed: " + error.Message;
        }
    }

    static byte[] ReadBytes(IntPtr at, int offset, int count) { byte[] bytes = new byte[count]; Marshal.Copy(at + offset, bytes, 0, count); return bytes; }
}

public static class JaxelsFft {
    public static void Run(double[] re, double[] im, bool inverse) {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { double t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double angle = 2 * Math.PI / len * (inverse ? 1 : -1), wr = Math.Cos(angle), wi = Math.Sin(angle);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int j = 0; j < len / 2; j++) {
                    int a = i + j, b = a + len / 2;
                    double xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                    double t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
                }
            }
        }
        if (inverse) for (int i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
}

/** The clean-up, like a call app's, in 1024-sample frames half overlapping (sqrt-Hann), same number of samples out as in:
 *  - noise suppression: steady sound (fans, hum, hiss) is learned in each frequency band and taken down
 *  - echo suppression: what the speakers play (JaxelsEcho) is found in the microphone, with its delay (by matching the
 *    two loudness traces) and how loud it comes back in each band; where it is louder than the voice, it is taken down
 *  - an even level: speech brought up toward -6 dB peaks, at most +18 dB, only while someone talks; a soft limiter. */
public sealed class JaxelsCleaner {
    const int N = JaxelsEcho.N, H = JaxelsEcho.H, BINS = JaxelsEcho.BINS, LOW = JaxelsEcho.LOW;
    const int SPAN = 1 << 14, MAX_LAG = 10240, FFT = 1 << 15; // at 8 kHz: 2 s compared, up to 1.28 s late
    // How far above its learned level the echo is assumed to be. Measured Dec 6 2026 on a made-up echo: 2 left it 20 dB
    // under the voice, 3 took it 29 dB under while a voice over music dipped 8 dB, 4 dipped that voice 11 dB.
    const double ECHO_MARGIN = 3;
    readonly float[] window = new float[N], frame = new float[N], overlap = new float[N];
    readonly double[] re = new double[N], im = new double[N], noise = new double[BINS], smooth = new double[BINS],
        lastGain = new double[BINS], lastPost = new double[BINS], coupling = new double[BINS], couplingSmooth = new double[BINS], tail = new double[BINS];
    readonly List<float> pending = new List<float>(), ready = new List<float>();
    readonly float[] micLow = new float[1 << 16];
    long micLowCount;
    float micLowSum;
    readonly double[] xr = new double[FFT], xi = new double[FFT], yr = new double[FFT], yi = new double[FFT];
    readonly float[] refPart = new float[SPAN + MAX_LAG];
    readonly JaxelsEcho echo;
    long frames, samples;
    int lowPhase;
    double level = 1, envelope, delayFit;
    int delay = -1, candidate = -1;
    /** Where the microphone's sample 0 sits on the speakers' sample clock (set by the player from arrival times). */
    public double Shift;
    public bool ShiftKnown;
    public long EchoFrames, EchoCut;

    public JaxelsCleaner(JaxelsEcho echo) {
        this.echo = echo;
        for (int i = 0; i < N; i++) window[i] = (float)Math.Sqrt(0.5 - 0.5 * Math.Cos(2 * Math.PI * i / N));
        for (int i = 0; i < H; i++) ready.Add(0f); // the delay: one hop
        for (int k = 0; k < BINS; k++) { lastGain[k] = 1; coupling[k] = -1; }
    }

    public string EchoReport() {
        if (echo == null) return "echo suppression off";
        return "echo reference " + echo.Source + ", playing " + (echo.Loud * JaxelsEcho.H / echo.Rate) + " s; " + (delay < 0 ? "no echo found" : "echo " + (delay * H * 1000 / echo.Rate) + " ms late (match " + delayFit.ToString("0.00") + "), cut in "
            + (EchoFrames == 0 ? 0 : EchoCut * 100 / EchoFrames) + "% of the time");
    }

    public void Process(float[] block) {
        pending.AddRange(block);
        foreach (float sample in block) {
            micLowSum += sample;
            if (++lowPhase == LOW) { micLow[micLowCount++ % micLow.Length] = micLowSum / LOW; micLowSum = 0; lowPhase = 0; }
        }
        while (pending.Count >= H) {
            Array.Copy(frame, H, frame, 0, N - H);
            for (int i = 0; i < H; i++) frame[N - H + i] = pending[i];
            pending.RemoveRange(0, H);
            samples += H;
            Hop();
        }
        for (int i = 0; i < block.Length; i++) block[i] = ready[i];
        ready.RemoveRange(0, block.Length);
    }

    void Hop() {
        for (int i = 0; i < N; i++) { re[i] = frame[i] * window[i]; im[i] = 0; }
        JaxelsFft.Run(re, im, false);
        frames++;
        // The speakers' hop that ends when this microphone hop ends, before the echo's delay.
        bool useEcho = echo != null && ShiftKnown && echo.Qpc0 >= 0;
        long g = useEcho ? (long)Math.Floor((samples + Shift) / H) - 1 : -1;
        // Looked for every quarter second until found, then every half second.
        if (useEcho && frames % (delay < 0 ? 24 : 48) == 0 && micLowCount >= SPAN) FindDelay();
        // What the speakers played around the delay: one hop before it to four after (a room's reflections come later).
        double[][] around = new double[6][];
        if (useEcho && delay >= 0) for (int j = 0; j < 6; j++) around[j] = echo.Power(g - delay - 4 + j);
        bool echoing = false;
        double heard = 0, quiet = 0;
        for (int k = 0; k < BINS; k++) {
            double power = re[k] * re[k] + im[k] * im[k] + 1e-9;
            // The noise in this band: the first half second is taken as noise; then it follows the band's smoothed
            // level down to its quiet moments and rises slowly (about 1.4 dB a second), so speech is not learned as
            // noise. Those quiet moments sit below the noise's average: x2 makes up for it.
            smooth[k] = frames == 1 ? power : 0.85 * smooth[k] + 0.15 * power;
            if (frames <= 45) noise[k] += (power - noise[k]) / frames / 2;
            else if (smooth[k] < noise[k]) noise[k] = 0.9 * noise[k] + 0.1 * smooth[k];
            else noise[k] *= 1.0035;
            double floor = noise[k] * 2;
            // The echo in this band: what the speakers played then (the loudest of three hops around the delay, for a
            // little give), times how loud it comes back, learned the same way as the noise: from the moments the
            // microphone is quietest for what is playing, so a voice over it is not learned as echo. It dies away
            // over a few hops after the speakers stop, as a room's sound does.
            double played = 0;
            for (int j = 0; j < 6; j++) if (around[j] != null && around[j][k] > played) played = around[j][k];
            if (played > 1e-4) {
                double ratio = power / played;
                couplingSmooth[k] = coupling[k] < 0 ? ratio : 0.8 * couplingSmooth[k] + 0.2 * ratio;
                if (coupling[k] < 0) coupling[k] = couplingSmooth[k];
                else if (couplingSmooth[k] < coupling[k]) coupling[k] = 0.8 * coupling[k] + 0.2 * couplingSmooth[k];
                else coupling[k] *= 1.0023;
            }
            double coming = coupling[k] > 0 ? ECHO_MARGIN * coupling[k] * played : 0;
            tail[k] = Math.Max(coming, tail[k] * 0.8);
            double expected = floor + tail[k];
            if (tail[k] > floor && k >= 6 && k <= 170) echoing = true;
            if (frames > 45 && k >= 2 && k <= 170) { heard += power; quiet += expected; } // about 100 Hz to 8 kHz
            double post = power / expected;
            double prior = 0.98 * lastGain[k] * lastGain[k] * lastPost[k] + 0.02 * Math.Max(post - 1, 0);
            // At most -23 dB for noise (deeper makes "musical" chirps), -30 dB where the echo is the louder part.
            double gain = Math.Max(prior / (1 + prior), tail[k] > floor ? 0.03 : 0.07);
            lastGain[k] = gain; lastPost[k] = post;
            re[k] *= gain; im[k] *= gain;
            if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
        }
        if (useEcho && delay >= 0) { EchoFrames++; if (echoing) EchoCut++; }
        // Someone is talking: the voice band is well above its noise and echo (6 dB). Only then does the level move.
        bool talking = quiet > 0 && heard > 4 * quiet;
        JaxelsFft.Run(re, im, true);
        for (int i = 0; i < N; i++) overlap[i] += (float)(re[i] * window[i]);
        for (int i = 0; i < H; i++) {
            double x = overlap[i], a = Math.Abs(x);
            envelope = a > envelope ? 0.02 * a + 0.98 * envelope : 0.99995 * envelope;
            if (talking && envelope > 0.001) {
                double want = Math.Min(Math.Max(0.5 / envelope, 1), 8);
                level += (want - level) * (want < level ? 0.002 : 0.00005);
            }
            x *= level;
            ready.Add((float)(Math.Abs(x) < 0.7 ? x : Math.Sign(x) * (0.7 + 0.29 * Math.Tanh((Math.Abs(x) - 0.7) / 0.29))));
        }
        Array.Copy(overlap, H, overlap, 0, N - H);
        Array.Clear(overlap, N - H, H);
    }

    /** The echo's delay, by GCC-PHAT (the usual way to time an echo): the last 2 s of the microphone and what the speakers
     * played up to 1.28 s before it, both at 8 kHz, cross-correlated with every frequency weighted alike; the lag of the
     * clear peak. A new lag is taken only when two looks in a row agree on it (the first one at once if very clear). */
    void FindDelay() {
        long micEnd = micLowCount, refEnd = (long)Math.Round(micEnd + Shift / LOW);
        echo.Low(refEnd - SPAN - MAX_LAG, refPart);
        double energy = 0;
        foreach (float v in refPart) energy += v * v;
        if (energy / refPart.Length < 1e-7) return; // the speakers were quiet: nothing to time
        Array.Clear(xr, 0, FFT); Array.Clear(xi, 0, FFT); Array.Clear(yr, 0, FFT); Array.Clear(yi, 0, FFT);
        for (int i = 0; i < SPAN; i++) xr[i] = micLow[(micEnd - SPAN + i) % micLow.Length];
        for (int i = 0; i < refPart.Length; i++) yr[i] = refPart[i];
        JaxelsFft.Run(xr, xi, false); JaxelsFft.Run(yr, yi, false);
        for (int k = 0; k < FFT; k++) {
            // microphone times the conjugate of the speakers, kept to its phase
            double r = xr[k] * yr[k] + xi[k] * yi[k], i = xi[k] * yr[k] - xr[k] * yi[k], m = Math.Sqrt(r * r + i * i) + 1e-12;
            xr[k] = r / m; xi[k] = i / m;
        }
        JaxelsFft.Run(xr, xi, true);
        // xr[n] (n taken mod FFT) is how well the microphone at i + n matches refPart at i. The echo late by t (in 8 kHz
        // samples) puts the microphone's i at refPart's i + MAX_LAG - t, so its peak is at n = t - MAX_LAG = -d, with
        // d = MAX_LAG - t searched from 0 to MAX_LAG.
        double peak = 0, sum = 0; int at = -1;
        for (int d = 0; d <= MAX_LAG; d++) {
            double v = xr[(FFT - d) % FFT];
            sum += Math.Abs(v);
            if (v > peak) { peak = v; at = d; }
        }
        double fit = peak / (sum / (MAX_LAG + 1));
        int late = MAX_LAG - at;
        if (Environment.GetEnvironmentVariable("JAXELS_ECHO_DEBUG") != null) Console.Error.WriteLine("frames " + frames + " late " + (late * LOW * 1000 / echo.Rate) + " ms fit " + fit.ToString("0.0"));
        if (at < 0 || fit < 8) return;
        int hops = (int)Math.Round((double)late * LOW / H);
        if (hops == delay) { delayFit = fit; return; }
        if (hops == candidate || fit > 20 && delay < 0) { delay = hops; delayFit = fit; } else candidate = hops;
    }
}

public static class JaxelsMicSink {
    [StructLayout(LayoutKind.Sequential)]
    struct WaveFormat { public ushort tag, channels; public uint rate, bytesPerSecond; public ushort blockAlign, bits, extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct WaveHeader { public IntPtr data; public uint length, recorded; public IntPtr user; public uint flags, loops; public IntPtr next, reserved; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WaveOutCaps { public ushort mid, pid; public uint driverVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public uint formats; public ushort channels, reserved; public uint support; }

    [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode, EntryPoint = "waveOutGetDevCapsW")] static extern int waveOutGetDevCaps(UIntPtr id, ref WaveOutCaps caps, uint size);
    [DllImport("winmm.dll")] static extern int waveOutOpen(out IntPtr handle, UIntPtr id, ref WaveFormat format, IntPtr callback, IntPtr instance, uint flags);
    [DllImport("winmm.dll")] static extern int waveOutPrepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern int waveOutUnprepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern int waveOutWrite(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern int waveOutReset(IntPtr handle);
    [DllImport("winmm.dll")] static extern int waveOutClose(IntPtr handle);

    const uint DONE = 1;

    /** The device whose name holds part (Windows cuts names to 31 letters), or -1. */
    public static int Find(string part, out string name) {
        name = null;
        uint count = waveOutGetNumDevs();
        for (uint i = 0; i < count; i++) {
            WaveOutCaps caps = new WaveOutCaps();
            if (waveOutGetDevCaps((UIntPtr)i, ref caps, (uint)Marshal.SizeOf(typeof(WaveOutCaps))) != 0) continue;
            if (caps.name != null && caps.name.IndexOf(part, StringComparison.OrdinalIgnoreCase) >= 0) { name = caps.name; return (int)i; }
        }
        return -1;
    }

    /** echoFrom: "live" (the default speakers), a raw 16-bit file of what played, for checks, aligned with the input from
     * its first sample, or "" for no echo suppression. */
    public static string Play(int device, int rate, Stream input, bool clean, bool play, Stream save, string echoFrom) {
        WaveFormat format = new WaveFormat { tag = 1, channels = 1, rate = (uint)rate, bytesPerSecond = (uint)(rate * 2), blockAlign = 2, bits = 16, extra = 0 };
        IntPtr handle = IntPtr.Zero;
        if (play) {
            int opened = waveOutOpen(out handle, (UIntPtr)(uint)device, ref format, IntPtr.Zero, IntPtr.Zero, 0);
            if (opened != 0) throw new Exception("the device would not open (" + opened + ")");
        }
        JaxelsEcho echo = clean && echoFrom != "" ? new JaxelsEcho(rate) : null;
        bool live = echo != null && echoFrom == "live";
        if (live) JaxelsLoopback.Start(echo);
        else if (echo != null) {
            byte[] bytes = File.ReadAllBytes(echoFrom);
            float[] heard = new float[bytes.Length / 2];
            for (int i = 0; i < heard.Length; i++) heard[i] = (short)(bytes[i * 2] | (bytes[i * 2 + 1] << 8)) / 32768f;
            echo.AddSamples(heard);
            echo.Source = "file";
        }
        JaxelsCleaner cleaner = clean ? new JaxelsCleaner(echo) : null;
        if (cleaner != null && echo != null && !live) cleaner.ShiftKnown = true; // a file lines up from its first sample
        const int SLOTS = 8;
        int chunk = rate / 50 * 2; // 20 ms
        uint headerSize = (uint)Marshal.SizeOf(typeof(WaveHeader));
        int flagsAt = (int)Marshal.OffsetOf(typeof(WaveHeader), "flags");
        IntPtr[] headers = new IntPtr[SLOTS], buffers = new IntPtr[SLOTS];
        bool[] used = new bool[SLOTS];
        for (int i = 0; i < SLOTS; i++) { headers[i] = Marshal.AllocHGlobal((int)headerSize); buffers[i] = Marshal.AllocHGlobal(chunk); }
        byte[] block = new byte[chunk];
        long played = 0, dropped = 0, received = 0, lastNow = 0;
        double sum = 0, sumOut = 0, offset = 0; long count = 0; int peak = 0, peakOut = 0;
        bool timed = false;
        float[] floats = new float[chunk / 2];
        try {
            while (true) {
                int filled = 0;
                while (filled < chunk) {
                    int n = input.Read(block, filled, chunk - filled);
                    if (n <= 0) break;
                    filled += n;
                }
                if (filled < chunk) break;
                received += chunk / 2;
                if (live) {
                    // When the microphone's sample 0 was heard, on the speakers' clock: from the earliest any chunk could
                    // have been (arrival minus its place in the stream; the network only ever delays), allowed to creep
                    // later by 100 ppm in case the Spot's clock runs slow.
                    long now = (long)(Stopwatch.GetTimestamp() * (10000000.0 / Stopwatch.Frequency));
                    double start = now - received * 10000000.0 / rate;
                    offset = !timed ? start : Math.Min(offset + (now - lastNow) * 1e-4, start);
                    timed = true; lastNow = now;
                    if (echo.Qpc0 >= 0) { cleaner.Shift = (offset - echo.Qpc0) * rate / 10000000.0; cleaner.ShiftKnown = true; }
                }
                for (int i = 0; i + 1 < chunk; i += 2) {
                    int v = (short)(block[i] | (block[i + 1] << 8));
                    int a = Math.Abs(v); if (a > peak) peak = a;
                    sum += (double)v * v; count++;
                    floats[i / 2] = v / 32768f;
                }
                if (cleaner != null) {
                    cleaner.Process(floats);
                    for (int i = 0; i < floats.Length; i++) {
                        int v = (int)Math.Round(Math.Max(-1f, Math.Min(1f, floats[i])) * 32767);
                        block[i * 2] = (byte)v; block[i * 2 + 1] = (byte)(v >> 8);
                    }
                }
                for (int i = 0; i + 1 < chunk; i += 2) {
                    int v = (short)(block[i] | (block[i + 1] << 8));
                    int a = Math.Abs(v); if (a > peakOut) peakOut = a;
                    sumOut += (double)v * v;
                }
                if (!play) { played++; if (save != null) save.Write(block, 0, chunk); continue; }
                int free = -1;
                for (int i = 0; i < SLOTS && free < 0; i++) {
                    if (!used[i] || (Marshal.ReadInt32(headers[i], flagsAt) & DONE) != 0) free = i;
                }
                if (free < 0) { dropped++; continue; }
                if (used[free]) waveOutUnprepareHeader(handle, headers[free], headerSize);
                Marshal.Copy(block, 0, buffers[free], chunk);
                WaveHeader header = new WaveHeader { data = buffers[free], length = (uint)chunk };
                Marshal.StructureToPtr(header, headers[free], false);
                waveOutPrepareHeader(handle, headers[free], headerSize);
                waveOutWrite(handle, headers[free], headerSize);
                used[free] = true;
                played++;
            }
        } finally {
            if (live) JaxelsLoopback.Stop();
            if (handle != IntPtr.Zero) {
                waveOutReset(handle);
                for (int i = 0; i < SLOTS; i++) if (used[i]) waveOutUnprepareHeader(handle, headers[i], headerSize);
                waveOutClose(handle);
            }
            for (int i = 0; i < SLOTS; i++) { Marshal.FreeHGlobal(headers[i]); Marshal.FreeHGlobal(buffers[i]); }
        }
        // How loud it was, in dB below full scale (-96: silence), so a level can be checked without listening.
        double rms = count > 0 ? Math.Sqrt(sum / count) : 0, rmsOut = count > 0 ? Math.Sqrt(sumOut / count) : 0;
        Func<double, string> db = (x) => x < 1 ? "-96" : (20 * Math.Log10(x / 32768.0)).ToString("0.0");
        return "played " + (played * 20) + " ms, dropped " + (dropped * 20) + " ms, level in " + db(rms) + " dB average, " + db(peak) + " dB peak; out "
            + db(rmsOut) + " dB average, " + db(peakOut) + " dB peak" + (cleaner == null ? " (raw)" : "; " + cleaner.EchoReport());
    }
}
