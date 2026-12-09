// Sleep sounds (lib/sleep.mjs hears the request): made here as they play, from fresh noise every few seconds, so they
// never loop, need no files and no internet, and cost little. Each kind is one to three layers; each layer is a
// stream of new pieces of sound (3.5 to 5 s, each faded into the next over 60 ms) through its own filters, some
// swelling slowly (waves, wind). Two kinds can play at once ("rain and fire").
//   rain     bright pink noise with drops          ocean    deep swells about every 11 s, a hiss on top
//   wind     a moving band of noise, gusting       stream   mid noise, gently moving
//   fire     a low roar with crackles and pops     crickets chirps at three pitches over a soft night
//   fan      steady low noise                      cabin    rain heard through a roof: muffled drops
//   thunder  rain with distant rolls of thunder    white, pink, brown   plain noise
// They play until their time is up, then fade out over a minute (or their last quarter if shorter); quieter while
// jaxels listens or talks (level()). audio is the page's AudioIO (its context and volume); hold() keeps it awake.

const FADE = .06; // seconds each piece fades into the next
// Made at 22.05 kHz: every kind is filtered below 11 kHz anyway, and the Spot makes it in half the time (measured
// Dec 9 2026: 153 to 445 ms of the page's time per piece at 48 kHz, enough to stutter the eyes).
const RATE = 22050;

// Generators fill out (a Float32Array) with one fresh piece of sound at rate samples a second.
function colored(color) {
  return (out) => {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < out.length; i++) {
      const white = Math.random() * 2 - 1;
      if (color === 'white') out[i] = white * .5;
      else if (color === 'brown') { last = (last + .02 * white) / 1.02; out[i] = last * 3.2; }
      else { // pink (Paul Kellet's filter)
        b0 = .99886 * b0 + white * .0555179; b1 = .99332 * b1 + white * .0750759; b2 = .969 * b2 + white * .153852;
        b3 = .8665 * b3 + white * .3104856; b4 = .55 * b4 + white * .5329522; b5 = -.7616 * b5 - white * .016898;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * .5362) * .11; b6 = white * .115926;
      }
    }
  };
}
// Short bursts at random: rain drops (perSecond ~40), muffled on a roof when slow.
function drops(perSecond, length = .1) {
  return (out, rate) => {
    const size = Math.round(rate * length);
    for (let n = Math.round(out.length / rate * perSecond); n > 0; n--) {
      const at = Math.floor(Math.random() * Math.max(1, out.length - size)), loud = .15 + Math.random() * .6, decay = size * (.2 + Math.random() * .5);
      const fall = Math.exp(-4 / decay);
      for (let i = 0, level = loud; i < size && at + i < out.length; i++, level *= fall) out[at + i] += (Math.random() * 2 - 1) * level;
    }
  };
}
// A fire's crackles: sharp clicks, a few a second, now and then a pop.
function crackles(out, rate) {
  for (let n = Math.round(out.length / rate * 7); n > 0; n--) {
    const at = Math.floor(Math.random() * out.length), pop = Math.random() < .12, loud = pop ? 1.4 : .3 + Math.random() * .6;
    const size = Math.round(rate * (pop ? .03 : .006)), fall = Math.exp(-5 / size);
    for (let i = 0, level = loud; i < size && at + i < out.length; i++, level *= fall) out[at + i] += (Math.random() * 2 - 1) * level;
  }
}
// Crickets: trains of 3 to 4 short tones, each cricket at its own pitch, about once a second each.
function chirps(out, rate) {
  for (const pitch of [4300, 4650, 5000]) {
    let at = Math.random() * rate;
    while (at < out.length) {
      const pulses = 3 + Math.floor(Math.random() * 2), loud = .15 + Math.random() * .2;
      for (let p = 0; p < pulses; p++) {
        const start = Math.floor(at + p * rate * .035), size = Math.floor(rate * .02);
        for (let i = 0; i < size && start + i < out.length; i++) out[start + i] += Math.sin(2 * Math.PI * pitch * i / rate) * loud * Math.sin(Math.PI * i / size);
      }
      at += rate * (.7 + Math.random() * .9);
    }
  }
}
// Thunder: in about one piece of three, a distant roll that builds over a second and dies away over several.
function rumbles(out, rate) {
  if (Math.random() > .35) return;
  let last = 0;
  const at = Math.floor(Math.random() * out.length * .5), rise = rate * (.3 + Math.random() * .9), fall = rate * (2 + Math.random() * 2), loud = 1.5 + Math.random() * 2;
  const step = Math.exp(-1 / fall);
  for (let i = at, envelope = 0; i < out.length; i++) {
    const t = i - at;
    envelope = t < rise ? t / rise : envelope * step;
    last = (last + .02 * (Math.random() * 2 - 1)) / 1.02;
    out[i] += last * 3.2 * loud * envelope;
  }
}

// layer: [generator, filters [[type, Hz, Q]], gain, swell [Hz, depth] or null]
const KINDS = {
  rain: [[colored('pink'), [['highpass', 450], ['lowpass', 7000]], .55], [drops(40), [['bandpass', 2600, .8]], .35]],
  ocean: [[colored('brown'), [['lowpass', 850]], .25, [.09, .22]], [colored('pink'), [['highpass', 1800]], .08, [.09, .08]]],
  wind: [[colored('pink'), [['bandpass', 500, .8]], .5, [.13, .3]], [colored('pink'), [['bandpass', 1400, 2]], .08, [.21, .07]]],
  stream: [[colored('pink'), [['bandpass', 1400, .5]], .4, [.35, .08]]],
  fire: [[colored('brown'), [['lowpass', 600]], .35], [crackles, [['highpass', 1500]], .4]],
  crickets: [[chirps, [['bandpass', 4600, 1.2]], .5], [colored('pink'), [['lowpass', 800]], .05]],
  fan: [[colored('brown'), [['highpass', 60], ['lowpass', 1300]], .75], [colored('pink'), [['lowpass', 2500]], .12]],
  cabin: [[colored('brown'), [['lowpass', 900]], .5], [drops(30, .14), [['lowpass', 1200]], .5]],
  thunder: [[colored('pink'), [['highpass', 450], ['lowpass', 6000]], .45], [drops(35), [['bandpass', 2400, .8]], .3], [rumbles, [['lowpass', 160]], .9]],
  white: [[colored('white'), [['lowpass', 9000]], .3]],
  pink: [[colored('pink'), [['lowpass', 10000]], .6]],
  brown: [[colored('brown'), [['lowpass', 2000]], .8]],
};
export const SOUND_KINDS = Object.keys(KINDS);

/** One fresh piece of a kind's layer (public/sleep-worker.mjs makes them off the page's thread). */
export function makePiece(kind, index, length) {
  const out = new Float32Array(length);
  KINDS[kind][index][0](out, RATE);
  return out;
}

// The pieces are made in a worker when the page can start one, so the eyes never wait for them (even 30 to 60 ms on
// the Spot drops frames). Without a worker (or if it fails) they are made here, as before.
let worker = null, asked = 0;
const waiting = new Map();
function startWorker() {
  if (worker !== null) return;
  worker = false;
  if (typeof Worker === 'undefined') return;
  try {
    const made = new Worker(new URL('./sleep-worker.mjs', import.meta.url), { type: 'module' });
    made.onmessage = ({ data }) => { const done = waiting.get(data.id); waiting.delete(data.id); done?.(data.out); };
    made.onerror = () => { worker = false; for (const done of waiting.values()) done(null); waiting.clear(); };
    worker = made;
  } catch { worker = false; }
}

export function createSleepSounds({ audio, level = () => 1, log = () => {} }) {
  let playing = null; // { kinds, master, layers, endsAt, timer, stopping }

  function filter([type, frequency, q = .7]) { const node = audio.context.createBiquadFilter(); node.type = type; node.frequency.value = frequency; node.Q.value = q; return node; }
  function gain(value) { const node = audio.context.createGain(); node.gain.value = value; return node; }

  // One layer: its filters and gain stay; pieces of fresh sound go in one after another.
  function layer([make, filters, loud, swell], master, share, kind, index) {
    const c = audio.context, nodes = filters.map(filter), out = gain(loud * share), extras = [];
    [...nodes, out].reduce((from, to) => from.connect(to)); out.connect(master);
    if (swell) {
      const wave = c.createOscillator(), depth = gain(swell[1] * share);
      wave.frequency.value = swell[0]; wave.connect(depth).connect(out.gain); wave.start(); extras.push(wave, depth);
    }
    return { make, kind, index, input: nodes[0] || out, nodes: [...nodes, out, ...extras], sources: new Set(), next: c.currentTime, pending: false };
  }
  function piece(part) {
    const length = Math.round(RATE * (3.5 + Math.random() * 1.5)), current = playing;
    if (worker) {
      part.pending = true;
      const id = ++asked;
      waiting.set(id, (samples) => { part.pending = false; if (playing === current) place(part, length, samples); });
      worker.postMessage({ id, kind: part.kind, index: part.index, length });
    } else place(part, length, null);
  }
  function place(part, length, samples) {
    const c = audio.context, seconds = length / RATE, buffer = c.createBuffer(1, length, RATE);
    if (samples) buffer.copyToChannel(samples, 0); else part.make(buffer.getChannelData(0), RATE);
    const source = c.createBufferSource(), envelope = c.createGain(), at = Math.max(part.next, c.currentTime);
    source.buffer = buffer; source.connect(envelope).connect(part.input);
    envelope.gain.setValueAtTime(0, at); envelope.gain.linearRampToValueAtTime(1, at + FADE);
    envelope.gain.setValueAtTime(1, at + seconds - FADE); envelope.gain.linearRampToValueAtTime(0, at + seconds);
    source.start(at); source.stop(at + seconds);
    part.sources.add(source);
    source.onended = () => { part.sources.delete(source); source.disconnect(); envelope.disconnect(); };
    part.next = at + seconds - FADE;
  }
  // Keeps 2.5 s of sound ahead of what is heard. At the start every layer gets its first piece; after that one piece is
  // made a tick at most (the layer that runs out first), so the page's work comes in small steps.
  function fill(start = false) {
    const layers = playing?.layers || [], soon = audio.context.currentTime + 2.5;
    if (start) { for (const part of layers) while (part.next < soon && !part.pending) piece(part); return; }
    const free = layers.filter((part) => !part.pending), first = free.reduce((a, b) => (b.next < a.next ? b : a), free[0]);
    if (first && first.next < soon) piece(first);
  }

  function end() {
    if (!playing) return;
    const was = playing; playing = null;
    clearInterval(was.timer);
    for (const part of was.layers) {
      for (const source of part.sources) { try { source.stop(); } catch {} source.disconnect(); }
      for (const node of part.nodes) { try { node.stop?.(); } catch {} node.disconnect(); }
    }
    was.master.disconnect();
    audio.hold(false);
    log(`sleep sounds ended · ${was.kinds.join(' and ')}`);
  }

  return {
    /** Plays one kind or two (an array) for ms. */
    async play(kinds, ms) {
      kinds = [kinds].flat().filter((kind) => KINDS[kind]).slice(0, 2);
      if (!kinds.length) return;
      end();
      startWorker();
      await audio.init();
      audio.hold(true);
      const master = gain(0), fade = Math.min(60_000, ms / 4), share = kinds.length > 1 ? .7 : 1;
      master.connect(audio.gain);
      master.gain.setTargetAtTime(level(), audio.context.currentTime, .8); // in over a few seconds
      const current = playing = { kinds, master, layers: kinds.flatMap((kind) => KINDS[kind].map((spec, index) => layer(spec, master, share, kind, index))), endsAt: performance.now() + ms, timer: 0 };
      fill(true);
      current.timer = setInterval(() => {
        if (playing !== current) return;
        const left = current.endsAt - performance.now();
        if (left <= 0) { end(); return; }
        fill();
        master.gain.setTargetAtTime(level() * Math.min(1, left / fade), audio.context.currentTime, .25);
      }, 250);
      log(`sleep sounds · ${kinds.join(' and ')} for ${Math.round(ms / 60_000)} min`);
    },
    /** Stops, fading over 3 s. */
    stop() {
      if (!playing) return;
      const current = playing;
      current.endsAt = Math.min(current.endsAt, performance.now() + 3000);
      current.master.gain.setTargetAtTime(0, audio.context.currentTime, .8);
      setTimeout(() => { if (playing === current) end(); }, 3000);
    },
    get kind() { return playing?.kinds.join(' and ') || null; },
    get kinds() { return playing?.kinds || []; },
    get minutesLeft() { return playing ? Math.max(0, Math.ceil((playing.endsAt - performance.now()) / 60_000)) : 0; },
  };
}
