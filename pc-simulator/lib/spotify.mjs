// Spotify Connect (settings: spotify { on, name }): the Spot shows up in the Spotify app as a speaker, by the name set
// here, for anyone on the same Wi-Fi with Spotify Premium. librespot (an open Spotify Connect client, MIT licence,
// built for the Spot as libjxspotify.so) does the Spotify part; this file runs it and passes its sound on.
//  - Sound: librespot writes 16-bit stereo at 44.1 kHz to its stdout. It is read at the pace it plays (a little ahead),
//    so librespot keeps the Spotify app's position right, and passed to the page as an endless WAV stream
//    (/api/music/audio/@<track>), which the page's music player plays like any song: it ducks while jaxels talks.
//  - What is playing: librespot runs a small shell script on each event (--onevent) that appends the event to a file;
//    it is read a few times a second. The page gets 'spotify' events: the song, playing or paused, stopped.
//  - Pause and resume by voice hold the sound here (librespot waits; the app shows it paused when it notices). Stop,
//    or playing something else by voice, ends the Spotify session, as on any speaker.
// Nothing runs when the binary is missing (the PC simulator), when it is turned off, or until something is played.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 44_100 * 4;          // bytes a second: 16-bit stereo
const LEAD_S = 0.6;               // how far ahead of real time the sound is read
const RS = '\x1e', US = '\x1f';   // between events, between fields

/** librespot for this device: JAXELS_SPOTIFY_BIN, else libjxspotify.so beside the Node runtime, else ''. */
export function spotifyBinary(env = process.env) {
  // A stand-in for checks (work/fake-librespot.mjs) is a Node script.
  if (env.JAXELS_SPOTIFY_BIN) return existsSync(env.JAXELS_SPOTIFY_BIN) ? env.JAXELS_SPOTIFY_BIN : '';
  for (const dir of String(env.LD_LIBRARY_PATH || '').split(':').filter(Boolean)) {
    const file = join(dir, 'libjxspotify.so');
    if (existsSync(file)) return file;
  }
  return '';
}

/** The WAV header of a stream with no end. */
function wavHeader() {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(0xFFFFFFFF, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(44_100, 24); h.writeUInt32LE(RATE, 28); h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(0xFFFFFFFF - 36, 40);
  return h;
}

// Each event, one printf (one write, so events written at once do not mix): name=value fields, then a separator.
const EVENT_SCRIPT = `#!/system/bin/sh
printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s\\037%s\\037%s\\037%s\\036' "e=$PLAYER_EVENT" "id=$TRACK_ID" "name=$NAME" "artists=$ARTISTS" "album=$ALBUM" "covers=$COVERS" "duration=$DURATION_MS" "position=$POSITION_MS" "show=$SHOW_NAME" >> "$JX_EVENTS"
`;

/** Parses the event file's new text: [{ e, id, name, ... }] and what is left of an event still being written. */
export function parseEvents(text) {
  const parts = text.split(RS), rest = parts.pop();
  return { events: parts.filter(Boolean).map((record) => Object.fromEntries(record.split(US).filter(Boolean).map((field) => {
    const at = field.indexOf('=');
    return [field.slice(0, at), field.slice(at + 1)];
  }))), rest };
}

export function createSpotify({ dataDir, config, toPages, log = () => {} }) {
  const binary = spotifyBinary();
  const dir = join(dataDir, 'spotify'), eventsFile = join(dir, 'events'), script = join(dir, 'event.sh');
  let child = null, running = '', restartTimer = 0, failures = 0, offset = 0, partial = '', poll = 0;
  let listener = null, held = false, sent = 0, startedAt = 0, resumeTimer = 0;
  let track = null, playing = false, position = { ms: 0, at: 0 };
  const covers = new Map(); // '@id' -> cover address, the last 50

  const settings = () => ({ on: config().spotify?.on !== false, name: String(config().spotify?.name || 'Jaxels').slice(0, 40) });
  const proxy = () => config().internet?.use === 'relay' ? String(config().internet.relay || '') : '';
  const signature = () => `${settings().name}|${proxy()}`;

  function start() {
    mkdirSync(join(dir, 'cache'), { recursive: true });
    writeFileSync(script, EVENT_SCRIPT, { mode: 0o755 });
    writeFileSync(eventsFile, ''); offset = 0; partial = '';
    // One left running by a brain that was killed (it would keep the name in the Spotify app): stopped first.
    try {
      const old = Number(readFileSync(join(dir, 'pid'), 'utf8'));
      if (old > 1 && readFileSync(`/proc/${old}/cmdline`, 'utf8').includes('spotify')) process.kill(old, 'SIGKILL');
    } catch {}
    const [program, ...lead] = binary.endsWith('.mjs') ? [process.execPath, binary] : [binary];
    const args = [...lead, '--name', settings().name, '--backend', 'pipe', '--device-type', 'speaker', '--bitrate', '320',
      '--format', 'S16', '--initial-volume', '100', '--enable-volume-normalisation', '--cache', join(dir, 'cache'),
      '--disable-audio-cache', '--onevent', `/system/bin/sh ${script}`, ...(proxy() ? ['--proxy', proxy()] : [])];
    running = signature();
    child = spawn(program, args, { env: { ...process.env, JX_EVENTS: eventsFile }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const me = child;
    try { writeFileSync(join(dir, 'pid'), String(child.pid || '')); } catch {}
    child.stdout.on('data', (chunk) => pace(chunk));
    let errors = '';
    child.stderr.on('data', (data) => {
      errors = (errors + data).slice(-4000);
      // Only its trouble goes to the log (its other lines name the account and the phone).
      for (const line of String(data).split('\n')) if (/\b(?:ERROR|WARN)\b/.test(line)) log(`Spotify · ${line.replace(/^\[[^\]]*\]\s*/, '').slice(0, 160)}`);
    });
    child.on('error', (error) => log(`Spotify · ${error.message}`));
    child.on('exit', (code) => {
      if (child !== me) return;
      child = null; running = '';
      if (track) { track = null; playing = false; toPages('spotify', { action: 'stop' }); }
      if (!want()) return;
      // It comes back by itself: at once after a stop asked for, later after a crash (up to a minute apart).
      const wait = code === 0 || code === null ? 500 : Math.min(60_000, 2000 * 2 ** failures++);
      clearTimeout(restartTimer); restartTimer = setTimeout(apply, wait);
    });
    clearInterval(poll); poll = setInterval(readEvents, 300);
    log(`Spotify · ready as “${settings().name}” in the Spotify app`);
  }

  function stop() {
    clearTimeout(restartTimer); clearInterval(poll);
    const old = child; child = null; running = '';
    if (old) { old.kill('SIGTERM'); setTimeout(() => { if (old.exitCode === null) old.kill('SIGKILL'); }, 2000); }
    if (track) { track = null; playing = false; toPages('spotify', { action: 'stop' }); }
  }

  const want = () => Boolean(binary) && settings().on;
  /** Starts, stops or restarts librespot to match the settings. */
  function apply() {
    if (!want()) { if (child) stop(); return; }
    if (child && running === signature()) return;
    if (child) stop();
    start();
  }

  // ---- sound -----------------------------------------------------------------------------------------------------------

  // Reading goes on only when nothing holds it: a pause, the page not keeping up, or being ahead of real time.
  let draining = false, pacedUntil = 0;
  function resume() {
    if (held || draining) return;
    const wait = pacedUntil - Date.now();
    clearTimeout(resumeTimer);
    if (wait > 0) { resumeTimer = setTimeout(resume, wait); return; }
    child?.stdout.resume();
  }
  function pace(chunk) {
    const now = Date.now();
    // Behind real time (librespot paused, or was slow): the clock moves up, so what was missed does not come in a rush.
    if (!startedAt) startedAt = now;
    if (sent / RATE - (now - startedAt) / 1000 < -0.3) startedAt = now - (sent / RATE - 0.3) * 1000;
    const to = listener;
    if (to && !to.destroyed && !to.write(chunk)) {
      child?.stdout.pause(); draining = true;
      to.once('drain', () => { draining = false; resume(); });
    }
    sent += chunk.length;
    const ahead = sent / RATE - (now - startedAt) / 1000;
    if (ahead > LEAD_S) { child?.stdout.pause(); pacedUntil = now + (ahead - LEAD_S) * 1000; resume(); }
  }

  // ---- events ----------------------------------------------------------------------------------------------------------

  function readEvents() {
    let size;
    try { size = statSync(eventsFile).size; } catch { return; }
    if (size <= offset) return;
    const buffer = Buffer.alloc(Math.min(size - offset, 256_000)), file = openSync(eventsFile, 'r');
    try { readSync(file, buffer, 0, buffer.length, offset); } finally { closeSync(file); }
    offset += buffer.length;
    const { events, rest } = parseEvents(partial + buffer.toString('utf8'));
    partial = rest;
    for (const event of events) handle(event);
  }

  const lines = (value) => String(value || '').split('\n').map((line) => line.trim()).filter(Boolean);
  function handle(event) {
    const now = Date.now(), ms = Number(event.position);
    if (Number.isFinite(ms) && event.position !== '') position = { ms, at: now };
    if (event.e === 'track_changed' && event.id) {
      const id = `@${event.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}`;
      const cover = lines(event.covers)[0] || '';
      if (cover) { covers.set(id, cover); if (covers.size > 50) covers.delete(covers.keys().next().value); }
      track = { id, title: String(event.name || 'Spotify').slice(0, 200), artist: (lines(event.artists).join(', ') || String(event.show || '')).slice(0, 200) || 'Spotify',
        album: String(event.album || '').slice(0, 200), seconds: Math.round(Number(event.duration) / 1000) || 0, source: 'spotify' };
      position = { ms: 0, at: now };
      send();
    } else if (event.e === 'playing') { playing = true; failures = 0; held = false; resume(); send(); }
    else if (event.e === 'paused') { playing = false; send(); }
    else if (event.e === 'seeked' || event.e === 'position_correction') send();
    else if (event.e === 'stopped' || event.e === 'session_disconnected') {
      if (track) { track = null; playing = false; toPages('spotify', { action: 'stop' }); }
    } else if (event.e === 'session_connected') log('Spotify · a phone connected');
  }
  const positionNow = () => position.ms + (playing ? Date.now() - position.at : 0);
  function send() { if (track) toPages('spotify', { action: 'play', track, playing, position: positionNow() }); }

  return {
    available: () => Boolean(binary),
    apply,
    /** What is playing from Spotify now, or null. */
    now: () => (track ? { track, playing, position: positionNow() } : null),
    /** The page's player asks for the sound: it gets it from now on (an earlier listener is let go). */
    listen(request, response, headers) {
      if (!child) { response.writeHead(404, headers); return response.end(); }
      if (listener && listener !== response) { listener.end(); draining = false; }
      listener = response;
      response.writeHead(200, { ...headers, 'content-type': 'audio/wav' });
      response.write(wavHeader());
      response.on('close', () => { if (listener === response) { listener = null; draining = false; resume(); } });
    },
    /** A song's cover, passed through from Spotify's picture server. */
    async art(id, response, headers) {
      const url = covers.get(id);
      if (!url || !/^https:\/\/[\w.-]+\.(?:scdn\.co|spotifycdn\.com)\//.test(url)) { response.writeHead(404, headers); return response.end(); }
      try {
        const upstream = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
        const type = upstream.headers.get('content-type') || '';
        if (!upstream.ok || !type.startsWith('image/')) throw new Error('no picture');
        const body = Buffer.from(await upstream.arrayBuffer());
        response.writeHead(200, { ...headers, 'content-type': type, 'content-length': body.length });
        response.end(body);
      } catch { if (!response.headersSent) response.writeHead(502, headers); response.end(); }
    },
    /** "Pause" and "resume" by voice: the sound is held here, and librespot waits for it. */
    hold(on) {
      held = Boolean(on);
      if (held) child?.stdout.pause(); else resume();
      if (track) { playing = !held; send(); }
    },
    /** "Stop", or something else played by voice: the Spotify session ends (the Spot stays in the app's list). */
    release() { if (child && track) { stop(); setTimeout(apply, 300); } },
    stop,
  };
}
