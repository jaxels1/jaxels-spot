// Replies on another speaker: jaxels listens here but answers through a speaker Home Assistant knows (settings replyOn:
// a media_player entity, or "answer on the kitchen speaker"). Each spoken sentence is kept for two minutes under a
// random address on this Spot's Wi-Fi address (/reply/<token>.mp3 or .wav), Home Assistant is asked to play it there
// (media_player.play_media), and the next sentence waits until this one has had time to be heard.
import { randomBytes } from 'node:crypto';

const KEEP_MS = 120_000;

/** How long a piece of speech lasts, in ms: WAV from its header, MP3 from its first frame's bit rate. */
export function speechMs(mime, bytes) {
  if (/wav/.test(mime) && bytes.toString('ascii', 0, 4) === 'RIFF') {
    let at = 12, rate = 0;
    while (at + 8 <= bytes.length) {
      const id = bytes.toString('ascii', at, at + 4), size = bytes.readUInt32LE(at + 4);
      if (id === 'fmt ') rate = bytes.readUInt32LE(at + 16);
      if (id === 'data') return rate ? Math.round(Math.min(size, bytes.length - at - 8) / rate * 1000) : 0;
      at += 8 + size + (size & 1);
    }
  }
  if (/mpeg|mp3/.test(mime)) {
    let at = bytes.toString('ascii', 0, 3) === 'ID3' ? 10 + ((bytes[6] & 127) << 21 | (bytes[7] & 127) << 14 | (bytes[8] & 127) << 7 | (bytes[9] & 127)) : 0;
    for (; at + 4 <= bytes.length; at++) {
      if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) continue;
      const version = (bytes[at + 1] >> 3) & 3, layer = (bytes[at + 1] >> 1) & 3, index = bytes[at + 2] >> 4;
      if (layer !== 1 || index === 0 || index === 15 || version === 1) continue; // layer III only
      const kbps = version === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][index] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160][index];
      return Math.round((bytes.length - at) * 8 / kbps);
    }
  }
  return Math.round(bytes.length / 16); // unknown: as if 128 kbit/s
}

/** "Answer on the kitchen speaker" → { where: 'kitchen' }; "answer here" / "answer on this speaker" → { where: '' }. */
export function elsewhereCommand(said) {
  if (/^(?:answer|reply|respond|talk) (?:here|on this (?:speaker|spot|device)|from here)$/.test(said)) return { where: '' };
  const m = /^(?:answer|reply|respond|talk) (?:on|through|from|with) (?:the )?(.+?)(?: speaker| media player)?$/.exec(said);
  return m && !/^(?:this|here)$/.test(m[1]) ? { where: m[1] } : null;
}

/**
 * createElsewhere({ call, base }) gives { handle, play, find }. call(path, options) reaches Home Assistant's REST API;
 * base() is this Spot's address as other devices reach it ("http://192.168.1.20:8080").
 */
export function createElsewhere({ call, base, log = () => {} }) {
  const kept = new Map();
  const tidy = () => { const now = Date.now(); for (const [token, item] of kept) if (item.until < now) kept.delete(token); };
  return {
    /** GET /reply/<token>.<ext> from the other speaker. True when it was one. */
    handle(request, response, path) {
      const m = /^\/reply\/([a-f0-9]{32})\.(?:mp3|wav|audio)$/.exec(path);
      if (!m) return false;
      tidy();
      const item = kept.get(m[1]);
      if (!item || request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(404); response.end(); return true; }
      response.writeHead(200, { 'content-type': item.mime, 'content-length': item.body.length, 'cache-control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : item.body);
      return true;
    },
    /** Plays one piece of speech ({ mime, data: base64 }) on entity, and resolves once it has had time to be heard. */
    async play(entity, audio, signal) {
      tidy();
      const body = Buffer.from(audio.data, 'base64'), mime = audio.mime || 'audio/mpeg', token = randomBytes(16).toString('hex');
      const ext = /wav/.test(mime) ? 'wav' : /mpeg|mp3/.test(mime) ? 'mp3' : 'audio';
      kept.set(token, { mime, body, until: Date.now() + KEEP_MS });
      const url = `${base()}/reply/${token}.${ext}`;
      await call('api/services/media_player/play_media', { method: 'POST', body: { entity_id: entity, media_content_id: url, media_content_type: 'music' }, signal });
      log(`Reply · on ${entity}`);
      const ms = speechMs(mime, body) + 350;
      await new Promise((resolve) => { const timer = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); });
      return url;
    },
    /** Home Assistant's media players, for the settings page: [{ id, name }]. */
    async players() {
      const states = await call('api/states');
      return (Array.isArray(states) ? states : []).filter((s) => s.entity_id?.startsWith('media_player.'))
        .map((s) => ({ id: s.entity_id, name: String(s.attributes?.friendly_name || s.entity_id) })).sort((a, b) => a.name.localeCompare(b.name));
    },
    /** The media player whose name or id matches words ("kitchen"), from Home Assistant's states. */
    async find(words) {
      const states = await call('api/states');
      const want = String(words || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      const players = (Array.isArray(states) ? states : []).filter((s) => s.entity_id?.startsWith('media_player.'));
      const named = (s) => String(s.attributes?.friendly_name || s.entity_id.slice(13).replace(/_/g, ' ')).toLowerCase();
      return players.find((s) => named(s) === want) || players.find((s) => named(s).includes(want) || s.entity_id.slice(13).replace(/_/g, ' ').includes(want)) || null;
    },
  };
}
