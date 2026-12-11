// Home Assistant (settings: home { url, key }): set up with its address and a long-lived token, then spoken to in plain
// words. What you say about the home goes to Home Assistant's own Assist (POST /api/conversation/process), which knows
// every device, area and alias you set up there, so nothing has to be listed in jaxels. Phrases that are clearly about
// the home ("turn off the kitchen lights", "lock the front door", "is the garage open?") go straight there without the
// AI model (server.mjs, hear); anything else the model can still pass on with the home_control tool.
// Cameras: "show the front door camera" puts the camera's picture on the round screen, refreshed about once a second
// (public/screen.mjs, kind 'camera'), through this server (/api/home/camera/<entity>).
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { bearer, endpoint } from './providers.mjs';

const TIMEOUT_MS = 6000;

/** A Home Assistant address as typed ("homeassistant.local", "192.168.1.5:8123") made whole: http and port 8123. */
export function homeUrl(typed) {
  let text = String(typed || '').trim().replace(/\/+$/, '');
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (!url.port && url.protocol === 'http:' && !/\.(?:ui\.nabu\.casa|duckdns\.org)$/i.test(url.hostname)) url.port = '8123';
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch { return ''; }
}

export const homeReady = (home) => Boolean(home?.url && home?.key);

/** A Home Assistant REST call (its address and token from settings home), for the other modules too. */
export async function homeCall(home, path, options = {}) { return call(home, path, options); }
async function call(home, path, { method = 'GET', body, signal, raw = false } = {}) {
  const response = await fetch(endpoint(home.url, path), {
    method, redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
    headers: { ...bearer(home.key), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? 'Home Assistant did not answer in time.' : 'Home Assistant could not be reached. Is the address right?');
  });
  if (response.status === 401 || response.status === 403) throw new Error('Home Assistant did not accept the token.');
  if (!response.ok) throw new Error(`Home Assistant answered HTTP ${response.status}.`);
  return raw ? response : response.json();
}

/**
 * One WebSocket conversation with Home Assistant, for what its REST API does not offer (browsing its media):
 * { ask(type, fields) → Promise<result>, close() }. Every answer waits at most 10 seconds; the token is sent only once
 * Home Assistant asks for it.
 */
export function homeSession(home, signal) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(endpoint(home.url, 'api/websocket').replace(/^http/, 'ws'));
    const waiting = new Map();
    let next = 1, open = false;
    const close = () => { try { ws.close(); } catch {} for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(new Error('Home Assistant closed the connection.')); } waiting.clear(); };
    const abort = () => { close(); if (!open) reject(new Error('Home Assistant call cancelled.')); };
    signal?.addEventListener('abort', abort, { once: true });
    const start = setTimeout(() => { close(); reject(new Error('Home Assistant did not answer in time.')); }, TIMEOUT_MS + 4000);
    ws.onerror = () => { clearTimeout(start); close(); if (!open) reject(new Error('Home Assistant could not be reached. Is the address right?')); };
    ws.onclose = () => close();
    ws.onmessage = ({ data }) => {
      let message; try { message = JSON.parse(data); } catch { return; }
      if (message.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: home.key }));
      else if (message.type === 'auth_invalid') { clearTimeout(start); close(); reject(new Error('Home Assistant did not accept the token.')); }
      else if (message.type === 'auth_ok') {
        clearTimeout(start); open = true;
        resolve({
          ask(type, fields = {}) {
            return new Promise((done, fail) => {
              const id = next++;
              const timer = setTimeout(() => { waiting.delete(id); fail(new Error('Home Assistant did not answer in time.')); }, 10_000);
              waiting.set(id, { resolve: done, reject: fail, timer });
              ws.send(JSON.stringify({ id, type, ...fields }));
            });
          },
          close() { signal?.removeEventListener('abort', abort); close(); },
        });
      } else if (message.type === 'result' && waiting.has(message.id)) {
        const w = waiting.get(message.id); waiting.delete(message.id); clearTimeout(w.timer);
        if (message.success) w.resolve(message.result); else w.reject(new Error(message.error?.message || 'Home Assistant refused that.'));
      }
    };
  });
}

// The house's cameras and other entities, read again after five minutes.
let known = { key: '', at: 0, states: null };
async function states(home, signal) {
  const key = `${home.url}|${home.key.slice(-8)}`;
  if (known.key === key && known.states && Date.now() - known.at < 5 * 60_000) return known.states;
  const list = await call(home, 'api/states', { signal });
  known = { key, at: Date.now(), states: Array.isArray(list) ? list : [] };
  return known.states;
}

/** Settings' "Save and test": what Home Assistant says about itself, counted (no names leave this server). */
export async function homeTest(home, signal) {
  if (!homeReady(home)) throw new Error('Enter the Home Assistant address and a long-lived access token.');
  known = { key: '', at: 0, states: null };
  const [about, list] = await Promise.all([call(home, 'api/config', { signal }), states(home, signal)]);
  const count = (domain) => list.filter((state) => state.entity_id?.startsWith(`${domain}.`)).length;
  return { ok: true, name: String(about.location_name || 'Home').slice(0, 60), version: String(about.version || ''),
    entities: list.length, lights: count('light'), switches: count('switch'), cameras: count('camera'), locks: count('lock'), climate: count('climate') };
}

/**
 * Says text to Home Assistant's Assist. { done, speech, kind, code }: done is false when Assist did not understand it
 * (code no_intent_match or no_valid_targets), so it can go to the model instead.
 */
export async function homeAsk(home, text, signal, language = 'en') {
  const answer = await call(home, 'api/conversation/process', { method: 'POST', body: { text: String(text).slice(0, 300), language }, signal });
  const response = answer?.response || {};
  const speech = String(response.speech?.plain?.speech || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const kind = String(response.response_type || ''), code = String(response.data?.code || '');
  const done = kind === 'action_done' || kind === 'query_answer' || (kind === 'error' && !['no_intent_match', 'no_valid_targets'].includes(code));
  return { done, speech, kind, code };
}

const words = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((word) => word && !STOP.has(word));
const STOP = new Set(['the', 'a', 'my', 'camera', 'cam', 'cameras', 'show', 'me', 'on', 'screen', 'feed', 'view', 'live', 'please', 'let', 'see', 'pull', 'up', 'open', 'of', 'at', 'is', 'whos', 'who', 's', 'there', 'whats', 'what', 'happening', 'going', 'outside']);

/** The camera these words name: { entity, name }, or null. One camera and no name means that one. */
export async function findCamera(home, said, signal) {
  const cameras = (await states(home, signal)).filter((state) => state.entity_id?.startsWith('camera.'))
    .map((state) => ({ entity: state.entity_id, name: String(state.attributes?.friendly_name || state.entity_id.slice(7).replace(/_/g, ' ')) }));
  if (!cameras.length) return null;
  const asked = words(said);
  // "who's at the door" → a camera with door or doorbell in its name.
  if (/\bwho(?:'s| is) at the (?:front |back )?door\b|\bdoorbell\b/i.test(said)) asked.push('door', 'doorbell');
  let best = null, score = 0;
  for (const camera of cameras) {
    const name = new Set([...words(camera.name), ...words(camera.entity.slice(7).replace(/_/g, ' '))]);
    const hits = asked.filter((word) => name.has(word) || [...name].some((part) => part.startsWith(word) && word.length >= 4)).length;
    if (hits > score) { best = camera; score = hits; }
  }
  return best || (cameras.length === 1 && !asked.length ? cameras[0] : null);
}

/** Passes one camera picture through to the page (a JPEG from Home Assistant's camera_proxy), or 404. */
export async function sendCamera(home, entity, response, headers) {
  if (!homeReady(home) || !/^camera\.[a-z0-9_]+$/.test(entity)) { response.writeHead(404, headers); return response.end(); }
  try {
    const upstream = await call(home, `api/camera_proxy/${entity}`, { raw: true });
    const type = upstream.headers.get('content-type') || 'image/jpeg';
    if (!type.startsWith('image/')) throw new Error('not a picture');
    const body = Buffer.from(await upstream.arrayBuffer());
    if (body.length > 6_000_000) throw new Error('too big');
    response.writeHead(200, { ...headers, 'content-type': type, 'content-length': body.length });
    response.end(body);
  } catch {
    if (!response.headersSent) response.writeHead(502, headers);
    response.end();
  }
}

// What sounds like the home: switching, dimming, locking, opening, setting a temperature, asking whether something is
// on or open, a scene, a camera. Checked after the quick commands for the Spot itself (volume, screen, timers, music),
// so "turn off the alarm" or "turn it up" never come here.
const CONTROL = [
  /\b(?:turn|switch|power|shut)\s+(?:on|off)\b|\b(?:turn|switch|shut)\s+.{1,40}\s+(?:on|off)\b/i,
  /\b(?:dim|brighten)\b|\bset (?:the )?.{1,40} to \d{1,3}\s*(?:%|percent|degrees?)\b/i,
  /\b(?:lock|unlock)\b(?! (?:the |my )?(?:screen|phone|spot))/i,
  /\b(?:open|close|raise|lower)\s+(?:the |my )?(?:.{0,25}\s)?(?:garage|door|blinds?|shades?|curtains?|covers?|gate|windows?|awning)\b/i,
  /\b(?:is|are) (?:the |my )?.{1,40}\s(?:on|off|open|closed|locked|unlocked|running)\s*\??$/i,
  /\b(?:activate|turn on|run|start)\b.{0,30}\bscene\b|\bscene\b/i,
  /\b(?:temperature|humidity) (?:in|inside) (?:the |my )?[a-z ]{0,20}(?:room|kitchen|office|bedroom|garage|basement|hall|attic|bathroom|upstairs|downstairs|house|home)\b/i,
  /\b(?:thermostat|heating|air conditioning|aircon|a\/c|fan|vacuum|robot|sprinklers?)\b/i,
];
const CAMERA = /\b(?:show|see|view|pull up|open|check)\b.{0,30}\b(?:camera|cam|doorbell)s?\b|\b(?:camera|cam)s? (?:feed|view)\b|\bwho(?:'s| is) at the (?:front |back )?door\b/i;

/** 'camera', 'control' or '' for what was said. */
export function homeKind(text) {
  const said = String(text || '').trim();
  if (CAMERA.test(said)) return 'camera';
  return CONTROL.some((pattern) => pattern.test(said)) ? 'control' : '';
}

// ---- finding it -------------------------------------------------------------------------------------------------------

const portOpen = (host, port, ms) => new Promise((resolve) => {
  const socket = connect({ host, port });
  const done = (open) => { socket.destroy(); resolve(open); };
  socket.setTimeout(ms, () => done(false));
  socket.once('connect', () => done(true)).once('error', () => done(false));
});
const isHomeAssistant = async (url) => {
  try {
    const manifest = await (await fetch(`${url}/manifest.json`, { redirect: 'error', signal: AbortSignal.timeout(2500) })).json();
    return /home assistant/i.test(`${manifest.name} ${manifest.short_name}`);
  } catch { return false; }
};

/** Home Assistant on this network: its usual name first, then every address on the Spot's /24 on port 8123. */
export async function findHomeAssistant() {
  for (const host of ['homeassistant.local', 'homeassistant']) {
    const url = `http://${host}:8123`;
    if (await isHomeAssistant(url)) return [url];
  }
  const prefixes = [...new Set(Object.values(networkInterfaces()).flat()
    .filter((net) => net && net.family === 'IPv4' && !net.internal && /^(?:10|172|192)\./.test(net.address))
    .map((net) => net.address.split('.').slice(0, 3).join('.')))].slice(0, 2);
  const hosts = prefixes.flatMap((prefix) => Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`)), hits = [];
  for (let i = 0; i < hosts.length; i += 64) {
    const batch = hosts.slice(i, i + 64), open = await Promise.all(batch.map((host) => portOpen(host, 8123, 450)));
    batch.forEach((host, index) => { if (open[index]) hits.push(`http://${host}:8123`); });
  }
  const checked = await Promise.all(hits.map(async (url) => (await isHomeAssistant(url)) ? url : ''));
  return checked.filter(Boolean);
}
