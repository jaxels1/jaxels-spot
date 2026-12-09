import { createServer } from 'node:http';
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { homedir, networkInterfaces } from 'node:os';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openStore, string } from './lib/state.mjs';
import { complete, getProvider, listModels, parseArguments } from './lib/providers.mjs';
import { animationPrompt, createExecutor, demoAnswer, hesitationPrompt, lengthPrompt, localPerformancePrompt, localSearchPrompt, performancePrompt, screenPrompt, searchPrompt, spokenTime, stallLine, timePrompt, toolFits, toolsFor } from './lib/tools.mjs';
import { cueFilter, parseCue } from './public/performance.mjs';
import { builtins } from './public/eye-dsl.mjs';
import { normalizeGesture, tuneExpression } from './public/agent-eyes.mjs';
import { openVosk, recordingWav, speech, transcribe } from './lib/media.mjs';
import { checkHome, cloudTrouble, homeBase, homeOn, homeParts, rest, useInternetStatus, withHome } from './lib/home-server.mjs';
import { openRealtime } from './lib/realtime.mjs';
import { confirmation, musicCommand, quickCommand, spokenDuration, spokenWhen, withoutWake } from './lib/quick.mjs';
import { quickNote, textOnly, trimmed } from './lib/conversation.mjs';
import { deviceCommand, volumeFor, volumeLevel } from './lib/device.mjs';
import { findPicture, sendPicture } from './lib/pictures.mjs';
import { stepLine, stepsCommand, stepsFrom } from './lib/steps.mjs';
import { listItems, parseScreenCue, pictureAsked, screenAsk, screenHint } from './public/screen.mjs';
import { findMusic, lyricsFor, moreMusic, musicPick, prepareMusic, relayMusic, useRelay } from './lib/music.mjs';
import { createInternet } from './lib/internet.mjs';

const port = Number(process.env.JAXELS_PORT || 8080);
const directory = process.env.JAXELS_DATA_DIR || resolve(homedir(), '.jaxels-pc');
// By default only this machine can open jaxels. With JAXELS_HOST=0.0.0.0 (the Echo Spot's launcher sets it), browsers on
// the same Wi-Fi can open the settings page after pairing: the Spot shows a QR code and a 6-digit code, /pair checks the
// code and gives that browser the jaxels_spot cookie, and every request from another machine must carry it.
const bindHost = process.env.JAXELS_HOST || '127.0.0.1';
const lan = !['127.0.0.1', 'localhost', '::1'].includes(bindHost);
const spotToken = lan ? pairingCode() : '';
function pairingCode() {
  if (process.env.JAXELS_SPOT_TOKEN) return process.env.JAXELS_SPOT_TOKEN;
  const file = resolve(directory, 'spot-token');
  try { const saved = readFileSync(file, 'utf8').trim(); if (/^[\w-]{24,}$/.test(saved)) return saved; } catch {}
  mkdirSync(directory, { recursive: true });
  const code = randomBytes(24).toString('base64url');
  writeFileSync(file, code, { mode: 0o600 });
  return code;
}
let pairing = null; // { code, expires, attempts } while the Spot's browser panel offers a code
function lanAddress() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, items]) => (items || []).map((item) => ({ name, ...item })))
    .filter((item) => item.family === 'IPv4' && !item.internal);
  // Wi-Fi first (wlan0 on the Spot, "Wi-Fi" on Windows), then wired; virtual adapters (Hyper-V, WSL, VPNs) last.
  const real = all.filter((item) => !/vethernet|virtual|vmware|vbox|docker|wsl|hyper-v|tailscale|zerotier|bluetooth/i.test(item.name));
  return (real.find((item) => /^(wlan|wi-?fi|wireless)/i.test(item.name)) || real.find((item) => /^(eth|en)/i.test(item.name))
    || real[0] || all[0])?.address || '';
}
const loopback = (address = '') => address === '::1' || address === '127.0.0.1' || address === '::ffff:127.0.0.1';
function paired(request) {
  if (loopback(request.socket.remoteAddress)) return true;
  if (!spotToken) return false;
  const cookie = /(?:^|;\s*)jaxels_spot=([^;]+)/.exec(request.headers.cookie || '')?.[1] || '';
  const given = Buffer.from(cookie), wanted = Buffer.from(spotToken);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const basePath = resolve(publicDir);
const store = openStore(directory);
const sessions = new Map();
// The conversations of pages that went away, by page: a page that reconnects or reloads (its id is kept for the tab)
// carries on where it was, and the home model does not have to read it all again.
const resting = new Map();
// The song the Spot's page is playing ({ track: { id, title, artist }, playing }), as it last said; null when none.
let nowPlaying = null;
// Music commands go to every page: only the Spot's own page plays (a paired phone only shows what happened).
const toPages = (type, data) => { for (const s of sessions.values()) send(s, type, data); };
// Where the internet comes from: the home network or the relay (settings, Connections, Internet).
const internet = createInternet({ config: () => store.config, onChange: (status) => toPages('internet', status), log: (text) => toPages('log', { text }) });
useRelay(() => internet.forHomeServer());
useInternetStatus(() => internet.online());
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.ico': 'image/x-icon' };
const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(self), microphone=(self), speaker-selection=(self)',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};
const json = (response, status, value) => { response.writeHead(status, { ...headers, 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
const message = (error) => {
  let value = String(error?.message || 'Unexpected error.').slice(0, 400);
  const secrets = [...Object.values(store.config.providers).map((p) => p.key), store.config.stt.key, store.config.tts.key, store.config.search.key,
    store.config.home.key, ...store.config.webhooks.map((hook) => hook.key)].filter(Boolean);
  for (const secret of secrets) value = value.replaceAll(secret, '[key]');
  return value;
};

async function bytes(request, limit = 4_000_000) {
  const chunks = []; let count = 0;
  for await (const chunk of request) {
    count += chunk.length;
    if (count > limit) throw new Error('Request exceeds the size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function body(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('Expected JSON.');
  return JSON.parse((await bytes(request)).toString() || '{}');
}

function send(session, type, data = {}) {
  if (session.response.destroyed || session.response.writableEnded) return;
  if (session.response.writableLength > 1_800_000) return session.response.destroy();
  if (type === 'error') data = { ...data, message: message(new Error(data.message)) };
  session.response.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
}

// Music actions after which jaxels does not listen for a follow-up (it would duck the music it just started).
const MUSIC_ON = new Set(['play', 'resume', 'next', 'previous', 'repeat', 'repeat-off']);
// Small home models answer a follow-up on its own ("how many people live there?" about the world, not the city just named).
const FOLLOW_ON = 'Questions follow on from the conversation: "how many people live there" right after a city means that city.';
// What Whisper writes for a moment with no words in it (room noise, a breath) in the follow-up window.
// The wake word as Whisper writes it down, generously ("Computer", "compute her", "commuter"): a real call that is
// turned away is worse than a false wake let through.
const wakeHeard = (said) => /comput|compu|puter|pewter|kompu|commuter/i.test(String(said || ''));
const NOTHING_SAID = /^\W*(?:you|thank you|thanks|thanks for watching|bye|okay|ok|um+|uh+|hmm+|mm+)\W*$/i;
const clampFollowUp = (seconds) => Math.min(15, Math.max(0, Number(seconds) || 0));

// What is going on, for the model: the music and the timers, alarms and reminders that are set.
function situation(now = new Date()) {
  const parts = [];
  if (nowPlaying?.track) {
    const { title, artist } = nowPlaying.track;
    parts.push(`Music ${nowPlaying.playing ? 'playing' : 'paused'}: ${title}${artist ? ` by ${artist}` : ''}.`);
  }
  const waiting = store.alarms().filter((item) => !item.fired && item.due > +now).sort((a, b) => a.due - b.due).slice(0, 4);
  if (waiting.length) parts.push(`Set: ${waiting.map((item) => item.kind === 'timer'
    ? `${item.label || 'a'} timer, ${spokenDuration(Math.max(1, Math.round((item.due - now) / 1000)))} left`
    : `${item.label || `a ${item.kind}`} at ${spokenWhen(item.due, now)}`).join('; ')}.`);
  return parts.join(' ');
}

/** The model's instructions. On the home model they never change from turn to turn (the clock rides in the note before
 * each question), so it reads them once and keeps them. */
function systemPrompt(config, local, voiced, clock = '', now = '') {
  return `${config.personality}\nUse tools for real actions.${local ? ' Most questions need no tool: answer them in words. Call a tool only when the question asks for exactly what that tool does.' : ''} To play music, call play_music; never say music is playing unless play_music returned it. For arithmetic, call calculate. ${FOLLOW_ON}${hesitationPrompt} ${local ? `${localPerformancePrompt()} ${localSearchPrompt}` : `${animationPrompt(config)} ${performancePrompt()} ${searchPrompt}`}${voiced ? ` ${screenPrompt}` : ''} ${timePrompt} ${lengthPrompt} Ask for a place if weather is ambiguous. Do not guess a tool result. ${local ? 'A note before each question gives the local date and time and what is going on: use it only when it is needed, never repeat it. Your answers are spoken aloud: plain sentences only, no markdown, asterisks or emoji.' : `${clock}${now ? ` ${now}` : ''}`}`;
}

// The home model reads its instructions and tools (about 2,100 tokens) in 6 to 17 s on the home server's CPU, and
// remembers them while it stays loaded: a question after that is read in under a second (measured Dec 8 2026). So the
// brain has it read them before anyone asks: when it starts, and whenever the model is found not loaded (the home
// server restarted). It looks once a minute (GET /api/ps, which changes nothing).
let turnsRunning = 0, warming = false, warmedFor = '';
function homeChat(saved = store.config) {
  if (saved.provider === 'ollama') return saved;
  return saved.homeServer?.use === 'local' && homeBase(saved) ? withHome(saved, { chat: true }) : null;
}
async function warmHome() {
  const config = homeChat();
  if (!config || warming || turnsRunning) return;
  const provider = getProvider(config, 'ollama'), base = String(provider.url || '').replace(/\/+$/, '');
  if (!base || !provider.model) return;
  warming = true;
  try {
    const system = systemPrompt(config, true, true), key = `${base} ${provider.model} ${system.length}`;
    const loaded = await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json())
      .then((ps) => (ps.models || []).some((m) => m.name === provider.model || m.model === provider.model), () => null);
    if (loaded === null || (loaded && warmedFor === key)) return;
    // The reply itself is not wanted: the request stops at its first word, once the prompt has been read.
    const stop = new AbortController(), began = performance.now();
    await complete(provider, [{ role: 'user', text: 'Hello.' }], system, toolsFor(config, true), () => stop.abort(), stop.signal).catch(() => {});
    if (!turnsRunning) warmedFor = key;
    console.log(`Home model ready: instructions read in ${((performance.now() - began) / 1000).toFixed(1)} s`);
  } finally { warming = false; }
}

function clean(session) {
  session.turn?.abort(); session.realtime?.close(); session.wake?.close();
  session.camera?.abort();
}

function cameraRequest(session, question, signal) {
  session.camera?.abort();
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const finish = () => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); session.camera = null; };
    const abort = () => { finish(); reject(new Error('Camera request cancelled.')); };
    const timeout = setTimeout(abort, 30_000);
    signal?.addEventListener('abort', abort, { once: true });
    session.camera = { id, abort, resolve(image) { finish(); resolve(image); } };
    send(session, 'camera', { id, question });
  });
}

// Microphone mode (the Spot as the computer's USB microphone) is the page's to start: the page that is talking says
// whether it can ({ on }) or why not ({ error }), so the model never says it is on when it is not.
function micRequest(session, on, signal) {
  session.mic?.abort();
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (result) => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); session.mic = null; resolve(result); };
    const abort = () => finish({ error: 'Turn cancelled.' });
    const timeout = setTimeout(() => finish({ error: 'The screen did not answer.' }), 5000);
    signal?.addEventListener('abort', abort, { once: true });
    session.mic = { id, abort, answer: finish };
    send(session, 'mic_mode', { id, on });
  });
}

const CUE_INTENSITY = .7;
const CUE_PATTERN = /\[\[[^\]]{0,48}\]\]/g;

// Plain words for the screen when the voice service refuses; the full error stays in the log.
function voiceTrouble(error) {
  const text = message(error);
  if (/\b429\b|quota|rate.?limit/i.test(text)) return { title: 'Voice out of quota', hint: 'Try later or change the voice model',
    message: 'The voice is out of quota for now. Try again later, pick another voice model in Voice, or turn on billing for the key.' };
  if (/\b40[13]\b|api key|permission/i.test(text)) return { title: 'Voice key refused', hint: 'Check the key in Voice',
    message: 'The voice service did not accept the key. Check it in Voice or Connections.' };
  return { title: 'Voice failed', hint: 'Details are in Activity', message: `The voice failed: ${text.slice(0, 140)}` };
}

// Whether at in text is inside a [[cue]], or one still being written: a sentence never ends there ([[picture: x]]
// was cut at its colon, and "[[picture:" was spoken).
const inCue = (text, at) => text.lastIndexOf('[[', at) > text.lastIndexOf(']]', at);

function sentenceQueue(deliver) {
  let pending = '';
  return {
    append(text) {
      pending += text;
      while (pending.length) {
        let boundary = -1;
        for (const match of pending.matchAll(/[.!?…](?:\s|$)|[;:]\s/g)) if (!inCue(pending, match.index)) { boundary = match.index + 1; break; }
        if (boundary < 0 && pending.length >= 145) {
          boundary = pending.lastIndexOf(' ', 125);
          if (boundary >= 0 && inCue(pending, boundary)) boundary = pending.lastIndexOf('[[', boundary);
          if (boundary <= 0) boundary = -1;
        }
        if (boundary < 0) break;
        const sentence = pending.slice(0, boundary).trim(); pending = pending.slice(boundary).trimStart();
        if (sentence) deliver(sentence);
      }
    },
    finish() { if (pending.trim()) deliver(pending.trim()); pending = ''; },
  };
}

async function turn(session, input) {
  session.turn?.abort();
  const aborter = new AbortController(); session.turn = aborter;
  const signal = aborter.signal, turnId = string(input.turn, 60) || crypto.randomUUID();
  const saved = store.config, started = performance.now();
  let hasSearchAnswer = false, visible = false, echoed = '';
  const emit = (type, data = {}) => {
    if (signal.aborted) return;
    if (['delta', 'audio', 'speak'].includes(type)) visible = true;
    send(session, type, { ...data, turn: turnId });
    // A Google Search answer is shown in full, but only its start is read out: the whole of it took a minute to say.
    if (type === 'search_result') { hasSearchAnswer = true; pipeline.append(firstSentences(data.answer, 2)); }
  };
  const metric = (label) => emit('metric', { label, ms: Math.round(performance.now() - started) });
  // The model's play_music: the same as "play ..." (answerQuick below), with the model choosing what to play.
  const playMusic = async (query, sig = signal) => {
    try {
      const pick = musicPick(query), tracks = await findMusic(config, pick, sig);
      if (!tracks.length) return { error: `Nothing was found for ${pick}.` };
      if (sig?.aborted) return { error: 'Turn cancelled.' };
      toPages('music', { action: 'play', tracks }); busy = true;
      return { playing: { title: tracks[0].title, artist: tracks[0].artist }, then: 'songs like it' };
    } catch (error) {
      emit('log', { text: `Music · ${message(error)}` });
      return { error: `Music cannot play right now: ${message(error)}` };
    }
  };
  // The Spot itself (lib/device.mjs): its volume changes on the page at once; turning it off or restarting only asks, and
  // the page listens for the yes, which the next turn hears (pendingPower). Nothing powers off without that yes.
  let volumeNow = Number(input.volume);
  const askPower = (action) => { session.pendingPower = { action, at: Date.now() }; emit('listen-again', {}); };
  const device = {
    volume: (args) => {
      const next = volumeFor(args, volumeNow);
      if (next === null) return { error: 'Give a level from 0 to 10, or change up or down.' };
      volumeNow = next; emit('device', { volume: next });
      return { volume: volumeLevel(next) };
    },
    power: (action) => {
      if (!['off', 'restart'].includes(action)) return { error: 'action is off or restart.' };
      askPower(action);
      return { asked: action, waiting_for: 'the user to say yes' };
    },
    // A recipe or how-to on the screen, one step at a time (lib/steps.mjs); the first step is said at once.
    steps: (input) => {
      const shown = stepsFrom(input);
      if (!shown) return { error: 'Give at least two steps.' };
      session.steps = { ...shown, index: 0, at: Date.now() };
      emit('screen', { kind: 'steps', ...shown, index: 0 });
      return { showing: 'step 1', steps: shown.steps.length, say: stepLine(shown.steps, 0) };
    },
  };
  const tool = createExecutor(store, emit, (q, sig) => cameraRequest(session, q, sig), signal, playMusic, (on, sig) => { busy = true; return micRequest(session, on, sig); }, device);
  let text = string(input.text, 4000), playQueue = Promise.resolve(), heard = false, firstToken = true, busy = false, quiet = false;
  const voiced = input.speak !== false && saved.tts.service !== 'off';
  // A page whose device has no system voice (the Spot: LineageOS ships no text-to-speech engine) asks for Gemini's.
  const asked = input.voice === 'gemini' && saved.tts.service === 'browser' && saved.providers.gemini.key
    ? { ...saved, tts: { ...saved.tts, service: 'gemini', model: '', voice: '', key: '' } } : saved;
  // With a home server set, parts the cloud cannot serve right now (no internet, an outage, no quota) go to it.
  const atHome = await homeParts(asked);
  let config = atHome ? withHome(asked, atHome) : asked;
  if (atHome && Object.values(atHome).some(Boolean)) emit('log', { text: `Home server · ${Object.keys(atHome).filter((part) => atHome[part]).join(', ')}` });
  let voice = config;
  let voiceFailed = false, batch = [], wordsSaid = false, screenCued = false, pictured = false, listWanted = false, listed = false, numberWanted = false, numbered = false;
  const say = (sentence) => {
    // Cues ride inside their sentence so the face acts them as the words are heard; the voice never reads them.
    const spoken = sentence.replace(CUE_PATTERN, ' ').replace(/\s+/g, ' ').trim();
    if (!spoken) { playQueue = playQueue.then(() => { if (!signal.aborted) emit('speak', { text: sentence }); }); return; }
    wordsSaid = true;
    const sayWith = voice;
    const synthesis = speech(sayWith, spoken, signal).catch((error) => {
      // A cloud voice that fails mid-reply hands this and later sentences to the home server's voice.
      if (signal.aborted || !homeOn(saved) || sayWith.atHome?.tts || !cloudTrouble(error)) throw error;
      rest('tts', error); voice = withHome(voice, { tts: true });
      emit('log', { text: `Speech · ${message(error)} · using the home server` });
      return speech(voice, spoken, signal);
    }).then((audio) => ({ audio }), (error) => ({ error }));
    playQueue = playQueue.then(async () => {
      const result = await synthesis;
      if (signal.aborted) return;
      if (result.error) {
        emit('log', { text: `Speech · ${message(result.error)}` });
        if (!voiceFailed) { voiceFailed = true; emit('voice_error', voiceTrouble(result.error)); }
        return;
      }
      if (!heard) { heard = true; metric('First speech queued'); }
      if (result.audio) emit('audio', { ...result.audio, text: sentence }); else emit('speak', { text: sentence });
    });
  };
  // Gemini's voice is metered per request. The first sentence still goes out alone so jaxels starts talking quickly;
  // the rest of each stretch of speech goes out as one request, not one per sentence.
  const batched = () => voice.tts.service === 'gemini';
  let spokeFirst = false;
  const pipeline = sentenceQueue((sentence) => {
    if (!voiced) return;
    // Asked for a list, the home model named the things with no cue in a quarter of its answers (Dec 7 2026): the first
    // sentence that names three or more is shown as the list.
    if (listWanted && !listed && !sentence.includes('[[list]]') && listItems(sentence.replace(CUE_PATTERN, ' ')).length >= 3) sentence = `[[list]] ${sentence}`;
    if (sentence.includes('[[list]]')) listed = true;
    // Asked how tall, far or many, the brain puts up the number itself: the model writing [[number]] cost it about 5
    // more tokens (0.2 s at 24 a second on the home server), and the hint asking for it 20 more to read.
    if (numberWanted && !numbered && !sentence.includes('[[number]]')) {
      // The first number standing as a word of its own (not the 2 in K2), outside any cue.
      const at = sentence.replace(/\[\[[^\]]*\]\]/g, (cue) => ' '.repeat(cue.length)).search(/(?<![\p{L}\p{N}.,'’-])\d/u);
      if (at >= 0) sentence = `${sentence.slice(0, at)}[[number]] ${sentence.slice(at)}`;
    }
    if (sentence.includes('[[number]]')) numbered = true;
    if (!batched() || !spokeFirst) { spokeFirst = true; say(sentence); } else batch.push(sentence);
  });
  const speakNow = () => {
    cues.finish(); pipeline.finish();
    if (batch.length) { say(batch.join(' ')); batch = []; }
  };
  // Cues such as [[curious]] are stripped from the words and sent to the face in stream order.
  const cues = cueFilter((value) => {
    if (firstToken) { firstToken = false; metric('First text'); }
    emit('delta', { text: value }); pipeline.append(value);
  }, (raw) => {
    let shown = parseScreenCue(raw);
    // Asked for a list, it sometimes put up a picture of each thing instead ("[[picture: jupiter]] Jupiter, [[picture:
    // saturn]] Saturn"): the first becomes the list, the others go.
    if (shown?.kind === 'picture' && listWanted) { if (listed) return; raw = 'list'; shown = parseScreenCue(raw); }
    if (shown?.kind === 'list') { if (listed) return; listed = true; }
    // One picture an answer (asked for good houseplants, the home model put up three, one after another).
    if (shown?.kind === 'picture') { if (pictured) return; pictured = true; void findPicture(config, shown.arg).catch(() => {}); }
    if (shown) screenCued = true;
    if (voiced) { pipeline.append(`[[${raw}]]`); return; }
    if (shown) return;
    const cue = parseCue(raw);
    if (!cue) return emit('log', { text: `Ignored eye cue · ${raw.slice(0, 48)}` });
    if (cue.expression) {
      // A feeling while talking is a tint, not a mask: cues default to 70% unless the model gives an intensity.
      const spec = tuneExpression(builtins[cue.expression], { intensity: cue.intensity ?? CUE_INTENSITY });
      return emit('expression', { name: cue.expression, spec, tuned: true, agent: true, cue: true });
    }
    emit('gesture', { ...normalizeGesture(cue), agent: true, cue: true });
  });
  // While the spoken words are still being written down, the answer's text waits behind this gate (see direct below).
  let held = null;
  // Background talk in the follow-up window is kept out on the Spot, by loudness (public/endpoint.mjs, nearGate). Asking
  // the home model whether words were meant for it was tried (Dec 6 2026): granite4:tiny-h ignored a real follow-up
  // ("How many people live there?") as well as the chatter, so that was taken out.
  const delta = (value) => { if (!value || signal.aborted) return; if (held) held.push(value); else cues.push(value); };
  // The model's own requests stop when the turn stops, or early when the recording turns out to hold no words.
  let thinking, unheard;
  // A request jaxels does itself (lib/quick.mjs): a timer, cancelling one, the time, the date. No model, no wait.
  let quick = null;
  const answerQuick = async () => {
    held = null; emit('state', { state: 'thinking' });
    if (quick.music === 'play') {
      try {
        const tracks = await findMusic(config, quick.query, signal);
        if (signal.aborted) return;
        if (!tracks.length) quick.reply = `I couldn't find ${quick.query}.`;
        else {
          toPages('music', { action: 'play', tracks, repeat: Boolean(quick.repeat) }); busy = true;
          quick.reply = `[[nod]] Playing ${tracks[0].title}${tracks[0].artist ? ` by ${tracks[0].artist}` : ''}${quick.repeat ? ' on repeat' : ''}.`;
        }
      } catch (error) {
        if (signal.aborted) return;
        emit('log', { text: `Music · ${message(error)}` });
        quick.reply = `Sorry, I can't play music right now. ${message(error)}`;
      }
    } else if (quick.music === 'ask') {
      // "play the song" with the name cut off: ask, and the page listens again for the answer.
      session.songAsked = Date.now();
      emit('listen-again', {});
    } else if (quick.music && quick.music !== 'none') { toPages('music', { action: quick.music }); if (MUSIC_ON.has(quick.music)) busy = true; }
    if (quick.device) {
      if (Number.isFinite(quick.device.volume)) volumeNow = quick.device.volume;
      emit('device', quick.device);
      // Shutting down: no follow-up listening after "Bye!".
      if (quick.device.power) busy = true;
    }
    if (quick.confirm) askPower(quick.confirm);
    if (quick.steps) {
      if (quick.steps.done) { session.steps = null; emit('screen', { kind: 'steps', done: true }); }
      else {
        Object.assign(session.steps, { index: quick.steps.index, at: Date.now() });
        emit('screen', { kind: 'steps', title: session.steps.title, steps: session.steps.steps, index: quick.steps.index });
      }
    }
    if (quick.tool) {
      const done = await tool(quick.tool, quick.input);
      if (done?.error) quick.reply = `Sorry, I couldn't set that timer. ${done.error}`;
    }
    for (const id of quick.cancel || []) await tool('cancel_alarm', { id });
    if (quick.reply) delta(quick.reply);
    metric('Quick command');
    // Every quick request goes into the conversation as a note (lib/conversation.mjs), so the model knows what was
    // asked and answered. Without any note it went on to list a cancelled timer.
    const note = quickNote(text, quick, quick.reply);
    if (note) session.history = trimmed([...session.history, note]);
  };

  // One try at the turn with the current config. If the cloud fails before anything was shown or said, it runs again
  // with the failing parts on the home server (see the catch below).
  const run = async () => {
    held = null; unheard = null; quick = null; thinking = new AbortController();
    if (signal.aborted) return;
    signal.addEventListener('abort', () => thinking.abort(), { once: true });
    const provider = getProvider(config);
    // With Gemini both answering and writing down the words, both start from the recording at once, so the answer
    // no longer waits about 3 s for the transcript. The transcript still shows first, and it is what history keeps.
    const direct = Boolean(input.audio) && provider.name === 'gemini' && ['browser', 'gemini'].includes(config.stt.service);
    let words = Promise.resolve(text), recording = null;
    if (input.audio) {
      emit('state', { state: 'listening' });
      words = transcribe(config, input.audio, signal).then((heard) => { metric('Transcription'); return string(heard, 4000); },
        (error) => { error.part = direct ? 'heard' : 'stt'; throw error; });
      if (direct) { recording = recordingWav(input.audio); held = []; words.catch(() => {}); }
      else text = await words;
    }
    // Shows what was heard and opens the gate. Without words the turn stops: nothing was asked.
    const hear = async () => {
      text = await words;
      if (!text || (input.followUp && NOTHING_SAID.test(text))) {
        // The follow-up window (the page listens a few seconds after a reply) ends quietly when nothing was said.
        if (input.followUp) { quiet = true; return false; }
        throw new Error('No words were recognized. Try speaking closer to the microphone.');
      }
      if (signal.aborted) return false;
      // A retry on the home server does not repeat what you said.
      if (text !== echoed) { echoed = text; emit('transcript', { text, side: 'user' }); }
      // A quick request stops the model (Gemini may already be answering the recording); what it wrote stays held.
      // Just after "Which song?", a short answer is the song.
      const askedSong = Date.now() - (session.songAsked || 0) < 30_000;
      session.songAsked = 0;
      // Just after "Shut down?", a yes turns it off and a no keeps it on; anything else is asked as usual.
      const pending = session.pendingPower && Date.now() - session.pendingPower.at < 30_000 ? session.pendingPower.action : null;
      session.pendingPower = null;
      const command = withoutWake(text, config.wakePhrase);
      // While a recipe's steps are shown, "next", "go back" and "repeat" move through them (lib/steps.mjs).
      const stepsNow = session.steps && Date.now() - session.steps.at < 3 * 3600_000 ? session.steps : null;
      const moved = stepsCommand(command, stepsNow);
      quick = (moved && { steps: moved, reply: moved.reply }) || deviceCommand(command, { volume: volumeNow, pending }) || quickCommand(command, store.alarms()) || musicCommand(command, nowPlaying, askedSong);
      if (quick) { thinking.abort(); return true; }
      emit('state', { state: 'thinking' });
      if (held) { const waiting = held; held = null; for (const value of waiting) cues.push(value); }
      return true;
    };
    const hearing = direct ? hear().catch((error) => { unheard = error; thinking.abort(); return false; }) : null;
    if (!direct && !(await hear())) { if (quiet) emit('done', { quiet: true }); return; }
    if (quick) await answerQuick();
    else if (provider.name === 'demo') delta(await demoAnswer(text, tool, delta));
    else {
      const signature = `${provider.name}:${provider.model}:${provider.api || ''}`;
      // Another model (Auto moving between Gemini and the home server) keeps what was said, without the tool calls.
      if (session.historyKey && session.historyKey !== signature) session.history = textOnly(session.history);
      session.historyKey = signature;
      // A model on a home server's CPU re-reads its prompt from the first thing that changed (about a minute for jaxels'
      // instructions and tools). The time changes every turn, so for Ollama it rides with the question, after the
      // instructions and tool list, which then stay the same and are not read again: answers in seconds. It comes as a
      // note of its own before the question (small models copy it into their answers when it is part of the question).
      // Written the way it is said ("Saturday, December 5, 2026 at 2:33 PM"): small models read it out as given.
      const clock = `Local date and time: ${spokenTime()}.`, local = provider.name === 'ollama';
      const question = direct
        ? { role: 'user', text: 'Answer what I say in this recording.', audio: { mime: 'audio/wav', data: recording } }
        : { role: 'user', text };
      // Small home models search the web for nearly everything (a search adds seconds), even when told not to. The note
      // says so for the one question it comes with, which a small model heeds, unlike a rule in its instructions.
      // Told to keep answers short, it also stopped searching for the news ("I don't have real-time information"),
      // so a clear ask for something current gets the opposite hint.
      const showFirst = local && voiced ? pictureAsked(text) : '';
      listWanted = local && voiced && screenAsk(text) === 'list'; numberWanted = local && voiced && screenAsk(text) === 'number';
      const searchHint = (!local ? '' : !mayNeedSearch(text) ? ' The next question needs no web search: answer it from your own knowledge.'
        : mustSearch(text) ? ' The next question needs current information: use web_search for it, then answer from the results.' : '')
        + (local && !wantsLong(text) ? ' Answer it in one or two short sentences.' : '')
        // A clear ask for a list, picture, number or steps: what to show (public/screen.mjs). Asked to show something,
        // the brain shows it itself, and the model only says what it is.
        + (local && voiced ? (showFirst ? ` A picture of ${showFirst} is on the screen now. Describe it in one sentence, in words; no tool is needed.` : screenHint(text)) : '');
      // What is going on right now (music, timers) rides with the clock, after the conversation, so it never makes
      // the home model read the conversation again.
      const now = situation();
      const timeNote = local ? { role: 'user', note: true, text: `(${clock}${now ? ` ${now}` : ''} Not a question: no reply needed.${searchHint})` } : null;
      const history = [...session.history, ...(timeNote ? [timeNote] : []), question];
      if (showFirst) delta(`[[picture: ${showFirst}]]`); // shown with the first words said
      const system = systemPrompt(config, local, voiced, clock, now);
      for (let step = 0; step < 5 && !signal.aborted; step++) {
        const result = await complete(provider, history, system, toolsFor(config, local), delta, thinking.signal)
          .catch((error) => { if (quick) return null; error.part ??= 'chat'; throw error; });
        // How long the home model took to read its prompt: under a second when it remembered the conversation
        // (measured Dec 6 2026: 2,755–3,064 tokens in 0.8–1.0 s), about 20 s when it had to read it all again.
        if (result?.usage) emit('log', { text: `Model · prompt of ${result.usage.read} tokens read in ${(result.usage.readMs / 1000).toFixed(1)} s` });
        // Nothing is said or done until the words are known.
        if (hearing && !(await hearing)) break;
        if (quick) break;
        const { usage, ...said } = result;
        history.push(said);
        if (result.calls.length === 0) {
          if (!result.text && firstToken) throw new Error('The selected model returned no usable text.');
          break;
        }
        // Models often call a tool without a word first. jaxels still hesitates out loud before slow work.
        // A search for something that does not change ("what is eBay") is turned down without running: the model
        // answers from its own knowledge a second later, instead of 10 to 45 s of searching and a paragraph read out.
        // On the home model a tool the question has no word for is turned down the same way (lib/tools.mjs toolFits).
        const stray = (call) => local && !toolFits(call.name, text);
        const needless = (call) => (call.name === 'web_search' && !mayNeedSearch(text)) || stray(call);
        if (firstToken) delta(stallLine(result.calls.filter((call) => !needless(call)).map((call) => call.name)));
        speakNow(); // What was said before a tool runs is heard before the wait, not after it.
        const results = await Promise.all(result.calls.slice(0, 12).map(async (call) => ({ role: 'tool', id: call.id,
          name: call.name, providerId: call.providerId, result: stray(call)
            ? { error: 'No tool is needed for this. Answer in words, in one or two short sentences.' }
            : needless(call)
            ? { error: 'No search needed for this. Answer from your own knowledge, in one or two short sentences.' }
            : await tool(call.name, parseArguments(call.args)) })));
        if (hasSearchAnswer) {
          history.splice(-1, 1, { role: 'assistant', text: 'A sourced Google Search answer was displayed.' });
          break;
        }
        history.push(...results);
        // A timer or alarm set needs no second request to the model to say so: jaxels says it, a second sooner.
        const done = confirmation(result.calls, results);
        if (done) { delta(done); history.push({ role: 'assistant', text: done, calls: [] }); break; }
        if (step === 4) delta('I reached the tool limit for this turn.');
      }
      if (hearing && !(await hearing)) { if (unheard) throw unheard; if (quiet) emit('done', { quiet: true }); return; }
      if (quick) await answerQuick();
      // History keeps the words, not the recording.
      else if (direct) history[history.indexOf(question)] = { role: 'user', text };
      if (!quick && !signal.aborted) session.history = trimmed(history);
    }
    speakNow();
    // Something shown with no words at all (the home model once answered "show me a red panda" with the picture cue
    // alone): jaxels still says something, so the picture does not appear in silence.
    if (voiced && screenCued && !wordsSaid && !signal.aborted) { delta('Here you go.'); speakNow(); }
    await playQueue;
    metric('Turn complete');
    // After a reply the Spot listens a few seconds more for a follow-up, without the wake word; not after music or
    // microphone mode starts, nor when nothing was said.
    emit('done', { followUp: visible && !busy && clampFollowUp(saved.followUp) > 0 });
  };

  try {
    // Up to two switches: a turn can lose its hearing and then its thinking to the same outage.
    for (let attempt = 0; ; attempt++) try { await run(); break; } catch (error) {
      const trouble = unheard || error;
      if (attempt >= 2 || signal.aborted || visible || !homeOn(saved) || !cloudTrouble(trouble)) throw trouble;
      // Nothing was shown or said yet: run the turn again on the home server for the part that failed. An answer
      // from Gemini's recording also needs Gemini's hearing, so both move together.
      const part = trouble.part || (input.audio && !text ? 'stt' : 'chat');
      const moved = part === 'heard' ? { stt: true, chat: true } : { [part]: true };
      if (Object.keys(moved).every((key) => config.atHome?.[key])) throw trouble;
      for (const key of Object.keys(moved)) rest(key, trouble);
      emit('log', { text: `${message(trouble)} · using the home server` });
      config = withHome(config, moved); voice = voice.atHome?.tts ? withHome(config, { tts: true }) : config; text = string(input.text, 4000);
    }
  } catch (error) { emit('error', { message: message(error), ...(error.notice || {}) }); }
  finally { if (session.turn === aborter) session.turn = null; }
}

// Questions that may need the web: news and other things that change, or asking to look something up.
const SEARCH_WORDS = /\b(news|latest|new|newest|upcoming|still|anymore|near me|nearby|last (night|week|month|year)|next (week|month|year|game)|recent(ly)?|today|tonight|yesterday|tomorrow|this (week|month|year)|right now|currently|current|price|prices|cost|stocks?|score|scores|won|winning|game|match|playing|release[sd]?|released|update|election|weather|forecast|open|hours|schedule|search|look ?up|look (it|that|this|them) up|find out|check online|google|browse|web|online|who is|who's|20\d\d)\b/i;
export function mayNeedSearch(text) { return SEARCH_WORDS.test(String(text || '')); }
// A clear ask for something current or to look something up (not just "today" or "game", which may not need the web).
const MUST_SEARCH = /\b(news|headlines?|latest|look ?up|look (it|that|this|them) up|search|google|browse|online|prices?|stocks?|scores?|who won|results?)\b/i;
export function mustSearch(text) { return MUST_SEARCH.test(String(text || '')); }

// Asking for something long: a story, a list, steps, more detail. Otherwise a spoken answer is kept to a sentence or two.
const LONG_WORDS = /\b(story|stories|list|steps|step by step|recipe|instructions|in detail|detailed|details|explain more|tell me more|more about|elaborate|essay|poem|paragraph|everything about|long)\b/i;
export function wantsLong(text) { return LONG_WORDS.test(String(text || '')); }

// The first sentences of a long text, for reading aloud (a Google Search answer is shown in full).
export function firstSentences(text, count = 2) {
  const sentences = String(text || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) || [];
  return sentences.slice(0, count).join(' ').trim();
}

function sessionFrom(url) {
  const session = sessions.get(url.searchParams.get('client'));
  if (!session) throw new Error('The simulator connection closed. Reload the page.');
  return session;
}

const PAIR_PAGE = (error) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pair with jaxels</title><style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#101519;color:#eaf2f3;font:17px/1.5 system-ui,sans-serif}
main{width:min(88vw,360px)}h1{font-size:1.4rem;margin:0 0 6px}p{color:#a6bac2;margin:0 0 18px}label{display:block;margin-bottom:6px}
input{box-sizing:border-box;width:100%;font:600 1.6rem/1 ui-monospace,monospace;letter-spacing:.3em;text-align:center;padding:12px;border-radius:10px;border:1px solid #35444d;background:#171e24;color:#eaf2f3}
button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:10px;background:#9eeefa;color:#10232c;font-weight:700;font-size:1rem}
.error{color:#ffb7a9;margin-top:12px}</style></head><body><main><h1>Pair with jaxels</h1>
<p>On the Spot, swipe down for quick settings and open the browser panel. Enter the 6-digit code shown under the QR code.</p>
<form method="get" action="/pair"><label for="code">Pairing code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus>
<button type="submit">Pair this browser</button></form>${error ? `<p class="error" role="alert">${error}</p>` : ''}</main></body></html>`;

function pairPage(request, response, url) {
  const code = (url.searchParams.get('code') || '').replace(/\D/g, '');
  let error = '';
  if (paired(request)) { response.writeHead(303, { ...headers, Location: '/' }); return response.end(); }
  if (code) {
    const live = pairing && Date.now() < pairing.expires;
    if (live && code.length === 6 && timingSafeEqual(Buffer.from(code), Buffer.from(pairing.code))) {
      response.writeHead(303, { ...headers, Location: '/', 'Set-Cookie': `jaxels_spot=${spotToken}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` });
      return response.end();
    }
    // Five wrong tries end the code, so it cannot be guessed; the Spot shows a fresh one next time.
    if (live && ++pairing.attempts >= 5) pairing = null;
    error = pairing && Date.now() < pairing.expires ? 'That code did not match. Check the code on the Spot.' : 'That code has expired. Open the browser panel on the Spot again for a new one.';
  }
  response.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
  response.end(PAIR_PAGE(error));
}

async function api(request, response, url) {
  const action = `${request.method} ${url.pathname}`;
  // The Spot's browser panel: only the Spot itself (this machine) may create or end a pairing code.
  if (action === 'POST /api/pairing/start' || action === 'POST /api/pairing/stop') {
    if (!lan || !loopback(request.socket.remoteAddress)) return json(response, 403, { error: 'Pairing is only available on the Spot.' });
    if (action.endsWith('stop')) { pairing = null; return json(response, 200, {}); }
    pairing = { code: String(randomInt(0, 1_000_000)).padStart(6, '0'), expires: Date.now() + 10 * 60_000, attempts: 0 };
    const address = lanAddress();
    return json(response, 200, { code: pairing.code, address, port, url: address ? `http://${address}:${port}/pair?code=${pairing.code}` : '' });
  }
  if (action === 'GET /api/events') {
    const id = url.searchParams.get('client');
    if (!/^[0-9a-f-]{36}$/i.test(id || '') || sessions.size >= 12 && !sessions.has(id)) return json(response, 400, { error: 'Too many or invalid sessions.' });
    const previous = sessions.get(id);
    if (previous) previous.response.end();
    response.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const before = previous || resting.get(id);
    const session = { response, history: before?.history || [], historyKey: before?.historyKey };
    resting.delete(id);
    sessions.set(id, session); send(session, 'connected');
    response.on('close', () => {
      clean(session);
      if (sessions.get(id) !== session) return;
      sessions.delete(id);
      resting.set(id, { history: session.history, historyKey: session.historyKey });
      if (resting.size > 12) resting.delete(resting.keys().next().value);
    });
    return;
  }
  if (action === 'GET /api/state') return json(response, 200, { settings: store.publicConfig(), expressions: store.expressions(), alarms: store.alarms(), memory: store.memory(), hasAlarmSound: store.hasSound(), internet: internet.status() });
  if (action === 'GET /api/alarm-sound') {
    const sound = store.sound();
    if (!sound) return json(response, 404, { error: 'No custom alarm sound.' });
    response.writeHead(200, { ...headers, 'Content-Type': sound.mime, 'Content-Length': sound.data.length });
    return response.end(Buffer.from(sound.data));
  }
  if (action === 'GET /api/home-server/check') return json(response, 200, { parts: await checkHome(store.config) });
  if (action === 'GET /api/models') return json(response, 200, { models: await listModels(getProvider(store.config, url.searchParams.get('provider') || store.config.provider)) });
  if (action === 'POST /api/settings') {
    const previousCreative = store.config.allow_ai_custom_animations;
    const before = JSON.stringify(store.config.internet);
    const input = await body(request);
    const settings = store.save(input);
    if (JSON.stringify(store.config.internet) !== before) void internet.changed();
    toPages('settings', { player: settings.player, wakeNeedsHey: settings.wakeNeedsHey });
    // The music player's look changes nothing a conversation depends on: saving only that leaves the turns alone.
    if (Object.keys(input || {}).some((key) => key !== 'player')) for (const current of sessions.values()) {
      clean(current); current.realtime = null; current.wake = null;
      if (previousCreative !== settings.allow_ai_custom_animations) current.history = [];
    }
    return json(response, 200, { settings });
  }
  if (action === 'POST /api/audio') {
    const session = sessionFrom(url);
    const data = await bytes(request, 48_000);
    if (data.length % 2) throw new Error('Audio must be mono PCM16.');
    if (url.searchParams.get('target') === 'wake') session.wake?.send(data);
    else session.realtime?.push(data);
    return json(response, 200, {});
  }
  // A song's audio or cover, from the home server's music service (lib/music.mjs).
  const relay = /^\/api\/music\/(audio|art)\/([\w-]{11})$/.exec(url.pathname);
  if (request.method === 'GET' && relay) return relayMusic(store.config, relay[1], relay[2], request, response, headers);
  // Pictures for the screen (lib/pictures.mjs): found by name, then passed through.
  if (action === 'GET /api/picture') return json(response, 200, await findPicture(store.config, string(url.searchParams.get('q'), 80)));
  const picture = /^[/]api[/]picture[/](\d{1,9})$/.exec(url.pathname);
  if (request.method === 'GET' && picture) return sendPicture(picture[1], response, headers);
  if (action === 'GET /api/music/lyrics') return json(response, 200, await lyricsFor(store.config, url.searchParams.get('id')));
  if (request.method !== 'POST') return json(response, 404, { error: 'Unknown API endpoint.' });
  const input = await body(request);
  if (action === 'POST /api/expression') return json(response, 200, input.remove ? { removed: store.removeExpression(input.name) } : store.saveExpression(input.name, input.spec));
  if (action === 'POST /api/memory') return json(response, 200, input.remove ? { removed: store.forget(input.name) } : store.remember(input.name, input.value));
  if (action === 'POST /api/alarm-sound') {
    if (input.remove) store.removeSound();
    else store.saveSound(string(input.mime, 32), Buffer.from(string(input.data, 2_670_000), 'base64'));
    return json(response, 200, { saved: store.hasSound() });
  }
  if (action === 'POST /api/music/state') {
    const track = input.track && typeof input.track === 'object' ? { id: string(input.track.id, 16), title: string(input.track.title, 120), artist: string(input.track.artist, 80) } : null;
    nowPlaying = track ? { track, playing: input.playing === true } : null;
    return json(response, 200, {});
  }
  if (action === 'POST /api/music/more') return json(response, 200, { tracks: await moreMusic(store.config, string(input.id, 16)) });
  if (action === 'POST /api/music/prepare') { await prepareMusic(store.config, string(input.id, 16)); return json(response, 200, {}); }
  if (action === 'POST /api/alarm') {
    const due = input.seconds ? Date.now() + Number(input.seconds) * 1000 : Number(input.due);
    return json(response, 200, input.remove ? { removed: store.removeAlarm(input.id) } : store.schedule(input.kind, input.label, due));
  }
  // The launcher heard the wake word (WakeWord.java) and sent the 2 s around it: the home server's Whisper checks the
  // word is really in it, and the page stops listening if not (random wakes from a phone's videos, Dec 2026). Only
  // with a home server (on the network, not metered); without one, or when the check fails or is slow, the wake counts.
  if (action === 'POST /api/wake-check') {
    const config = store.config;
    if (!homeOn(config)) return json(response, 200, { checked: false });
    try {
      const said = await transcribe(withHome(config, { stt: true }), string(input.clip, 200_000), AbortSignal.timeout(3000));
      return json(response, 200, { checked: true, heard: wakeHeard(said) });
    } catch (error) { return json(response, 200, { checked: false, problem: message(error) }); }
  }
  const session = sessionFrom(url);
  const emit = (type, data) => send(session, type, data);
  if (action === 'POST /api/turn') { turnsRunning++; void turn(session, input).finally(() => { turnsRunning--; }); return json(response, 202, {}); }
  if (action === 'POST /api/interrupt') {
    session.turn?.abort(); session.realtime?.interrupt(Number(input.playedMs) || 0); session.camera?.abort();
    return json(response, 200, {});
  }
  if (action === 'POST /api/realtime/start') {
    if (session.realtime && !session.realtime.closed) return json(response, 200, {});
    const execute = createExecutor(store, emit, (q, sig) => cameraRequest(session, q, sig));
    const config = store.config;
    const opening = session.realtimeOpening ??= openRealtime(config, toolsFor(config), execute, emit, input.handsFree === true);
    try {
      const realtime = await opening;
      if (config !== store.config) { realtime.close(); return json(response, 409, { error: 'Settings changed. Start realtime listening again.' }); }
      session.realtime = realtime;
    } finally { if (session.realtimeOpening === opening) session.realtimeOpening = null; }
    if (session.response.destroyed) session.realtime.close();
    return json(response, 200, {});
  }
  if (action === 'POST /api/realtime/commit') { session.realtime?.commit(); return json(response, 200, {}); }
  if (action === 'POST /api/realtime/stop') { session.realtime?.close(); session.realtime = null; return json(response, 200, {}); }
  if (action === 'POST /api/wake/start') {
    session.wake?.close();
    session.wake = openVosk(store.config, { message(event) { if (event.ready) emit('wake_status', { enabled: true }); if (event.wake) emit('wake', {}); },
      error(error) { emit('error', { message: error.message }); emit('wake_status', { enabled: false }); } }, true);
    return json(response, 200, {});
  }
  if (action === 'POST /api/wake/stop') { session.wake?.close(); session.wake = null; return json(response, 200, {}); }
  if (action === 'POST /api/camera') {
    if (!session.camera || session.camera.id !== input.id) throw new Error('No matching camera request is open.');
    if (input.decline) session.camera.abort();
    else if (input.mime !== 'image/jpeg' || !/^[a-z0-9+/=]{20,820000}$/i.test(input.data || '')) throw new Error('Invalid camera frame.');
    else session.camera.resolve({ mime: input.mime, data: input.data });
    return json(response, 200, {});
  }
  if (action === 'POST /api/mic-mode') {
    if (!session.mic || session.mic.id !== input.id) throw new Error('No matching microphone request is open.');
    session.mic.answer(input.error ? { error: string(input.error, 200) } : { on: input.on === true, ...(input.on ? { note: 'It starts once you finish speaking. On the PC, pick "Spot Mic" as the microphone. Tapping the screen ends it.' } : {}) });
    return json(response, 200, {});
  }
  if (action === 'POST /api/tool') {
    const execute = createExecutor(store, emit, (q, sig) => cameraRequest(session, q, sig));
    return json(response, 200, await execute(string(input.name, 80), parseArguments(input.args)));
  }
  return json(response, 404, { error: 'Unknown API endpoint.' });
}

const server = createServer(async (request, response) => {
  try {
    const remote = !loopback(request.socket.remoteAddress), path = (request.url || '').split('?')[0];
    if (remote && lan && path === '/pair' && request.method === 'GET') return pairPage(request, response, new URL(request.url, 'http://jaxels.invalid'));
    if (!paired(request)) {
      // A browser that has not paired yet is sent to the code page; anything else is refused.
      if (remote && lan && request.method === 'GET' && !path.startsWith('/api/')) { response.writeHead(303, { ...headers, Location: '/pair' }); return response.end(); }
      return json(response, 403, { error: 'Pair this browser with the Spot first.' });
    }
    const host = request.headers.host;
    const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    // A paired browser on the Wi-Fi uses the Spot's address. A rebinding page under another name never has the cookie.
    if (remote && /^(?:\d{1,3}\.){3}\d{1,3}:\d+$|^[a-z0-9-]+\.local:\d+$/i.test(host || '') && host.endsWith(`:${port}`)) hosts.push(host);
    const origin = request.headers.origin;
    if (!hosts.includes(host) || origin && !hosts.some((allowed) => origin === `http://${allowed}`) || request.headers['sec-fetch-site'] === 'cross-site') {
      return json(response, 403, { error: 'Open the simulator through its local address.' });
    }
    const url = new URL(request.url, `http://${host}`);
    if (url.pathname.startsWith('/api/')) return await api(request, response, url);
    if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: 'Method not allowed.' });
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = resolve(basePath, `.${pathname}`);
    if (!file.startsWith(basePath + sep) || !types[extname(file)]) return json(response, 404, { error: 'File not found.' });
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return json(response, 404, { error: 'File not found.' });
    const pageHeaders = pathname === '/shell.html' ? { ...headers, 'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': headers['Content-Security-Policy'].replace("frame-ancestors 'none'", "frame-ancestors 'self'") } : headers;
    response.writeHead(200, { ...pageHeaders, 'Content-Type': types[extname(file)], 'Content-Length': info.size });
    if (request.method === 'HEAD') response.end(); else createReadStream(file).pipe(response);
  } catch (error) {
    if (!response.headersSent) json(response, 400, { error: message(error) });
    else response.end();
  }
});

const timers = setInterval(() => {
  if (!sessions.size) return;
  for (const alarm of store.takeDue(Date.now())) for (const s of sessions.values()) send(s, 'alarm', { alarm });
}, 500);
const keepAlive = setInterval(() => { for (const s of sessions.values()) send(s, 'heartbeat'); }, 17000);
const warmer = setInterval(() => { void warmHome().catch(() => {}); }, 60_000);
server.listen(port, bindHost, () => {
  void internet.start();
  setTimeout(() => { void warmHome().catch(() => {}); }, 3000);
  console.log(`jaxels running at http://localhost:${port}\nData directory: ${directory}\nPress Ctrl+C to stop.`);
  if (!lan) return;
  const addresses = Object.values(networkInterfaces()).flat().filter((item) => item?.family === 'IPv4' && !item.internal).map((item) => item.address);
  console.log(`Network access is on: http://${addresses[0] || 'this-address'}:${port}/ (pairing required).`);
  console.log('Browsers on this network can open jaxels after pairing with the code from the browser panel.');
});
server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Stop the old simulator or set JAXELS_PORT.` : error.message); process.exit(1); });
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => {
  clearInterval(timers); clearInterval(keepAlive); clearInterval(warmer);
  for (const session of sessions.values()) { clean(session); session.response.end(); }
  server.close(() => { store.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 1500).unref();
});
