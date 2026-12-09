// Setup: the one choice a person makes, and everything jaxels derives from it.
//
//  - Cloud: one service, one key. Gemini (free key) thinks, hears, speaks and searches; OpenAI thinks, hears (Whisper)
//    and speaks. The home server is not used.
//  - Local: the home server. Its Ollama thinks, its Whisper hears, its Piper (or Kokoro) speaks, its SearXNG searches.
//    Nothing goes to a cloud (lib/home-server.mjs, lib/tools.mjs).
//
// setupPatch() turns that choice into the detailed settings the engine reads (provider, stt, tts, homeServer), all at
// once, so the parts never disagree. The detailed settings stay reachable under Advanced for anyone who wants them.
// Also here: finding the home server on this network, the models each choice offers (with a recommendation), and one
// check of every part (internet, thinking, hearing, voice, search, music) for the settings page.
import net from 'node:net';
import os from 'node:os';
import { complete, getProvider, listModels } from './providers.mjs';
import { speech, transcribe } from './media.mjs';
import { HOME_PORTS, checkHome, homeBase, homeParts, withHome } from './home-server.mjs';

export const CLOUD = {
  gemini: { label: 'Google Gemini', key: 'https://aistudio.google.com/apikey', does: 'One free key: thinking, hearing, voice and web search.',
    model: 'gemini-2.5-flash', voices: ['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus', 'Zephyr'], voice: 'Kore' },
  openai: { label: 'OpenAI', key: 'https://platform.openai.com/api-keys', does: 'One key: thinking, hearing (Whisper) and voice.',
    model: 'gpt-4.1-mini', voices: ['marin', 'cedar', 'alloy', 'ash', 'coral', 'echo', 'sage', 'shimmer', 'verse'], voice: 'marin' },
};
// Home models measured with jaxels (Dec 8 2026, the i5-9500 home server): tool use, cues and speed.
const TESTED = {
  'granite4:tiny-h': 'Recommended: tested with jaxels, quickest to answer',
  'qwen3:1.7b': 'Works: follows well, a little slower, never shows steps',
};
const HOME_VOICES = ['speaches-ai/piper-en_US-ryan-medium', 'speaches-ai/piper-en_US-amy-medium', 'speaches-ai/piper-en_US-lessac-medium', 'am_michael', 'af_heart'];

/** What the settings page shows: the choice as it stands, and whether jaxels still needs setting up. */
export function setupState(config) {
  const local = config.homeServer.use === 'local';
  const service = Object.hasOwn(CLOUD, config.provider) ? config.provider : '';
  const hasKey = Boolean(service && config.providers[service]?.key);
  const ready = local ? Boolean(homeBase(config)) : Boolean(service && hasKey && config.providers[service].model);
  return {
    assistant: local ? 'local' : 'cloud', service, hasKey, ready, needed: !ready,
    model: service ? config.providers[service].model : '', voice: config.tts.voice || (service ? CLOUD[service].voice : ''),
    server: config.homeServer.url, localModel: config.homeServer.chatModel, localVoice: config.homeServer.voice,
    // A setup made by hand under Advanced (another provider, or other speech services) is kept as it is.
    custom: !local && !service && config.provider !== 'demo',
  };
}

/** The detailed settings for a choice: { assistant: 'cloud', service, key?, model?, voice? } or
 * { assistant: 'local', server?, model?, voice? }. A blank key keeps the saved one. */
export function setupPatch(config, input) {
  if (input.assistant === 'local') {
    const server = typeof input.server === 'string' ? input.server.trim() : config.homeServer.url;
    if (!server) throw new Error('Enter the home server’s address, or tap Find it.');
    return {
      homeServer: { use: 'local', url: server, ...(input.model ? { chatModel: input.model } : {}), ...(input.voice ? { voice: input.voice } : {}) },
      // Hearing and voice are named as cloud parts so that Local sends both to the home server (homeParts).
      // The cloud voice stays saved for a switch back to Cloud.
      stt: { service: 'gemini', model: '', url: '', key: '' }, tts: { service: 'gemini', model: '', url: '', key: '' },
      mode: 'modular', search: { service: 'auto' },
    };
  }
  const service = input.service || config.provider;
  if (!Object.hasOwn(CLOUD, service)) throw new Error('Choose Google Gemini or OpenAI.');
  const plan = CLOUD[service], before = config.providers[service];
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (!key && !before.key) throw new Error(`Paste your ${plan.label} API key.`);
  const voice = plan.voices.includes(input.voice) ? input.voice : plan.voices.includes(config.tts.voice) ? config.tts.voice : plan.voice;
  return {
    provider: service, mode: 'modular', homeServer: { use: 'cloud' },
    providers: { [service]: { ...(key ? { key } : {}), model: input.model || before.model || plan.model } },
    stt: { service, model: '', url: '', key: '' },
    tts: { service, model: '', url: '', key: '', voice },
    search: { service: 'auto' },
  };
}

// ---- models ---------------------------------------------------------------------------------------------------------

const version = (name) => (name.match(/(\d+(?:\.\d+)?)/)?.[1] || '0').split('.').map(Number);
const newer = (a, b) => { const x = version(a), y = version(b); return (y[0] - x[0]) || ((y[1] || 0) - (x[1] || 0)); };

/** A cloud service's models for the picker: [{ id, label, recommended }], newest of each kind first. */
export function cloudChoices(service, names) {
  const pick = (pattern) => names.filter((name) => pattern.test(name)).sort(newer)[0];
  const kinds = service === 'gemini'
    ? [[/^gemini-\d+(?:\.\d+)?-flash$/, 'Recommended: quick and capable', true], [/^gemini-\d+(?:\.\d+)?-flash-lite$/, 'Fastest, lightest'], [/^gemini-\d+(?:\.\d+)?-pro$/, 'Smartest, slower']]
    : [[/^gpt-\d+(?:\.\d+)?-mini$/, 'Recommended: quick and capable', true], [/^gpt-\d+(?:\.\d+)?-nano$/, 'Fastest, lightest'], [/^gpt-\d+(?:\.\d+)?$/, 'Smartest, slower']];
  const choices = [];
  for (const [pattern, label, recommended] of kinds) { const id = pick(pattern); if (id) choices.push({ id, label, recommended: Boolean(recommended) }); }
  return choices;
}

/** The models on the home server's Ollama: [{ id, label, recommended, size, tools }]. */
export async function homeChoices(base, signal) {
  const tags = await (await fetch(`${base}:${HOME_PORTS.chat}/api/tags`, { signal })).json();
  const models = await Promise.all((tags.models || []).map(async (model) => {
    const id = model.name || model.model;
    let tools = null;
    try {
      const shown = await (await fetch(`${base}:${HOME_PORTS.chat}/api/show`, { method: 'POST', body: JSON.stringify({ model: id }), signal })).json();
      tools = Array.isArray(shown.capabilities) ? shown.capabilities.includes('tools') : null;
    } catch {}
    const size = model.details?.parameter_size || '';
    const label = TESTED[id] || (tools === false ? 'Cannot use tools: no music, timers or search' : 'Not tested with jaxels yet');
    return { id, label, size, tools, recommended: id === 'granite4:tiny-h' };
  }));
  return models.filter((model) => !/embed/i.test(model.id)).sort((a, b) => Number(b.recommended) - Number(a.recommended) || Number(Boolean(TESTED[b.id])) - Number(Boolean(TESTED[a.id])) || a.id.localeCompare(b.id));
}

/** The models the chosen assistant offers, for the picker. */
export async function modelChoices(config, input, signal) {
  if (input.assistant === 'local') {
    const base = homeBase({ homeServer: { url: input.server || config.homeServer.url } });
    if (!base) throw new Error('Enter the home server’s address, or tap Find it.');
    return { models: await homeChoices(base, signal), voices: HOME_VOICES };
  }
  const service = input.service || config.provider;
  if (!Object.hasOwn(CLOUD, service)) throw new Error('Choose Google Gemini or OpenAI.');
  const key = (typeof input.key === 'string' && input.key.trim()) || config.providers[service].key;
  if (!key) throw new Error(`Paste your ${CLOUD[service].label} API key first.`);
  const names = await listModels({ ...config.providers[service], name: service, key }, signal);
  const models = cloudChoices(service, names);
  if (!models.length) throw new Error(`That key works, but ${CLOUD[service].label} offered no usual chat model.`);
  return { models, voices: CLOUD[service].voices };
}

// ---- finding the home server ------------------------------------------------------------------------------------------

function open(host, port, ms) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(ms, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** This device's IPv4 networks (no virtual adapters), as their first three parts: ['192.168.68']. */
function networks() {
  const found = new Set();
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    if (/vethernet|virtual|vmware|vbox|docker|wsl|hyper-v|tailscale|zerotier|bluetooth|rmnet|dummy/i.test(name)) continue;
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && entry.netmask === '255.255.255.0' && !entry.address.startsWith('169.254.')) found.add(entry.address.split('.').slice(0, 3).join('.'));
    }
  }
  return [...found];
}

/** Looks on this device's network for a home server (Ollama's port), then asks which jaxels parts it runs. */
export async function discover({ prefixes = networks(), ms = 450, wide = 48 } = {}) {
  const hosts = prefixes.flatMap((prefix) => Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`));
  const hits = [];
  for (let i = 0; i < hosts.length; i += wide) {
    const batch = hosts.slice(i, i + wide);
    const open11434 = await Promise.all(batch.map((host) => open(host, HOME_PORTS.chat, ms)));
    batch.forEach((host, index) => { if (open11434[index]) hits.push(host); });
  }
  const servers = await Promise.all(hits.map(async (host) => {
    const parts = await Promise.all(Object.entries(HOME_PORTS).map(async ([part, port]) => [part, await open(host, port, 800)]));
    let models = 0;
    try { models = ((await (await fetch(`http://${host}:${HOME_PORTS.chat}/api/tags`, { signal: AbortSignal.timeout(2000) })).json()).models || []).length; } catch {}
    return { address: host, parts: Object.fromEntries(parts), models };
  }));
  // The fullest server first: one that also hears and speaks is a jaxels home server, not just someone's Ollama.
  return servers.sort((a, b) => Object.values(b.parts).filter(Boolean).length - Object.values(a.parts).filter(Boolean).length);
}

// ---- checking every part ----------------------------------------------------------------------------------------------

const SILENCE = Buffer.alloc(16000).toString('base64'); // half a second of 16 kHz PCM16, as a page sends it

/** Tries each part the way a spoken turn uses it; nothing is played. { part: { ok, ms, note } }. */
export async function checkAll(config, { online = null } = {}) {
  const state = setupState(config);
  if (!state.ready) return { setup: { ok: false, note: state.assistant === 'local' ? 'Enter the home server’s address first.' : 'Choose a service and paste its key first.' } };
  const atHome = await homeParts(config);
  const used = atHome ? withHome(config, atHome) : config;
  const timed = async (run) => {
    const start = Date.now();
    try { const note = await run(); return { ok: true, ms: Date.now() - start, ...(note ? { note } : {}) }; }
    catch (error) { return { ok: false, ms: Date.now() - start, note: String(error.message || error).slice(0, 200) }; }
  };
  const signal = () => AbortSignal.timeout(25_000);
  const parts = {};
  parts.internet = state.assistant === 'local' && online !== true
    ? { ok: true, note: online === false ? 'No internet: fine on Local, but music and search need it' : 'Not needed on Local' }
    : { ok: online !== false, note: online === false ? 'The Spot cannot reach the internet' : undefined };
  const [brain, ears, voice] = await Promise.all([
    timed(async () => { await complete(getProvider(used), [{ role: 'user', text: 'Reply with the single word OK.' }], 'Reply with one word.', [], () => {}, signal()); }),
    timed(async () => { await transcribe(used, SILENCE, signal()); }),
    timed(async () => { const sound = await speech(used, 'Hi.', signal()); if (!sound) return 'the device’s own voice'; }),
  ]);
  Object.assign(parts, { brain, ears, voice });
  if (homeBase(config) && state.assistant === 'local') {
    const home = await checkHome(config).catch(() => ({}));
    parts.search = home.search?.ok ? { ok: true } : { ok: false, note: 'The home server’s search is not set up or has no internet' };
    parts.music = home.music?.ok ? { ok: true } : { ok: false, note: 'The home server’s music service is not set up' };
  } else {
    parts.search = { ok: true, note: state.service === 'gemini' ? 'Google Search, through your Gemini key' : 'DuckDuckGo' };
    parts.music = homeBase(config) ? { ok: true, note: 'From the home server' } : { ok: false, note: 'Music needs the home server for now' };
  }
  return parts;
}
