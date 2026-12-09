// Pictures for the screen (public/screen.mjs, [[picture: red panda]]): found on the home server's SearXNG (an image
// search), else on Wikipedia (the page's own picture), and passed to the page through this server, which the page can
// always reach. On Local only the home server's search is asked (it still fetches the picture from where it is).
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { homeBase, homeSearchOn, HOME_PORTS } from './home-server.mjs';

const MAX_BYTES = 4_000_000;
const found = new Map();   // query -> Promise<{ id, title } | null>, the last 30
const addresses = new Map(); // id -> the picture's address on the internet, the last 100
let next = 1;

const remember = (map, key, value, max) => { map.set(key, value); if (map.size > max) map.delete(map.keys().next().value); return value; };
const usable = (url) => { try { const address = new URL(url); return ['http:', 'https:'].includes(address.protocol); } catch { return false; } };

async function fromHome(config, query) {
  const url = `${homeBase(config)}:${HOME_PORTS.search}/search?${new URLSearchParams({ q: query, format: 'json', categories: 'images', safesearch: '1', language: 'en' })}`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Home image search answered HTTP ${response.status}.`);
  const results = (await response.json()).results || [];
  // A small copy first (thumbnail_src): it loads quickly, and the screen shows it at about 300 pixels.
  const pick = results.map((item) => ({ url: [item.thumbnail_src, item.img_src].find((src) => usable(src)), title: item.title })).find((item) => item.url);
  return pick || null;
}

async function fromWikipedia(query) {
  const url = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: query,
    gsrlimit: '1', prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '480' })}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'jaxels/0.1 (a home voice assistant)' } });
  if (!response.ok) throw new Error(`Wikipedia answered HTTP ${response.status}.`);
  const page = Object.values((await response.json()).query?.pages || {})[0];
  return page?.thumbnail?.source ? { url: page.thumbnail.source, title: page.title } : null;
}

/** A picture of query: { src, title } (src is this server's address for it) or { src: '' } when none was found. */
export async function findPicture(config, query) {
  const key = String(query || '').trim().toLowerCase().slice(0, 80);
  if (!key) return { src: '' };
  const local = config.homeServer?.use === 'local' && Boolean(homeBase(config));
  const search = found.get(key) || remember(found, key, (async () => {
    const tries = [...(homeSearchOn(config) ? [() => fromHome(config, key)] : []), ...(local ? [] : [() => fromWikipedia(key)])];
    for (const attempt of tries) {
      try { const pick = await attempt(); if (pick) { const id = String(next++); remember(addresses, id, pick.url, 100); return { id, title: pick.title || '' }; } }
      catch {}
    }
    return null;
  })(), 30);
  const pick = await search;
  if (!pick) found.delete(key); // asked again later, it tries again
  return pick ? { src: `/api/picture/${pick.id}`, title: pick.title } : { src: '' };
}

/** Sends the picture with this id to the page: an image of at most 4 MB, or 404. */
export async function sendPicture(id, response, headers) {
  const url = addresses.get(id);
  if (!url) { response.writeHead(404, headers); return response.end(); }
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'jaxels/0.1 (a home voice assistant)' } });
    const type = upstream.headers.get('content-type') || '';
    const size = Number(upstream.headers.get('content-length') || 0);
    if (!upstream.ok || !type.startsWith('image/') || size > MAX_BYTES || !upstream.body) throw new Error('not a picture');
    response.writeHead(200, { ...headers, 'content-type': type, 'cache-control': 'private, max-age=3600' });
    let sent = 0;
    const capped = Readable.fromWeb(upstream.body);
    capped.on('data', (chunk) => { sent += chunk.length; if (sent > MAX_BYTES) capped.destroy(); });
    await pipeline(capped, response).catch(() => {});
  } catch {
    if (!response.headersSent) response.writeHead(502, headers);
    response.end();
  }
}
