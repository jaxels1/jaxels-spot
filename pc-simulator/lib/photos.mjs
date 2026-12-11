// The photo frame (public/photos.mjs): when the Spot sits idle, photos fade one into the next with the time over them.
// Photos come from any mix of three places:
//  - the phone (Settings, Photo frame): each is made 720 pixels across on the phone, then kept here, in the data folder,
//    never sent anywhere, with the day it was taken when the phone could read it;
//  - Immich: one or more albums (its address, an API key and the albums' ids);
//  - Home Assistant's media (Media in its sidebar, through the Home Assistant connection in Settings): the folders
//    chosen, with what is under them, leaving out folders by name and the ones a NAS keeps for itself.
// Press and hold a photo to hide it, or its folder (photos/hidden.json; Settings shows them again). "On this day":
// photos taken on today's date in earlier years come first, about once an hour, as a collage and then one by one.
// Settings `photos`: { on, after (minutes idle), every (seconds a photo), clock, memories, immich: { url, key, album },
// home: { on, folders, skip } }.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { homeReady, homeSession } from './home-assistant.mjs';
import { bearer, endpoint } from './providers.mjs';

export const MAX_PHOTOS = 300, MAX_BYTES = 900_000;
const TIMEOUT_MS = 12_000, KEEP_MS = 10 * 60_000, MAX_LISTED = 5000, MAX_HIDDEN = 5000, BIG_BYTES = 30_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Photos kept in the data folder: list, read, save and remove, by id (16 hex digits); and the photos hidden. */
export function createPhotoStore(dataDir) {
  const dir = join(dataDir, 'photos');
  mkdirSync(dir, { recursive: true });
  const file = (id) => (/^[a-f0-9]{16}$/.test(id) ? join(dir, `${id}.jpg`) : null);
  const readJson = (name, fallback) => { try { return JSON.parse(readFileSync(join(dir, name), 'utf8')); } catch { return fallback; } };
  const writeJson = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
  return {
    list() {
      return readdirSync(dir).filter((name) => /^[a-f0-9]{16}\.jpg$/.test(name))
        .map((name) => ({ id: name.slice(0, 16), at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => a.at - b.at).map((photo) => photo.id);
    },
    read(id) { const path = file(id); try { return path ? readFileSync(path) : null; } catch { return null; } },
    save(data, taken = '') {
      if (!Buffer.isBuffer(data) || data.length < 200 || data.length > MAX_BYTES) throw new Error('A photo must be a JPEG under 900 KB.');
      if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error('Only JPEG photos can be kept.');
      if (this.list().length >= MAX_PHOTOS) throw new Error(`The Spot keeps up to ${MAX_PHOTOS} photos. Remove some first.`);
      const id = randomBytes(8).toString('hex');
      writeFileSync(file(id), data);
      if (DAY.test(taken) && takenYear(taken)) writeJson('taken.json', { ...this.taken(), [id]: taken });
      return id;
    },
    /** The day each kept photo was taken, when the phone could read it: id -> "YYYY-MM-DD". */
    taken() { const days = readJson('taken.json', {}); return days && typeof days === 'object' ? days : {}; },
    remove(id) {
      const path = file(id); if (!path) return;
      rmSync(path, { force: true });
      const days = this.taken(); if (Object.hasOwn(days, id)) { delete days[id]; writeJson('taken.json', days); }
    },
    clear() { for (const id of this.list()) rmSync(file(id), { force: true }); rmSync(join(dir, 'taken.json'), { force: true }); },
    hidden() { const h = readJson('hidden.json', {}); return { photos: list(h?.photos), folders: list(h?.folders) }; },
    /** Hides one photo ("k-…", "i-…", "h-…") or one Home Assistant folder (its media id) and what is under it. */
    hide({ photo, folder }) {
      const h = this.hidden();
      if (photo && /^[kih]-[a-f0-9-]{16,36}$/.test(photo) && !h.photos.includes(photo)) h.photos.push(photo);
      else if (folder && /^media-source:\/\/\S{1,600}$/.test(folder) && !h.folders.includes(folder)) h.folders.push(folder);
      else return h;
      const kept = { photos: h.photos.slice(-MAX_HIDDEN), folders: h.folders.slice(-200) };
      writeJson('hidden.json', kept);
      return kept;
    },
    unhide() { rmSync(join(dir, 'hidden.json'), { force: true }); },
  };
}

const pad = (n) => String(n).padStart(2, '0');
const takenYear = (day) => { const year = Number(String(day).slice(0, 4)); return year >= 1900 && year <= new Date().getFullYear() ? year : 0; };
/** "YYYY-MM-DD" from a date as Immich gives it ("2017-12-10T09:30:00.000Z"), or ''. */
const dayOf = (value) => { const day = String(value || '').slice(0, 10); return DAY.test(day) && takenYear(day) ? day : ''; };
/** The day a photo was taken, from its file name as cameras and phones write it (IMG_20171210_093000.jpg, PXL_20191210…,
 *  2017-12-10 09.30.00.jpg, IMG-20171210-WA0001.jpg), or ''. */
export function dayFromName(path) {
  let name = String(path || '').split('/').pop();
  try { name = decodeURIComponent(name); } catch {}
  const found = /(?:^|\D)((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?=\D|$|\d{6}(?:\D|$))/.exec(name);
  return found ? dayOf(`${found[1]}-${found[2]}-${found[3]}`) : '';
}
/** Photos taken on today's date in earlier years: [{ id, years }], the oldest first, at most 24. */
export function memoriesFor(photos, now = new Date()) {
  const today = `-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, year = now.getFullYear();
  return photos.filter((photo) => photo.taken?.endsWith(today) && takenYear(photo.taken) < year)
    .map((photo) => ({ id: photo.id, years: year - takenYear(photo.taken) })).sort((a, b) => b.years - a.years).slice(0, 24);
}

// Immich (immich.app): the albums' photos (not videos), and one photo at the "preview" size (about 1440 pixels).
const UUID = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi;
/** The album ids in what was typed: ids or whole album addresses, separated any way, at most 20. */
export const albumIds = (text) => [...new Set((String(text || '').match(UUID) || []).map((id) => id.toLowerCase()))].slice(0, 20);
let albumKept = { key: '', at: 0, photos: [] };
const immichBase = (immich) => String(immich.url || '').trim().replace(/\/+$/, '').replace(/\/api$/, '');
async function immichFetch(immich, path, signal) {
  const response = await fetch(`${immichBase(immich)}/api/${path}`, { headers: { 'x-api-key': immich.key, accept: '*/*' }, redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS) })
    .catch((error) => { throw new Error(error.name === 'TimeoutError' ? 'Immich did not answer in time.' : 'Immich could not be reached. Is the address right?'); });
  if (response.status === 401 || response.status === 403) throw new Error('Immich did not accept the API key.');
  if (response.status === 404 || response.status === 400) throw new Error('Immich has no album with that id.');
  if (!response.ok) throw new Error(`Immich answered HTTP ${response.status}.`);
  return response;
}
export const immichReady = (immich) => Boolean(immich?.url && immich?.key && albumIds(immich.album).length);
/** Every photo in the albums: [{ id, taken }]. An album that fails is left out; all failing gives the first reason. */
export async function immichPhotos(immich, signal) {
  const albums = albumIds(immich.album);
  const key = `${immichBase(immich)}|${albums.join(',')}|${String(immich.key).slice(-6)}`;
  if (albumKept.key === key && Date.now() - albumKept.at < KEEP_MS) return albumKept.photos;
  const answers = await Promise.allSettled(albums.map(async (album) => (await immichFetch(immich, `albums/${album}`, signal)).json()));
  if (answers.every((answer) => answer.status === 'rejected')) throw answers[0].reason;
  const photos = [], seen = new Set();
  for (const answer of answers) {
    for (const asset of answer.value?.assets || []) {
      if (asset.type !== 'IMAGE' || !/^[a-f0-9-]{36}$/i.test(asset.id) || seen.has(asset.id) || photos.length >= MAX_LISTED) continue;
      seen.add(asset.id);
      photos.push({ id: asset.id, taken: dayOf(asset.localDateTime || asset.exifInfo?.dateTimeOriginal || asset.fileCreatedAt) });
    }
  }
  albumKept = { key, at: Date.now(), photos };
  return photos;
}
export async function immichPhoto(immich, id, signal) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const response = await immichFetch(immich, `assets/${id}/thumbnail?size=preview`, signal);
  return { type: response.headers.get('content-type') || 'image/jpeg', body: Buffer.from(await response.arrayBuffer()) };
}

// Home Assistant's media (its media_source over the WebSocket API). Folders are written as their path under Home
// Assistant's own media folder ("Photos/2019"), or as a whole media id ("media-source://…") for its other sources.
const LOCAL = 'media-source://media_source/local';
const NAS = /^(?:@eaDir|@Recycle|#recycle|#snapshot|\.@__thumb|\$RECYCLE\.BIN|System Volume Information|lost\+found|\.Trash.*|\..*)$/i;
const SHOWN = /^image\/(?:jpeg|png|webp|gif)$/i;
/** A folder as typed ("Photos/2019", "/Photos/", "media-source://…") as Home Assistant's media id. */
export function homeFolderId(typed) {
  const text = String(typed || '').trim();
  if (/^media-source:\/\//.test(text)) return text.replace(/\/+$/, '');
  const path = text.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return path ? `${LOCAL}/${path}` : 'media-source://media_source';
}
/** Home Assistant's media id written the way Settings shows it: the path under its media folder where it can. */
// (Home Assistant on Windows joins paths with \\; shown and typed with / either way.)
export const homeFolderName = (media) => (media === LOCAL || media === `${LOCAL}/` ? '/' : media.startsWith(`${LOCAL}/`) ? media.slice(LOCAL.length + 1).replace(/\\/g, '/') : media);
const folderLines = (text) => String(text || '').split(/[\n,]/).map((line) => line.trim()).filter(Boolean);
/** Names to leave out, one a line: a folder's name, with * for any letters ("Screenshots", "*backup*"). */
function skipper(text) {
  const tests = folderLines(text).slice(0, 30).map((line) => new RegExp(`^${line.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i'));
  return (name) => tests.some((test) => test.test(name));
}
const homeIndex = new Map(); // "h-<16 hex>" -> { media, folder }
const homeId = (media) => `h-${createHash('sha1').update(media).digest('hex').slice(0, 16)}`;
let homeKept = { key: '', at: 0, photos: [] }, walk = null;

/** Walks the chosen folders and what is under them (at most 400 folders, 6 deep, a minute); keeps what it read. */
async function walkHome(home, settings, into) {
  const session = await homeSession(home);
  const skip = skipper(settings.skip), started = Date.now();
  const queue = [...new Set((folderLines(settings.folders).length ? folderLines(settings.folders) : ['']).slice(0, 10).map(homeFolderId))].map((media) => ({ media, depth: 0 }));
  let browsed = 0, firstError = null;
  try {
    while (queue.length && browsed < 400 && into.length < MAX_LISTED && Date.now() - started < 60_000) {
      const { media, depth } = queue.shift(); browsed++;
      let folder;
      try { folder = await session.ask('media_source/browse_media', { media_content_id: media }); } catch (error) { firstError ||= error; continue; }
      for (const child of folder?.children || []) {
        const id = String(child.media_content_id || ''), name = String(child.title || '');
        if (!id) continue;
        if (child.can_expand) { if (depth < 6 && !NAS.test(name) && !skip(name)) queue.push({ media: id, depth: depth + 1 }); continue; }
        if (child.media_class !== 'image' || !SHOWN.test(String(child.media_content_type || '')) || into.length >= MAX_LISTED) continue;
        const photo = homeId(id);
        homeIndex.set(photo, { media: id, folder: media });
        into.push({ id: photo, taken: dayFromName(id), folder: media });
      }
    }
  } finally { session.close(); }
  if (!into.length && firstError) throw new Error(/not exist|unknown|invalid/i.test(firstError.message) ? 'Home Assistant has no media folder by that name.' : firstError.message);
}
/** The photos under the chosen Home Assistant folders: [{ id, taken, folder }]. A long walk answers after 10 seconds
 *  with what it has read so far (or the last full list) and finishes on its own. */
export async function homePhotos(home, settings, signal) {
  const key = `${home.url}|${String(home.key).slice(-6)}|${settings.folders}|${settings.skip}`;
  if (homeKept.key === key && Date.now() - homeKept.at < KEEP_MS) return homeKept.photos;
  if (!walk || walk.key !== key) {
    const into = [], mine = { key, into, error: null };
    mine.done = walkHome(home, settings, into)
      .then(() => { homeKept = { key, at: Date.now(), photos: into }; }, (error) => { mine.error = error; if (into.length) homeKept = { key, at: Date.now(), photos: into }; })
      .finally(() => { if (walk === mine) walk = null; });
    walk = mine;
  }
  const current = walk;
  await Promise.race([current.done, new Promise((resolve) => { const timer = setTimeout(resolve, 10_000); signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); })]);
  if (homeKept.key === key) return homeKept.photos;
  if (current.error && !current.into.length) throw current.error;
  return current.into.slice();
}
/** The folders inside one of Home Assistant's media folders (Settings' folder list): [{ path, name }], at most 100. */
export async function homeFolderList(home, at, signal) {
  const session = await homeSession(home, signal);
  try {
    const folder = await session.ask('media_source/browse_media', { media_content_id: homeFolderId(at) });
    return (folder?.children || []).filter((child) => child.can_expand && !NAS.test(String(child.title || '')))
      .slice(0, 100).map((child) => ({ path: homeFolderName(String(child.media_content_id)), name: String(child.title || '').slice(0, 80) }));
  } finally { session.close(); }
}
/** One photo from Home Assistant: asked for a short-lived address, then fetched (the token only to Home Assistant). */
export async function homePhoto(home, id, signal) {
  const found = homeIndex.get(id);
  if (!found) return null;
  const session = await homeSession(home, signal);
  let resolved;
  try { resolved = await session.ask('media_source/resolve_media', { media_content_id: found.media }); } finally { session.close(); }
  const address = /^https?:\/\//i.test(resolved?.url || '') ? resolved.url : endpoint(home.url, String(resolved?.url || ''));
  const ours = new URL(address).origin === new URL(home.url).origin;
  const response = await fetch(address, { headers: ours ? bearer(home.key) : {}, redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
  if (!response.ok || Number(response.headers.get('content-length') || 0) > BIG_BYTES) return null;
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > BIG_BYTES) return null;
  return { type: response.headers.get('content-type') || resolved.mime_type || 'image/jpeg', body };
}
/** The Home Assistant folder a photo came from, for "Hide this folder". */
export const homePhotoFolder = (id) => homeIndex.get(id)?.folder || '';

/**
 * What the frame can show now: { photos: ids, memories: [{ id, years }], counts, errors }. Ids are "k-<id>" for kept
 * photos, "i-<id>" for Immich's and "h-<id>" for Home Assistant's; hidden ones and hidden folders are left out.
 */
export async function framePhotos(store, config, signal) {
  const taken = store.taken(), hidden = store.hidden(), errors = {};
  const kept = store.list().map((id) => ({ id: `k-${id}`, taken: taken[id] || '' }));
  const settings = config.photos || {};
  const [immich, home] = await Promise.all([
    immichReady(settings.immich) ? immichPhotos(settings.immich, signal).then((list) => list.map((photo) => ({ ...photo, id: `i-${photo.id}` })), (error) => { errors.immich = error.message; return []; }) : [],
    settings.home?.on && homeReady(config.home) ? homePhotos(config.home, settings.home, signal).catch((error) => { errors.home = error.message; return []; }) : [],
  ]);
  const hiddenPhotos = new Set(hidden.photos);
  const inHidden = (folder) => folder && hidden.folders.some((gone) => folder === gone || folder.startsWith(`${gone}/`) || folder.startsWith(`${gone}\\`));
  const shown = [...kept, ...immich, ...home].filter((photo) => !hiddenPhotos.has(photo.id) && !inHidden(photo.folder));
  return {
    photos: shown.map((photo) => photo.id),
    memories: settings.memories === false ? [] : memoriesFor(shown),
    counts: { kept: kept.length, immich: immich.length, home: home.length, hidden: hidden.photos.length + hidden.folders.length },
    errors,
  };
}

// "Show my photos", "start the photo frame", "stop the photos".
export function photosCommand(said) {
  if (/^(?:show|open|start|play)(?: me)? (?:my |the |our )?(?:photos|pictures|photo frame|slide ?show)$|^(?:start|turn on) (?:the )?photo frame$/.test(said)) return { show: true };
  if (/^(?:stop|close|hide|turn off|end)(?: the)? (?:photos|pictures|photo frame|slide ?show)$/.test(said)) return { show: false };
  return null;
}
