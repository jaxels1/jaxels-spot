// The vinyl style of the music player (settings: Music player, Style; style.css "the vinyl style"). The cover becomes
// the label of a record that turns while the song plays, on a black screen lit from behind in the cover's own colours.
// While a song plays only the record and the song's name show; a tap brings the controls back for a few seconds.
// Reactive (settings: Reactive): the light behind the record follows the music. The page measures the song it plays
// (its own <audio>, through captureStream: never the microphone): the bass lights the inner glow and the record's edge,
// the loudness the outer haze. The glow stays close around the record and only gets brighter and a little bigger.
// The record is drawn once per song into a canvas and turned by the compositor; the glows are soft gradients drawn once
// and only moved, scaled and faded each frame. Nothing is blurred: blur is very slow on the Spot's GPU.
const TURN_MS = 6000, HIDE_MS = 4000, TAU = Math.PI * 2;

export function createVinylView(root, music) {
  const $ = (selector) => root.querySelector(selector);
  const disc = $('.vinyl-disc'), sheen = $('.vinyl-sheen'), rim = $('.vinyl-rim');
  const haze = $('.glow-haze'), lobeA = $('.glow-a'), lobeB = $('.glow-b');
  let on = false, reactive = false, visible = false, busy = false, lyricsOn = false, open = false;
  let cover = null, drawnAt = 0, hideTimer = 0, popTimer = 0;
  let frame = 0, last = 0, rate = 0, ember = 1, orbit = 0, bass = 0, loud = 0;
  const level = { bassAvg: 0, bassTop: .05, loudTop: .1 };
  let sound = null, soundBroken = false, wasPlaying = false;

  const spin = disc.animate([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], { duration: TURN_MS, iterations: Infinity });
  spin.playbackRate = 0;

  // ---- drawing (once per song, and when the screen's size changes) ----
  function seeded(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
  function draw() {
    const pixels = Math.round(264 * (root.clientWidth / 480) * (devicePixelRatio || 1));
    if (!pixels) return;
    for (const canvas of [disc, sheen]) if (canvas.width !== pixels) { canvas.width = canvas.height = pixels; drawnAt = 0; }
    if (drawnAt === pixels) return;
    drawnAt = pixels;
    const k = pixels / 264;
    // The record: grooves with two gaps between songs, pressed a little unevenly (some stretches brighter, a few rings
    // slightly off centre), with specks of dust and one faint scratch, so its turning shows.
    let c = disc.getContext('2d'), random = seeded(11);
    c.setTransform(k, 0, 0, k, 132 * k, 132 * k); c.clearRect(-132, -132, 264, 264);
    c.beginPath(); c.arc(0, 0, 132, 0, TAU); c.fillStyle = '#111'; c.fill();
    c.lineWidth = 1.05;
    for (let r = 94; r <= 130; r += 1.4) {
      if ([104, 118].some((gap) => Math.abs(r - gap) < 1.6)) { c.beginPath(); c.arc(0, 0, r, 0, TAU); c.strokeStyle = '#0c0c0c'; c.lineWidth = 2.6; c.stroke(); c.lineWidth = 1.05; continue; }
      const x = (random() - .5) * .9, y = (random() - .5) * .9, parts = 2 + Math.floor(random() * 3), start = random() * TAU;
      for (let i = 0; i < parts; i++) {
        const shade = 24 + Math.round(random() * 20), from = start + i * TAU / parts;
        c.beginPath(); c.arc(x, y, r, from, from + TAU / parts - .004); c.strokeStyle = `rgb(${shade},${shade},${shade})`; c.stroke();
      }
    }
    c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = .7; c.beginPath(); c.arc(0, 0, 109, 3.49, 4.05); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = .6; c.beginPath(); c.arc(0, 0, 123, .7, .86); c.stroke();
    for (let i = 0; i < 7; i++) {
      const r = 95 + random() * 35, a = random() * TAU;
      c.beginPath(); c.arc(r * Math.cos(a), r * Math.sin(a), .6 + random() * .8, 0, TAU); c.fillStyle = `rgba(255,255,255,${.15 + random() * .25})`; c.fill();
    }
    c.beginPath(); c.arc(0, 0, 131.4, 0, TAU); c.strokeStyle = '#2c2c2c'; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.arc(0, 0, 91, 0, TAU); c.strokeStyle = '#080808'; c.lineWidth = 3; c.stroke();
    c.save(); c.beginPath(); c.arc(0, 0, 88, 0, TAU); c.clip();
    if (cover) {
      const side = Math.min(cover.naturalWidth, cover.naturalHeight);
      c.drawImage(cover, (cover.naturalWidth - side) / 2, (cover.naturalHeight - side) / 2, side, side, -88, -88, 176, 176);
    } else { c.fillStyle = '#22323a'; c.fillRect(-88, -88, 176, 176); }
    c.restore();
    c.beginPath(); c.arc(0, 0, 6, 0, TAU); c.fillStyle = '#000'; c.fill();
    // The shine: light falling across the vinyl (not the paper label) as a soft bow tie, brightest in the middle. It
    // stays still while the record turns under it.
    c = sheen.getContext('2d');
    c.setTransform(k, 0, 0, k, 132 * k, 132 * k); c.clearRect(-132, -132, 264, 264);
    c.save(); c.beginPath(); c.arc(0, 0, 131, 0, TAU); c.arc(0, 0, 92, 0, TAU, true); c.clip();
    c.fillStyle = '#fff';
    for (const [width, alpha] of [[46, .018], [34, .022], [24, .026], [15, .03], [8, .034], [3, .04]]) {
      for (const [middle, strength] of [[-128, 1], [52, .55]]) {
        const half = width * strength / 2 * Math.PI / 180, mid = middle * Math.PI / 180;
        c.globalAlpha = alpha * strength; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 140, mid - half, mid + half); c.closePath(); c.fill();
      }
    }
    c.restore(); c.globalAlpha = 1;
  }

  // The light's colours: the cover's two most colourful, brought to the same brightness, so even a near-black cover
  // glows. A grey cover glows grey. With one colour only, the second is a neighbour of it.
  function colours(image) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
    const c = canvas.getContext('2d'); c.drawImage(image, 0, 0, 16, 16);
    let data;
    try { data = c.getImageData(0, 0, 16, 16).data; } catch { return; }
    const found = [];
    for (let i = 0; i < data.length; i += 4) {
      const [h, s, l] = hsl(data[i], data[i + 1], data[i + 2]);
      found.push({ h, s, score: s * (1 - Math.abs(l - .5) * 1.2) });
    }
    found.sort((a, b) => b.score - a.score);
    const first = found[0], other = found.find((x) => x.s > .12 && Math.min(Math.abs(x.h - first.h), 360 - Math.abs(x.h - first.h)) >= 30);
    const grey = first.s < .08, sa = grey ? 0 : Math.max(.35, first.s);
    const hb = other ? other.h : first.h + 28, sb = grey ? 0 : other ? Math.max(.3, other.s) : sa * .8;
    const paint = (h, s, l, a) => `hsla(${Math.round(h)},${Math.round(s * 100)}%,${Math.round(l * 100)}%,${a})`;
    for (const [name, h, s, l] of [['ga', first.h, sa, .55], ['gb', hb, sb, .52]]) {
      root.style.setProperty(`--${name}1`, paint(h, s, l, 1)); root.style.setProperty(`--${name}5`, paint(h, s, l, .42)); root.style.setProperty(`--${name}0`, paint(h, s, l, 0));
    }
    root.style.setProperty('--glow-rim', paint(first.h, grey ? 0 : Math.min(1, sa + .1), .74, 1));
  }
  function hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > .5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }

  // ---- the controls: hidden while the song plays, shown on a tap, while paused and with the lyrics ----
  // Paused means paused by you (or by voice): the moment between two songs, or a song still loading, is not a pause.
  const paused = () => !music.track || music.paused;
  function setOpen(next, pop = true) {
    if (next !== open) {
      open = next; root.classList.toggle('open', next);
      clearTimeout(popTimer);
      if (next && pop) { root.classList.add('popping'); popTimer = setTimeout(() => root.classList.remove('popping'), 800); }
      else root.classList.remove('popping');
    }
    clearTimeout(hideTimer);
    if (open && !lyricsOn && !paused()) hideTimer = setTimeout(() => setOpen(false), HIDE_MS);
  }

  // ---- the song's sound, for the reactive light ----
  function listen() {
    const element = music.element;
    if (soundBroken || !element) return false;
    try {
      if (!sound) {
        const Context = window.AudioContext || window.webkitAudioContext, capture = element.captureStream || element.mozCaptureStream;
        if (!Context || !capture) throw new Error('this browser cannot measure the music');
        const context = new Context(), analyser = context.createAnalyser(), silent = context.createGain();
        analyser.fftSize = 1024; analyser.smoothingTimeConstant = .15; silent.gain.value = 0;
        analyser.connect(silent); silent.connect(context.destination);
        sound = { context, analyser, stream: capture.call(element), source: null, track: null, bins: new Uint8Array(analyser.frequencyBinCount) };
      }
      // A new song gives the captured stream a new track: the analyser follows it.
      const track = sound.stream.getAudioTracks().find((item) => item.readyState === 'live');
      if (track && track !== sound.track) {
        sound.source?.disconnect();
        sound.source = sound.context.createMediaStreamSource(new MediaStream([track]));
        sound.source.connect(sound.analyser); sound.track = track;
      }
      if (sound.context.state === 'suspended') void sound.context.resume().catch(() => {});
      return Boolean(track);
    } catch (error) {
      soundBroken = true; console.warn(`Vinyl · reactive light off: ${error.message}`);
      return false;
    }
  }
  // A running AudioContext keeps the Spot's amplifier on (it hisses: audio.mjs): it sleeps whenever nothing is measured.
  function rest() { if (sound?.context.state === 'running') void sound.context.suspend().catch(() => {}); }

  function measure(dt) {
    if (!listen()) return [0, 0];
    const { analyser, bins, context } = sound;
    analyser.getByteFrequencyData(bins);
    const hz = context.sampleRate / analyser.fftSize, band = (low, high) => {
      let sum = 0, count = 0;
      for (let i = Math.max(1, Math.round(low / hz)); i <= Math.round(high / hz); i++) { sum += bins[i]; count++; }
      return count ? sum / count / 255 : 0;
    };
    const low = band(40, 150), body = band(40, 4000);
    // Against the song's own recent levels, so a quiet song moves the light as much as a loud one: the bass as it
    // rises over its last second, the loudness as a share of the loudest it has been lately.
    level.bassAvg += (low - level.bassAvg) * Math.min(1, dt * 1.2);
    level.bassTop = Math.max(low, level.bassTop - dt * .08, .05);
    level.loudTop = Math.max(body, level.loudTop - dt * .03, .08);
    const kick = Math.min(1, Math.max(0, (low - level.bassAvg * .9) / Math.max(.04, level.bassTop - level.bassAvg * .9)));
    return [kick, Math.min(1, body / level.loudTop) ** 2];
  }

  // ---- each frame, while something moves ----
  function tick(now) {
    frame = 0;
    const dt = Math.min(.05, Math.max(0, (now - (last || now)) / 1000)); last = now;
    const playing = visible && music.playing, wanted = playing ? 1 : 0;
    // The record speeds up and slows down like a turntable.
    rate += (wanted - rate) * Math.min(1, dt * (wanted ? 2.5 : 1.6));
    if (Math.abs(wanted - rate) < .004) rate = wanted;
    if (Math.abs(spin.playbackRate - rate) > .001 || (rate === wanted && spin.playbackRate !== rate)) spin.playbackRate = rate;
    let moving = rate !== wanted;
    if (reactive) {
      const [kick, loudness] = playing ? measure(dt) : [0, 0];
      const follow = (value, target, fall) => value + (target - value) * (target > value ? Math.min(1, dt * 18) : Math.min(1, dt * fall));
      bass = follow(bass, kick, 3.2); loud = follow(loud, loudness, 2);
      ember += ((playing ? 1 : .45) - ember) * Math.min(1, dt * 2);
      orbit += dt * (playing ? 9 : 3) * Math.PI / 180;
      const unit = root.clientWidth / 480, x = Math.cos(orbit) * 16 * unit, y = Math.sin(orbit) * 16 * unit;
      lobeA.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${(1 + bass * .09).toFixed(4)})`;
      lobeA.style.opacity = ((.42 + bass * .58) * ember).toFixed(3);
      lobeB.style.transform = `translate(${(-x).toFixed(2)}px,${(-y).toFixed(2)}px) scale(${(1 + bass * .07).toFixed(4)})`;
      lobeB.style.opacity = ((.34 + bass * .5) * ember).toFixed(3);
      haze.style.transform = `scale(${(1 + loud * .11).toFixed(4)})`;
      haze.style.opacity = ((.1 + loud * .34) * ember).toFixed(3);
      rim.style.opacity = ((.25 + bass * .75) * ember).toFixed(3);
      moving ||= playing || Math.abs(ember - .45) > .01 || bass > .01 || loud > .01;
      if (!playing) rest();
    }
    if (moving && visible && on) frame = requestAnimationFrame(tick);
    else { last = 0; if (!playing) rest(); }
  }
  function wake() { if (!frame && on && visible) { last = 0; frame = requestAnimationFrame(tick); } }

  // The steady light, without Reactive: fades with the music's pauses (style.css transitions it).
  function steady() {
    if (reactive || !on) return;
    const glow = music.playing ? 1 : .45;
    for (const element of [lobeA, lobeB, haze]) element.style.transform = '';
    lobeA.style.opacity = (.75 * glow).toFixed(3); lobeB.style.opacity = (.6 * glow).toFixed(3);
    haze.style.opacity = (.24 * glow).toFixed(3); rim.style.opacity = (.45 * glow).toFixed(3);
  }

  addEventListener('resize', () => { if (on) draw(); });

  return {
    /** The settings' player: { style: 'default' | 'vinyl', reactive }. */
    configure(player) {
      const nextOn = player?.style === 'vinyl', nextReactive = nextOn && player?.reactive !== false;
      if (nextOn === on && nextReactive === reactive) return;
      on = nextOn; reactive = nextReactive;
      root.classList.toggle('vinyl', on); root.classList.toggle('reactive', reactive);
      if (!on) { setOpen(false, false); cancelAnimationFrame(frame); frame = 0; spin.playbackRate = rate = 0; rest(); return; }
      draw(); steady(); wake();
    },
    /** The cover image loaded (or failed: null). */
    cover(image) {
      cover = image; drawnAt = 0;
      if (image) colours(image);
      if (on) draw();
    },
    /** From the player's render: on screen or not, dimmed under the eyes or not. */
    update(state) {
      const shown = state.visible, changed = shown !== visible;
      visible = shown; busy = state.busy;
      if (!on) return;
      if (changed && !shown) setOpen(false, false);
      // Paused, the controls come up and stay; playing again, they fold away after a few seconds.
      const playing = !paused();
      if (playing !== wasPlaying || changed) {
        wasPlaying = playing;
        if (visible && !playing && music.track) setOpen(true, !open);
        else if (open) setOpen(true, false);
      }
      steady(); wake();
    },
    /** A tap on the screen outside the buttons: true if it showed or hid the controls (then it does not talk). */
    tap() {
      if (!on || !visible || busy || lyricsOn) return false;
      setOpen(!open); return true;
    },
    /** A button was pressed: the controls stay a few seconds longer. */
    touched() { if (on && open) setOpen(true, false); },
    lyrics(shown) { lyricsOn = shown; if (on) setOpen(shown || (visible && Boolean(music.track) && paused()), shown && !open); },
  };
}
