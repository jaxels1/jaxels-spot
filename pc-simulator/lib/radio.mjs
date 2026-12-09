// Radio and podcasts, straight from the internet: no home server, no account, no key.
//  - radio: the Radio Browser directory (radio-browser.info, community run, free) finds a station by name ("play KEXP",
//    "play BBC Radio 1") or by kind ("play jazz radio"); its stream plays as it is. Stations that send their song titles
//    (ICY metadata) say what is on: "what's playing" answers with the song, not just the station.
//  - podcasts: Apple's public podcast search finds the show, its own RSS feed lists the episodes; "play the Daily" plays
//    the newest, "next" the one before it.
// The page only plays sound from this brain, so each stream is passed through here (/api/music/audio/~id), like the
// home server's songs (lib/music.mjs). Ids of these start with "~" so they never look like a YouTube id.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
const UA = 'jaxels/1.0 (open firmware for the Echo Spot)';
export const isStreamId = (id) => /^~[a-z0-9]{6,16}$/.test(String(id || ''));

// Every stream jaxels found lately: id -> { kind, url, title, artist, art, now }. Kept small; old ones fall off.
const streams = new Map();
let counter = 0;
function remember(entry) {
  const id = `~${(Date.now() % 1e8).toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}`;
  streams.set(id, entry);
  while (streams.size > 300) streams.delete(streams.keys().next().value);
  return id;
}
export const streamInfo = (id) => streams.get(id) || null;

async function getJson(url, signal, ms = 8000) {
  const response = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// ---- Radio ----------------------------------------------------------------------------------------------------------
const RADIO_SERVERS = ['de1', 'de2', 'fi1', 'nl1', 'at1'].map((name) => `https://${name}.api.radio-browser.info`);
let radioServer = 0;
async function radioApi(path, signal) {
  let last;
  for (let i = 0; i < RADIO_SERVERS.length; i++) {
    const base = RADIO_SERVERS[(radioServer + i) % RADIO_SERVERS.length];
    try { const found = await getJson(base + path, signal, 6000); radioServer = (radioServer + i) % RADIO_SERVERS.length; return found; }
    catch (error) { if (signal?.aborted) throw error; last = error; }
  }
  throw new Error(`The radio directory did not answer (${last?.message || 'no server'}).`);
}

const KINDS = new Set(['jazz', 'classical', 'rock', 'pop', 'country', 'news', 'talk', 'sports', 'blues', 'hip hop', 'hiphop',
  'rap', 'metal', 'electronic', 'dance', 'house', 'techno', 'lofi', 'lo-fi', 'chill', 'chillout', 'ambient', 'reggae', 'soul',
  'funk', 'disco', 'indie', 'alternative', 'folk', 'oldies', '80s', '90s', '70s', '60s', '00s', 'christmas', 'latin', 'kpop',
  'k-pop', 'jpop', 'anime', 'gospel', 'christian', 'piano', 'acoustic', 'r&b', 'rnb', 'edm', 'trance', 'punk', 'grunge',
  'soundtrack', 'opera', 'swing', 'bossa nova', 'salsa', 'meditation', 'sleep', 'relaxing', 'study', 'public radio', 'npr']);

const station = (item) => {
  const url = String(item.url_resolved || item.url || '');
  if (!/^https?:\/\//.test(url) || item.hls === 1) return null;
  return { name: clip(item.name, 90), url, art: /^https:\/\//.test(item.favicon || '') ? item.favicon : '', codec: String(item.codec || ''),
    country: clip(item.countrycode, 4), tags: clip(item.tags, 120), votes: Number(item.votes) || 0, clicks: Number(item.clickcount) || 0, uuid: String(item.stationuuid || '') };
};
const playable = (list) => list.map(station).filter((s) => s && /^(MP3|AAC|AAC\+|OGG|OPUS|)$/i.test(s.codec));

/** Stations for what was asked, the best first: by name, else by kind. */
export async function findStations(query, signal) {
  const asked = clip(query, 80).toLowerCase().replace(/\b(?:radio|station|fm|am|stream|live)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const order = 'hidebroken=true&order=clickcount&reverse=true&limit=20';
  let list = [];
  if (asked && !KINDS.has(asked)) list = playable(await radioApi(`/json/stations/byname/${encodeURIComponent(asked)}?${order}`, signal));
  // "BBC Radio 1": the words around "radio" belong to the name; try the whole query too.
  if (!list.length && query.toLowerCase() !== asked) list = playable(await radioApi(`/json/stations/byname/${encodeURIComponent(clip(query, 80))}?${order}`, signal));
  if (!list.length && asked) list = playable(await radioApi(`/json/stations/bytag/${encodeURIComponent(asked.replace('lo-fi', 'lofi').replace('hiphop', 'hip hop'))}?${order}`, signal));
  if (!list.length && !asked) list = playable(await radioApi(`/json/stations/topclick/20?hidebroken=true`, signal));
  // One of each name (a station often has several streams), the most used first.
  const seen = new Set();
  return list.filter((s) => { const key = s.name.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 10);
}

/** Tracks for the player: a queue of stations ("next" goes to the next station). */
export async function radioTracks(query, signal) {
  const stations = await findStations(query, signal);
  return stations.map((s) => ({ id: remember({ kind: 'radio', url: s.url, title: s.name, artist: 'Radio', art: s.art, now: '', uuid: s.uuid }),
    title: s.name, artist: 'Radio', seconds: 0, kind: 'radio' }));
}

// ---- Podcasts -------------------------------------------------------------------------------------------------------
const xmlText = (value) => clip(String(value || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))), 200);
const tag = (xml, name) => (new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml) || [])[1] || '';
const attr = (xml, name, key) => (new RegExp(`<${name}\\s[^>]*?${key}\\s*=\\s*["']([^"']+)["']`, 'i').exec(xml) || [])[1] || '';

/** The episodes of a podcast feed, newest first: [{ title, url, date, seconds }]. */
export function episodesFrom(xml) {
  const items = String(xml).split(/<item[\s>]/i).slice(1).map((part) => part.split(/<\/item>/i)[0]);
  const seconds = (value) => { const parts = String(value || '').split(':').map(Number); return parts.every(Number.isFinite) ? parts.reduce((t, p) => t * 60 + p, 0) : 0; };
  return items.map((item) => {
    const url = attr(item, 'enclosure', 'url').replace(/&amp;/g, '&');
    const type = attr(item, 'enclosure', 'type');
    return { title: xmlText(tag(item, 'title')), url, date: Date.parse(xmlText(tag(item, 'pubDate'))) || 0,
      seconds: seconds(xmlText(tag(item, 'itunes:duration'))), audio: !type || /^audio\//i.test(type) };
  }).filter((e) => /^https?:\/\//.test(e.url) && e.audio).sort((a, b) => b.date - a.date);
}

/** The podcast asked for: { show, art, episodes }. */
export async function findPodcast(query, signal) {
  const term = clip(query, 80).replace(/\b(?:the )?(?:latest|newest|last|new|recent) (?:episode|show)s?(?: of)?\b|\bpodcast\b|\bepisodes?\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!term) throw new Error('Which podcast?');
  const found = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ media: 'podcast', entity: 'podcast', limit: '5', term })}`, signal);
  const show = (found.results || []).find((r) => /^https?:\/\//.test(r.feedUrl || ''));
  if (!show) return null;
  const response = await fetch(show.feedUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]) });
  if (!response.ok) throw new Error(`The podcast's feed said HTTP ${response.status}.`);
  const xml = (await response.text()).slice(0, 8_000_000);
  return { show: clip(show.collectionName, 120), art: show.artworkUrl600 || show.artworkUrl100 || '', episodes: episodesFrom(xml).slice(0, 15) };
}

export async function podcastTracks(query, signal) {
  const podcast = await findPodcast(query, signal);
  if (!podcast || !podcast.episodes.length) return [];
  return podcast.episodes.map((e) => ({ id: remember({ kind: 'episode', url: e.url, title: e.title, artist: podcast.show, art: podcast.art, now: '' }),
    title: e.title, artist: podcast.show, seconds: e.seconds, kind: 'episode' }));
}

// ---- What was asked for ---------------------------------------------------------------------------------------------
const RADIO_WORDS = /\b(?:radio|station|fm|am)\b|^\d{2,3}(?:\.\d)?$|\b(?:npr|kexp|bbc radio|kqed|wnyc|siriusxm|iheart)\b/i;
const PODCAST_WORDS = /\bpodcasts?\b|\b(?:latest|newest|last|new|recent) episode\b|\bepisodes? of\b/i;
/** Which source a "play ..." means: radio, podcast, or null for songs. */
export function sourceOf(query) {
  const said = String(query || '');
  if (PODCAST_WORDS.test(said)) return 'podcast';
  if (RADIO_WORDS.test(said)) return 'radio';
  return null;
}
/** Kinds of music that radio can stand in for when there are no songs (no home server): "play jazz". */
export const radioKind = (query) => KINDS.has(clip(query, 40).toLowerCase().replace(/\b(?:music|songs?|some)\b/g, '').trim());

// ---- Passing the sound through --------------------------------------------------------------------------------------
/** Plays a stream's audio (radio: endless, with its song titles taken out of the sound; podcasts: with seeking) or its
 * picture through this brain. */
export async function relayStream(kind, id, request, response, headers) {
  const entry = streams.get(id);
  if (!entry || !['audio', 'art'].includes(kind) || (kind === 'art' && !entry.art)) { response.writeHead(404, headers); return response.end(); }
  const stop = new AbortController();
  response.on('close', () => stop.abort());
  const radio = entry.kind === 'radio' && kind === 'audio';
  let upstream;
  try {
    let url = kind === 'art' ? entry.art : entry.url;
    for (let hop = 0; hop < 3; hop++) {
      upstream = await fetch(url, { signal: stop.signal, headers: { 'User-Agent': UA, ...(radio ? { 'Icy-MetaData': '1' } : {}),
        ...(!radio && request.headers.range ? { Range: request.headers.range } : {}) } });
      // A playlist file (.m3u, .pls) instead of the stream: its first address is the stream.
      const type = upstream.headers.get('content-type') || '';
      if (radio && (/mpegurl|scpls|x-pls|text\/plain/i.test(type) || /\.(?:m3u8?|pls)(?:\?|$)/i.test(url))) {
        // A live HLS list (.m3u8 with segments) is not a playlist of streams: the page cannot play it, so stop here.
        if (/mpegurl/i.test(type) && /\.m3u8/i.test(url)) break;
        const text = (await upstream.text()).slice(0, 20000);
        const next = /https?:\/\/[^\s"'<>]+/i.exec(text)?.[0];
        if (!next) break;
        url = next; continue;
      }
      break;
    }
  } catch {
    if (!response.headersSent) response.writeHead(502, headers);
    return response.end();
  }
  const pass = Object.fromEntries(['content-type', ...(radio ? [] : ['content-length', 'content-range', 'accept-ranges'])]
    .map((name) => [name, upstream.headers.get(name)]).filter(([, value]) => value));
  if (radio && !pass['content-type']) pass['content-type'] = 'audio/mpeg';
  response.writeHead(upstream.status, { ...headers, ...pass, 'cache-control': 'no-store' });
  if (!upstream.body || request.method === 'HEAD') return response.end();
  const every = radio ? Number(upstream.headers.get('icy-metaint')) || 0 : 0;
  const source = Readable.fromWeb(upstream.body);
  if (!every) return pipeline(source, response).catch(() => {});
  // ICY: after every `every` bytes of sound comes one length byte (x16) and that much text, such as
  // StreamTitle='Artist - Song';. The text is kept for "what's playing" and left out of the sound.
  let left = every, meta = -1, text = [];
  const strip = async function* (chunks) {
    for await (const chunk of chunks) {
      let at = 0;
      while (at < chunk.length) {
        if (meta < 0 && left > 0) {
          const take = Math.min(left, chunk.length - at);
          yield chunk.subarray(at, at + take); at += take; left -= take;
        } else if (meta < 0) { meta = chunk[at++] * 16; text = []; if (!meta) { meta = -1; left = every; } }
        else {
          const take = Math.min(meta, chunk.length - at);
          text.push(chunk.subarray(at, at + take)); at += take; meta -= take;
          if (!meta) {
            const said = /StreamTitle='([^']*)'/.exec(Buffer.concat(text).toString('utf8'))?.[1] || '';
            entry.now = clip(said, 140);
            meta = -1; left = every;
          }
        }
      }
    }
  };
  await pipeline(source, strip, response).catch(() => {});
}
