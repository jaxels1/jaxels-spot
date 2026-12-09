import { motionAt, offsetAt, speechMarks } from './speech-motion.mjs';
import { SOUND_PACKS } from './sound-packs.mjs';

export const base64 = (bytes) => {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
};

export const decoded = (data) => Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
export const rms = (buffer) => {
  const samples = new Int16Array(buffer);
  return Math.sqrt(samples.reduce((sum, n) => sum + (n / 32768) ** 2, 0) / Math.max(1, samples.length));
};

export class AudioIO {
  constructor(onChunk, onPlaying, onError, onMotion = () => {}) {
    this.onChunk = onChunk; this.onPlaying = onPlaying; this.onError = onError; this.onMotion = onMotion;
    this.volume = .75; this.voice = 1; this.epoch = 0; this.next = 0; this.playedFrom = 0; this.queue = Promise.resolve();
    this.sources = new Set(); this.pending = 0; this.speaker = ''; this.microphone = '';
  }

  async init() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error('Use a browser with Web Audio support.');
      this.context = new Context();
      this.gain = this.context.createGain(); this.gain.gain.value = this.volume;
      this.gain.connect(this.context.destination);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.gain);
      this.motionSamples = new Float32Array(this.analyser.fftSize);
      await this.setSpeaker(this.speaker);
    }
    clearTimeout(this.idleTimer);
    if (this.context.state === 'suspended') await this.context.resume();
  }

  // A running AudioContext keeps the device's speaker output open even when silent. On the Echo Spot that leaves the
  // amplifier on, and it hisses loudly. So the context sleeps 1.5 s after the last sound or the microphone stops;
  // init() wakes it before anything plays or listens.
  idleSoon() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.context?.state === 'running' && !this.stream && !this.opening && !this.sources.size && !this.pending && !this.holds) {
        void this.context.suspend().catch(() => {});
      }
    }, 1500);
  }

  // Something long that plays through this context (sleep sounds): hold(true) keeps it awake, hold(false) lets it sleep.
  hold(on) { this.holds = Math.max(0, (this.holds || 0) + (on ? 1 : -1)); if (!this.holds) this.idleSoon(); }

  // Your own short sounds (settings: wake, volume, done, announce), decoded ahead so they play at once. useSound(kind,
  // url) loads one (no url: back to the built-in); playOwn(kind) plays it, at most 3 s, and says whether there was one.
  async useSound(kind, url) {
    this.own ??= {};
    if (!url) { delete this.own[kind]; return; }
    await this.init();
    try { this.own[kind] = await this.context.decodeAudioData(await (await fetch(url)).arrayBuffer()); }
    catch { delete this.own[kind]; }
    this.idleSoon();
  }
  playOwn(kind, level = 1) {
    const buffer = this.own?.[kind];
    if (!buffer || !this.context) return false;
    const source = this.context.createBufferSource(), mix = this.context.createGain();
    source.buffer = buffer; mix.gain.value = level; source.connect(mix).connect(this.gain);
    source.onended = () => { source.disconnect(); mix.disconnect(); this.idleSoon(); };
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
    source.start(this.context.currentTime + .01, 0, Math.min(buffer.duration, 3));
    return true;
  }
  // Before an announcement (Home Assistant's Announce): your own sound, else the wake chime.
  async announceSound() { if (!this.playOwn('announce')) await this.chime(); }
  // When it stops listening: your own sound, else the pack's (the jaxels pack has none).
  done() { if (!this.playOwn('done')) void this.notes('done'); }
  // The microphone button: the pack's two notes, lower for muted.
  muteSound(on) { void this.notes(on ? 'mute' : 'unmute'); }

  // A pack's sound (sound-packs.mjs): true when the pack has one for this kind (even an empty, quiet one).
  async notes(kind) {
    const list = (SOUND_PACKS[this.pack] || SOUND_PACKS.jaxels)[kind];
    if (!list) return false;
    if (!list.length) return true;
    await this.init();
    const context = this.context, at = context.currentTime + .012, out = context.createGain();
    out.connect(this.gain);
    let left = 0;
    const finish = () => { if (--left === 0) { out.disconnect(); this.idleSoon(); } };
    for (const [frequency, delay, length, wave, level] of list) {
      const start = at + delay;
      for (const [ratio, part, fade] of wave === 'bell' ? [[1, 1, 1], [2.76, .38, .45], [5.4, .16, .25]] : [[1, 1, 1]]) {
        const tone = context.createOscillator(), gain = context.createGain();
        tone.type = wave === 'bell' ? 'sine' : wave; tone.frequency.setValueAtTime(frequency * ratio, start);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(level * part, start + .006);
        gain.gain.exponentialRampToValueAtTime(.0008, start + length * fade);
        tone.connect(gain).connect(out); left++;
        tone.onended = () => { tone.disconnect(); gain.disconnect(); finish(); };
        tone.start(start); tone.stop(start + length * fade + .02);
      }
    }
    return true;
  }

  // The volume boop: one short, soft, round tone at the new level, so you hear how loud jaxels now is.
  // Two sines an octave apart with a quick rise and a gentle fall; synthesized here, no sound file.
  async boop() {
    const now = performance.now();
    if (now - (this.lastBoop || 0) < 110) return;
    this.lastBoop = now;
    if (this.playOwn('volume', .6)) return;
    if (await this.notes('volume')) return;
    await this.init();
    const context = this.context, at = context.currentTime + .012, out = context.createGain();
    out.gain.setValueAtTime(0, at);
    out.gain.linearRampToValueAtTime(.3, at + .008);
    out.gain.exponentialRampToValueAtTime(.001, at + .17);
    out.connect(this.gain);
    let left = 2;
    for (const [frequency, level] of [[784, 1], [392, .32]]) {
      const tone = context.createOscillator(), mix = context.createGain();
      tone.type = 'sine'; tone.frequency.setValueAtTime(frequency, at); tone.frequency.exponentialRampToValueAtTime(frequency * .94, at + .17);
      mix.gain.value = level; tone.connect(mix).connect(out);
      tone.onended = () => { tone.disconnect(); mix.disconnect(); if (--left === 0) { out.disconnect(); this.idleSoon(); } };
      tone.start(at); tone.stop(at + .19);
    }
  }

  // The wake chime: two quick, soft, rising notes when jaxels hears its wake phrase, so you know it is listening.
  // Synthesized here like the boop; about a quarter of a second.
  async chime() {
    if (this.playOwn('wake')) return;
    if (await this.notes('wake')) return;
    await this.init();
    const context = this.context, at = context.currentTime + .012, out = context.createGain();
    out.connect(this.gain);
    let left = 2;
    for (const [frequency, delay] of [[660, 0], [990, .09]]) {
      const tone = context.createOscillator(), level = context.createGain(), start = at + delay;
      tone.type = 'sine'; tone.frequency.setValueAtTime(frequency, start);
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(.25, start + .01);
      level.gain.exponentialRampToValueAtTime(.001, start + .16);
      tone.connect(level).connect(out);
      tone.onended = () => { tone.disconnect(); level.disconnect(); if (--left === 0) { out.disconnect(); this.idleSoon(); } };
      tone.start(start); tone.stop(start + .18);
    }
  }

  async setSpeaker(id) {
    this.speaker = id;
    if (this.context?.setSinkId) await this.context.setSinkId(id).catch((error) => this.onError(error.message));
  }

  async startMic() {
    if (this.stream) return;
    if (this.opening) return this.opening;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open this page on localhost in a browser that supports microphone access.');
    const opening = (async () => {
      await this.init();
      const deviceId = this.microphone ? { exact: this.microphone } : undefined;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      try {
        this.worklet ??= this.context.audioWorklet.addModule('/pcm-worklet.mjs');
        await this.worklet;
        if (this.opening !== opening) { stream.getTracks().forEach((track) => track.stop()); return; }
        this.stream = stream;
        this.input = this.context.createMediaStreamSource(stream);
        this.processor = new AudioWorkletNode(this.context, 'jaxels-pcm', { numberOfOutputs: 0 });
        this.input.connect(this.processor);
        this.processor.port.onmessage = (event) => this.onChunk(event.data);
      } catch (error) { stream.getTracks().forEach((track) => track.stop()); throw error; }
    })();
    this.opening = opening;
    try { await opening; } finally { if (this.opening === opening) this.opening = null; }
  }

  stopMic() {
    this.opening = null;
    this.stream?.getTracks().forEach((track) => track.stop()); this.stream = null;
    this.input?.disconnect(); this.input = null;
    if (this.processor) { this.processor.port.onmessage = null; this.processor.port.close(); this.processor = null; }
    this.idleSoon();
  }

  setVolume(value) {
    this.volume = value;
    if (this.gain) this.gain.gain.setTargetAtTime(value, this.context.currentTime, .03);
    if (this.player) this.player.volume = value * this.voice;
  }
  // The voice's own loudness (settings voiceLevel, 20–100 %), under the speaker's volume: music and sounds keep theirs.
  setVoice(percent) { this.voice = Math.min(1, Math.max(.2, (Number(percent) || 100) / 100)); if (this.player) this.player.volume = this.volume * this.voice; }

  heardMs() {
    return this.playedFrom && this.context ? Math.max(0, Math.min(this.next, this.context.currentTime) - this.playedFrom) * 1000 : 0;
  }

  stopMotion() {
    if (!this.motionStop) return;
    this.motionStop(); this.motionStop = null;
    this.onMotion({ level: 0 });
  }

  meter(read) {
    this.stopMotion();
    let timer;
    const tick = () => {
      this.onMotion({ level: read().level });
      timer = setTimeout(tick, 34);
    };
    this.motionStop = () => clearTimeout(timer);
    tick();
  }

  interrupt() {
    this.epoch++;
    this.stopMotion();
    window.speechSynthesis?.cancel();
    if (this.player) { this.player.pause(); this.settle?.(); }
    for (const source of this.sources) { try { source.stop(); } catch {} }
    this.sources.clear(); this.pending = 0; this.queue = Promise.resolve(); this.next = 0; this.playedFrom = 0;
    this.onPlaying(false, 0);
    this.idleSoon();
  }

  sendPcm(data, rate) {
    const epoch = this.epoch; this.pending++;
    this.queue = this.queue.then(async () => {
      await this.init();
      if (epoch !== this.epoch || rate < 8000 || rate > 48000) return;
      const pcm = decoded(data), words = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
      if (!words.length) return;
      const buffer = this.context.createBuffer(1, words.length, rate);
      buffer.getChannelData(0).set(Float32Array.from(words, (sample) => sample / 32768));
      const at = Math.max(this.context.currentTime + .018, this.next);
      if (!this.playedFrom) this.playedFrom = at;
      this.next = at + buffer.duration;
      const source = this.context.createBufferSource(); source.buffer = buffer; source.connect(this.analyser);
      const first = !this.sources.size;
      this.sources.add(source);
      if (first) {
        this.onPlaying(true);
        this.meter(() => {
          this.analyser.getFloatTimeDomainData(this.motionSamples);
          const power = this.motionSamples.reduce((sum, sample) => sum + sample * sample, 0);
          return { level: Math.min(1, 4.8 * Math.sqrt(power / this.motionSamples.length)) };
        });
      }
      source.onended = () => {
        this.sources.delete(source); source.disconnect();
        if (!this.sources.size && epoch === this.epoch) { this.stopMotion(); this.onPlaying(false); }
        if (!this.sources.size) this.idleSoon();
      };
      source.start(at);
    }).catch((error) => this.onError(error.message)).finally(() => {
      if (epoch === this.epoch && --this.pending === 0 && !this.sources.size) this.onPlaying(false, 0);
    });
  }

  enqueue(data) {
    const epoch = this.epoch; this.pending++;
    this.queue = this.queue.then(async () => {
      if (epoch !== this.epoch) return;
      this.onPlaying(true);
      data.onStart?.();
      // onProgress(offset) reports which word of data.text is being spoken, so the face can react on that word.
      const progress = (offset) => { if (epoch === this.epoch) data.onProgress?.(offset); };
      try {
        if (data.data) await this.playBlob(new Blob([decoded(data.data)], { type: data.mime || 'audio/mpeg' }), data.text, progress);
        else await this.say(data.text, progress);
      } finally {
        progress(Infinity);
        if (epoch === this.epoch && --this.pending === 0) this.onPlaying(false, 0);
      }
    }).catch((error) => this.onError(error.message));
  }

  playBlob(blob, text = '', progress = () => {}) {
    return new Promise(async (resolve, reject) => {
      const url = URL.createObjectURL(blob), player = new Audio(url);
      this.player = player; player.volume = this.volume * this.voice;
      const marks = speechMarks(text);
      if (marks.duration) player.onplaying = () => {
        if (this.player !== player) return;
        this.meter(() => {
          // Playback position scaled to the audio's real length, so word reactions follow the actual voice.
          const at = Number.isFinite(player.duration) && player.duration > 0
            ? player.currentTime / player.duration * marks.duration : player.currentTime * 1000;
          progress(offsetAt(marks, at));
          return motionAt(marks, at);
        });
      };
      const end = (error) => {
        // An ended element can keep its audio output open; dropping its source releases it.
        player.onended = player.onerror = null; player.removeAttribute('src'); player.load();
        URL.revokeObjectURL(url);
        if (this.player === player) { if (marks.duration) this.stopMotion(); this.player = null; this.settle = null; }
        if (error) reject(error); else resolve();
      };
      this.settle = () => end();
      player.onended = () => end(); player.onerror = () => end(new Error('The browser could not decode this audio.'));
      try {
        if (player.setSinkId && this.speaker) await player.setSinkId(this.speaker);
        if (this.player === player) await player.play();
      } catch (error) { end(error); }
    });
  }

  say(text, progress = () => {}) {
    return new Promise((resolve, reject) => {
      if (!window.speechSynthesis || !text) { resolve(); return; }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.volume = this.volume * this.voice;
      // The reply language (settings; app.mjs sets audio.language): a voice for it when there is one.
      const lang = typeof this.language === 'function' ? this.language() : '';
      if (lang) utterance.lang = lang;
      const voices = window.speechSynthesis.getVoices(), base = (lang || 'en').toLowerCase().split('-')[0];
      const speaks = (voice) => !lang || base === 'en' || String(voice.lang || '').toLowerCase().startsWith(base);
      const local = voices.find((voice) => voice.localService && voice.default && speaks(voice)) || voices.find((voice) => voice.localService && speaks(voice))
        || (base === 'en' ? null : voices.find(speaks));
      if (local) utterance.voice = local;
      const marks = speechMarks(text), epoch = this.epoch;
      // bounded: the voice reports its words, so only those move the reactions on. Voices that report none fall back
      // to the estimated timing.
      let origin = 0, at = 0, bounded = false;
      utterance.onstart = () => {
        if (epoch !== this.epoch) return;
        origin = performance.now();
        progress(0);
        this.meter(() => { const now = at + performance.now() - origin; if (!bounded) progress(offsetAt(marks, now)); return motionAt(marks, now); });
      };
      utterance.onboundary = ({ charIndex, name }) => {
        if (epoch !== this.epoch || name === 'sentence') return;
        bounded = true;
        // The voice reports each word as it starts; this keeps both the talking motion and the reactions on the real word.
        const mark = marks.frames.find((item) => item.offset === charIndex);
        if (mark) { at = mark.at; origin = performance.now(); }
        progress(charIndex);
      };
      const finish = () => { if (epoch === this.epoch) this.stopMotion(); };
      utterance.onend = () => { finish(); resolve(); };
      utterance.onerror = ({ error }) => {
        finish();
        if (['interrupted', 'canceled'].includes(error)) resolve();
        else reject(new Error(`System voice · ${error}`));
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  /** A short tone: 'alarm' (four notes), 'timer-ring' (three), otherwise two. level 0 to 1 scales it (an alarm's soft start). */
  async tone(kind = 'alarm', level = 1) {
    await this.init();
    const notes = kind === 'alarm' ? [660, 880, 660, 880] : kind === 'timer-ring' ? [784, 988, 784] : [523, 784];
    const peak = .17 * Math.max(.05, Math.min(1, level));
    const now = this.context.currentTime;
    // Like the boop and the chime, the last note lets the context sleep (idleSoon): without it the Spot's speaker
    // output stayed open after every alarm and timer (measured Dec 9: output thread out of standby after Stop).
    let left = notes.length;
    notes.forEach((hz, i) => {
      const wave = this.context.createOscillator(), gain = this.context.createGain(), start = now + i * .20;
      wave.frequency.value = hz; gain.gain.setValueAtTime(.002, start); gain.gain.exponentialRampToValueAtTime(peak, start + .025);
      gain.gain.exponentialRampToValueAtTime(.002, start + .16); wave.connect(gain); gain.connect(this.gain); wave.start(start); wave.stop(start + .17);
      wave.onended = () => { wave.disconnect(); gain.disconnect(); if (--left === 0) this.idleSoon(); };
    });
  }
}
