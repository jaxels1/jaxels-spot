// The music player (see lib/music.mjs): plays the queue jaxels found, one song after another, from /api/music/audio/,
// and asks for more songs like the last one when the queue runs low. It gets quieter while jaxels listens, talks or
// rings (duck), and tells jaxels what is playing, for "what's playing" and for pause, skip and stop.
const DUCK_MS = 250;

export class MusicPlayer {
  constructor({ api, log, note, level, onTrack = () => {} }) {
    this.api = api; this.log = log; this.note = note; this.level = level; this.onTrack = onTrack;
    this.queue = []; this.index = -1; this.errors = 0; this.refilling = false; this.paused = false; this.repeat = false;
    this.element = null; this.ramp = 0; this.pausedAt = 0; this.retried = ''; this.handled = ''; this.retry = 0;
    this.onChange = () => {}; this.onProgress = () => {}; this.onState = () => {};
  }

  get track() { return this.queue[this.index] || null; }
  get playing() { return Boolean(this.element && this.track && !this.paused && !this.element.paused); }

  command({ action, tracks, repeat = false }) {
    if (action === 'play') { this.queue = tracks || []; this.index = -1; this.errors = 0; this.paused = false; this.repeat = Boolean(repeat); this.next(); return; }
    if (!this.track) return;
    if (action === 'pause') { this.paused = true; this.pausedAt = performance.now(); this.element?.pause(); this.report(); }
    else if (action === 'resume') { this.paused = false; void this.element?.play().catch((error) => this.failed(error)); this.report(); }
    else if (action === 'next') { this.paused = false; this.next(); }
    else if (action === 'repeat' || action === 'repeat-off') { this.repeat = action === 'repeat'; this.report(); }
    else if (action === 'previous') {
      this.paused = false;
      // Like a music app: a few seconds in, "go back" starts the song again; at its start, it goes to the one before.
      if (this.element && this.element.currentTime > 5) { this.element.currentTime = 0; void this.element.play().catch(() => {}); this.report(); }
      else { this.index = Math.max(-1, this.index - 2); this.next(); }
    } else if (action === 'stop') this.stop();
  }

  next() {
    clearTimeout(this.retry);
    this.index++;
    if (!this.track) { this.stop(); return; }
    const element = this.element ??= this.create();
    element.src = `/api/music/audio/${this.track.id}`;
    element.volume = this.level();
    void element.play().catch((error) => this.failed(error));
    this.onTrack(this.track);
    this.report();
    void this.refill();
  }

  create() {
    const element = new Audio();
    element.preload = 'auto';
    // On repeat the song starts again when it ends (the lyrics follow its position: onseeked/onplay below).
    element.onended = () => {
      this.errors = 0;
      if (this.repeat && this.track) { element.currentTime = 0; void element.play().catch((error) => this.failed(error)); return; }
      this.next();
    };
    element.ontimeupdate = () => this.onProgress();
    // The lyrics follow the song's own position: a jump, a stall or a restart re-syncs them.
    element.onseeked = element.onpause = element.onplay = element.onwaiting = () => { this.onChange(); this.onState(); };
    element.onerror = () => this.failed(new Error(element.error?.message || 'the song could not be played'));
    element.onplaying = () => {
      this.errors = 0; this.handled = '';
      // The next song's audio is found while this one plays, so it starts at once.
      const after = this.queue[this.index + 1];
      if (after) void this.api('music/prepare', { id: after.id }).catch(() => {});
    };
    return element;
  }

  failed(error) {
    const track = this.track, element = this.element, src = element?.src || '';
    // One failed load reports twice (the element's error and play() refusing): it counts once.
    if (!track || error?.name === 'AbortError' || src === this.handled) return;
    this.handled = src;
    this.log(`Music · ${track.title} · ${error?.message || error}`);
    // YouTube sometimes refuses a song's audio for a moment: try it once more, from where it was, before skipping.
    if (this.retried !== track.id) {
      this.retried = track.id;
      const at = element?.currentTime || 0;
      clearTimeout(this.retry);
      this.retry = setTimeout(() => {
        if (this.track !== track || this.paused || !element) return;
        element.src = `/api/music/audio/${track.id}?again=1`;
        if (at > 1) element.addEventListener('loadedmetadata', () => { element.currentTime = at; }, { once: true });
        void element.play().catch((retryError) => this.failed(retryError));
      }, 1500);
      return;
    }
    // A song that will not play is skipped; three in a row means the music service is in trouble.
    if (++this.errors >= 3) { this.note('Music stopped: the home server could not play the songs.', true); this.stop(); return; }
    this.next();
  }

  async refill() {
    if (this.refilling || this.queue.length - this.index > 3 || !this.track) return;
    this.refilling = true;
    try {
      const { tracks } = await this.api('music/more', { id: this.queue.at(-1).id });
      const known = new Set(this.queue.map((item) => item.id));
      this.queue.push(...tracks.filter((item) => !known.has(item.id)));
    } catch (error) { this.log(`Music · more songs · ${error.message}`); }
    finally { this.refilling = false; }
  }

  stop() {
    if (this.element) { this.element.pause(); this.element.removeAttribute('src'); this.element.load(); }
    this.queue = []; this.index = -1; this.paused = false; this.repeat = false;
    this.report();
  }

  // The level follows jaxels: lower while it listens or talks, back up after, in a quarter of a second.
  duck() {
    const element = this.element;
    if (!element || !this.track) return;
    const want = this.level();
    if (Math.abs(element.volume - want) < .01) return;
    cancelAnimationFrame(this.ramp);
    const from = element.volume, start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / DUCK_MS);
      element.volume = Math.max(0, Math.min(1, from + (want - from) * t));
      if (t < 1) this.ramp = requestAnimationFrame(step);
    };
    this.ramp = requestAnimationFrame(step);
  }

  report() {
    this.onChange(); this.onState();
    const track = this.track;
    void this.api('music/state', { track: track ? { id: track.id, title: track.title, artist: track.artist } : null, playing: Boolean(track) && !this.paused, repeat: Boolean(track) && this.repeat })
      .catch(() => {});
  }
}
