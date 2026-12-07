import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { builtins, clamp, expressionName } from '../public/eye-dsl.mjs';
import { normalizeAnimation } from '../public/animation-dsl.mjs';

export const defaults = {
  provider: 'demo', mode: 'modular', personality: 'Be concise, curious, and friendly. You are the jaxels desk companion.',
  allow_ai_custom_animations: false,
  wakePhrase: 'hey computer', wakeNeedsHey: false, followUp: 5, language: 'en', vad: .016, popGate: true,
  providers: {
    openai: { key: '', model: 'gpt-4.1-mini', realtimeModel: 'gpt-realtime', voice: 'marin', api: 'responses' },
    gemini: { key: '', model: 'gemini-2.5-flash', realtimeModel: '', voice: 'Kore' },
    anthropic: { key: '', model: '' }, ollama: { url: 'http://127.0.0.1:11434', key: '', model: '' },
    custom: { url: 'http://127.0.0.1:1234/v1', key: '', model: '' },
  },
  stt: { service: 'browser', model: '', url: '', key: '' },
  tts: { service: 'browser', model: '', voice: '', url: '', key: '' },
  offline: { python: 'python', model: '' },
  search: { service: 'auto', key: '', model: 'gemini-3.5-flash-lite' },
  home: { url: '', key: '', transport: 'rest', allowed: [] },
  // The home server jaxels switches to when the cloud is unreachable or out of quota (see lib/home-server.mjs).
  homeServer: { use: 'auto', url: '', chatModel: 'granite4:tiny-h', speechModel: 'Systran/faster-whisper-base.en', voice: 'speaches-ai/piper-en_US-ryan-medium' },
  // Where the internet comes from (lib/internet.mjs): auto, home (the home network) or relay (a computer on USB).
  internet: { use: 'auto', relay: 'http://127.0.0.1:3128' },
  // The music player screen (public/player-view.mjs): default, the square cover; vinyl, a spinning record (vinyl-view.mjs)
  // whose backlight follows the music when reactive is on.
  player: { style: 'default', reactive: true },
  webhooks: [],
};

const record = (x) => x && typeof x === 'object' && !Array.isArray(x);
export const string = (x, max = 3600) => typeof x === 'string' ? x.trim().slice(0, max) : '';

function mergeKnown(previous, incoming) {
  if (!record(incoming)) return previous;
  const result = { ...previous };
  for (const [key, value] of Object.entries(previous)) {
    if (!Object.hasOwn(incoming, key)) continue;
    const candidate = incoming[key];
    if (key === 'key') {
      if (incoming.clearKey === true) result[key] = '';
      else if (typeof candidate === 'string' && candidate.trim()) result[key] = string(candidate, 4096);
    } else if (record(value)) result[key] = mergeKnown(value, candidate);
    else if (Array.isArray(value) && Array.isArray(candidate)) result[key] = candidate.slice(0, 24);
    else if (typeof candidate === typeof value) result[key] = typeof candidate === 'string' ? string(candidate, 4096) : candidate;
  }
  return result;
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!record(value)) return value;
  const copy = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'key').map(([key, child]) => [key, redact(child)]));
  if (Object.hasOwn(value, 'key')) { copy.key = ''; copy.hasKey = Boolean(value.key); }
  return copy;
}

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'jaxels.sqlite'));
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id = 1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS expression (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memory (name TEXT PRIMARY KEY, value TEXT NOT NULL, edited_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS alarm_sound (id INTEGER PRIMARY KEY CHECK(id = 1), mime TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS alarm (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, label TEXT NOT NULL,
      due INTEGER NOT NULL, fired INTEGER NOT NULL DEFAULT 0);
  `);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const stored = get('SELECT value FROM settings LIMIT 1');
  let config = mergeKnown(structuredClone(defaults), stored ? JSON.parse(stored.value) : {});
  return {
    get config() { return config; },
    publicConfig() { return redact(config); },
    save(input) {
      const next = mergeKnown(config, input);
      if (!['demo', ...Object.keys(defaults.providers)].includes(next.provider)) throw new Error('Invalid provider.');
      if (!['modular', 'realtime'].includes(next.mode)) throw new Error('Invalid voice mode.');
      if (!['auto', 'searxng', 'gemini', 'brave', 'tavily', 'duckduckgo'].includes(next.search.service)) throw new Error('Invalid search provider.');
      next.vad = clamp(Number.isFinite(next.vad) ? next.vad : defaults.vad, .005, .16);
      next.webhooks = next.webhooks.filter(record).map((hook, index) => {
        const id = expressionName(hook.id);
        const previous = config.webhooks.find((item) => item.id === id);
        if (!['http', 'mqtt'].includes(hook.kind || 'http')) throw new Error(`Invalid webhook type for ${id}.`);
        return { id, kind: hook.kind || 'http', url: string(hook.url, 1024), topic: string(hook.topic, 180),
          method: ['POST', 'PUT', 'PATCH'].includes(hook.method) ? hook.method : 'POST',
          key: hook.clearKey ? '' : string(hook.key, 4096) || previous?.key || '',
          username: string(hook.username, 120), label: string(hook.label, 100) || `Webhook ${index + 1}` };
      });
      // The home server is one address on this network; blank fields fall back to the defaults.
      if (next.homeServer.url && !/^(https?:\/\/)?[\w.-]+(:\d+)?\/?$/i.test(next.homeServer.url)) throw new Error('Enter the home server as an address like 192.168.1.20.');
      for (const field of ['chatModel', 'speechModel', 'voice']) next.homeServer[field] ||= defaults.homeServer[field];
      // auto: the cloud while it works, the home server when it does not; local: always the home server; cloud: never.
      if (!['auto', 'local', 'cloud'].includes(next.homeServer.use)) next.homeServer.use = 'auto';
      if (!['auto', 'home', 'relay'].includes(next.internet.use)) next.internet.use = 'auto';
      if (!['default', 'vinyl'].includes(next.player.style)) next.player.style = 'default';
      if (!/^http:\/\/[\w.-]+:\d{1,5}$/.test(next.internet.relay)) next.internet.relay = defaults.internet.relay;
      next.home.allowed = next.home.allowed.map((entry) => string(entry, 96)).filter((entry) => /^[a-z_]+\.[a-z_]+$/.test(entry));
      run('INSERT INTO settings(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value', JSON.stringify(next));
      config = next;
      return this.publicConfig();
    },
    expressions() { return { ...builtins, ...Object.fromEntries(all('SELECT name,value FROM expression ORDER BY name').map(({ name, value }) => [name, JSON.parse(value)])) }; },
    expression(name) {
      name = expressionName(name);
      if (Object.hasOwn(builtins, name)) return builtins[name];
      const row = get('SELECT value FROM expression WHERE name=?', name);
      if (!row) throw new Error(`Expression ${name} does not exist.`);
      return JSON.parse(row.value);
    },
    saveExpression(name, value) {
      name = expressionName(name);
      if (Object.hasOwn(builtins, name)) throw new Error('Choose a name different from the built-in expressions.');
      const spec = normalizeAnimation(value);
      run('INSERT INTO expression VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value', name, JSON.stringify(spec));
      return { name, spec };
    },
    removeExpression(name) { return run('DELETE FROM expression WHERE name=?', expressionName(name)).changes > 0; },
    memory(query = '') {
      const pattern = `%${string(query, 120)}%`;
      return all('SELECT name,value,edited_at FROM memory WHERE name LIKE ? OR value LIKE ? ORDER BY edited_at DESC LIMIT 100', pattern, pattern);
    },
    remember(name, value) {
      name = string(name, 80); value = string(value, 1800);
      if (!name || !value) throw new Error('A memory needs a name and a value.');
      run('INSERT INTO memory VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value, edited_at=excluded.edited_at', name, value, Date.now());
      return { name, value };
    },
    forget(name) { return run('DELETE FROM memory WHERE name=?', string(name, 80)).changes > 0; },
    alarms() { return all('SELECT * FROM alarm ORDER BY fired ASC,due ASC LIMIT 100'); },
    schedule(kind, label, due) {
      if (!['timer', 'alarm', 'reminder'].includes(kind) || !Number.isFinite(due) || due < Date.now() || due > Date.now() + 366*864e5) {
        throw new Error('Choose a future time within the next year.');
      }
      const id = Number(run('INSERT INTO alarm(kind,label,due) VALUES(?,?,?)', kind, string(label, 160) || kind, Math.round(due)).lastInsertRowid);
      return get('SELECT * FROM alarm WHERE id=?', id);
    },
    removeAlarm(id) { return run('DELETE FROM alarm WHERE id=?', Number(id)).changes > 0; },
    takeDue(now) { return all('UPDATE alarm SET fired=1 WHERE fired=0 AND due<=? RETURNING id,kind,label,due', now); },
    hasSound() { return Boolean(get('SELECT id FROM alarm_sound LIMIT 1')); },
    sound() { return get('SELECT mime,data FROM alarm_sound LIMIT 1'); },
    saveSound(mime, data) {
      if (!/^audio\/(mpeg|mp3|mp4|aac|ogg|wav|x-wav|webm|flac|x-flac|x-m4a)$/i.test(mime) || data.length < 32 || data.length > 2_000_000) {
        throw new Error('Choose an MP3, WAV, M4A, Ogg, WebM, or FLAC file under 2 MB.');
      }
      run('INSERT INTO alarm_sound VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET mime=excluded.mime,data=excluded.data', mime, data);
    },
    removeSound() { run('DELETE FROM alarm_sound WHERE id=1'); },
    close() { db.close(); },
  };
}
