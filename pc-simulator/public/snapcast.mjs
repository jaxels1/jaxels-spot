// Snapcast's sound on the page (lib/snapcast.mjs decodes it): each chunk comes with the time it should be heard, on
// this device's clock, and is scheduled for that moment in an AudioContext, so the Spot plays in step with the other
// speakers of the same Snapcast server. Chunks that follow on are joined without a gap; when the clocks drift apart by
// more than a few milliseconds the next chunk is placed afresh. The sound goes straight to the context's output, whose
// own delay is known (getOutputTimestamp) and taken off; the music player's audio element gets a silent stream to "play",
// and its volume (ducking included) and pause are followed here, so it is controlled like any other music.
// Each chunk: [at f64][rate u32][channels u16][volume u8][muted u8][bytes u32][16-bit samples, interleaved].
const HEAD = 20;

export function createSnapStream({ log = () => {}, url = '/api/snapcast/stream' } = {}) {
  let context = null, destination = null, gain = null, abort = null, next = 0, placed = 0, late = 0, sources = new Set(), level = 1, followed = null, readings = [], firstReal = 0, sampler = 0;
  const clock = () => performance.timeOrigin + performance.now();
  const stats = { chunks: 0, late: 0, replaced: 0, lastError: 0 };

  function sample() {
    const out = context?.getOutputTimestamp?.();
    if (!(out?.performanceTime > 0)) return;
    firstReal ||= performance.now();
    if (performance.now() - firstReal < 1000) return;
    readings.push(out.contextTime * 1000 - out.performanceTime);
    if (readings.length > 120) readings.shift();
  }

  function schedule(view, bytes, at, rate, channels, volume, muted) {
    const frames = bytes.length / 2 / channels;
    const buffer = context.createBuffer(channels, frames, rate);
    for (let c = 0; c < channels; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0; i < frames; i++) out[i] = view.getInt16(bytes.byteOffset + (i * channels + c) * 2, true) / 32768;
    }
    gain.gain.value = muted ? 0 : level * volume / 100;
    // When the first sample should leave the speaker, in the context's time: the output says which context time it is
    // playing at which moment (getOutputTimestamp, its own delay included); before it knows, its stated latency is used.
    // The output's own timing (getOutputTimestamp) is read every 50 ms (sample()), from its second second on, and the
    // highest mapping of the last 6 s is used. Measured: Chrome on a PC reports zeros for about its first second, then
    // a first reading up to 30 ms off, then a steady value; the Spot's WebView, idle, gives one steady value, and while
    // it plays, readings that are either that value or lower by up to 700 ms, never higher (its timestamps are taken
    // late when its audio thread is busy). So the highest is the true one. Nothing is placed before 8 readings.
    let when;
    if (context.getOutputTimestamp) {
      if (readings.length < 8) return;
      const mapping = Math.max(...readings);
      when = (mapping + at - performance.timeOrigin) / 1000;
    } else when = context.currentTime + (at - clock()) / 1000 - (context.outputLatency || 0) - (context.baseLatency || 0);
    let start = Math.abs(when - next) < 0.008 ? next : when, offset = 0;
    if (start !== next) { if (placed) stats.replaced++; stats.lastError = Math.round((when - next) * 1000); }
    if (start < context.currentTime + 0.003) {
      offset = context.currentTime + 0.003 - start;
      if (offset >= buffer.duration) { stats.late++; late++; next = 0; return; }
      start = context.currentTime + 0.003;
    }
    const source = context.createBufferSource();
    source.buffer = buffer; source.connect(gain);
    source.start(start, offset);
    sources.add(source); source.onended = () => sources.delete(source);
    next = start + buffer.duration - offset; placed++; stats.chunks++;
  }

  async function read(signal) {
    const response = await fetch(`${url}?at=${Date.now()}`, { signal, cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error(`Snapcast stream: ${response.status}`);
    const reader = response.body.getReader();
    let pending = new Uint8Array(0);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const joined = new Uint8Array(pending.length + value.length);
      joined.set(pending); joined.set(value, pending.length);
      let at = 0;
      const view = new DataView(joined.buffer);
      while (joined.length - at >= HEAD) {
        const size = view.getUint32(at + 16, true);
        if (joined.length - at < HEAD + size) break;
        schedule(view, joined.subarray(at + HEAD, at + HEAD + size), view.getFloat64(at, true), view.getUint32(at + 8, true), view.getUint16(at + 12, true),
          view.getUint8(at + 14), view.getUint8(at + 15) === 1);
        at += HEAD + size;
      }
      pending = joined.slice(at);
    }
  }

  return {
    /** Starts listening (again) and gives the stream to play. */
    stream() {
      context ??= new AudioContext({ latencyHint: 'playback' });
      if (!destination) { destination = context.createMediaStreamDestination(); gain = context.createGain(); gain.connect(context.destination); }
      void context.resume().catch(() => {});
      clearInterval(sampler); sampler = setInterval(sample, 50);
      abort?.abort();
      for (const source of sources) try { source.stop(); } catch {}
      sources.clear(); next = 0; placed = 0; late = 0;
      const controller = abort = new AbortController();
      void read(controller.signal).catch((error) => { if (!controller.signal.aborted) log(`Snapcast · ${error.message}`); });
      return destination.stream;
    },
    /** The music player's element: its volume and pause are followed. */
    follow(element) {
      if (followed === element) return;
      followed = element; level = element.volume;
      element.addEventListener('volumechange', () => { level = element.volume; });
      element.addEventListener('pause', () => { if (element.srcObject === destination?.stream) this.close(); });
    },
    close() {
      abort?.abort(); abort = null; clearInterval(sampler);
      for (const source of sources) try { source.stop(); } catch {}
      sources.clear(); next = 0;
    },
    /** For the checks: how the scheduling went, and the context (to listen in on). */
    get stats() { return { ...stats }; },
    get context() { return context; },
    get output() { return gain; },
  };
}
