// The photo frame (public/photos.mjs): when the Spot sits idle, photos fade one into the next with the time over them.
// Photos come from the phone (Settings, Photo frame: each is made 720 pixels across on the phone, then kept here, in the
// data folder, never sent anywhere) or from an Immich album (its address, an API key and the album's id), or from both.
// Settings `photos`: { on, after (minutes idle), every (seconds a photo), clock, immich: { url, key, album } }.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const MAX_PHOTOS = 300, MAX_BYTES = 900_000;
const TIMEOUT_MS = 12_000, KEEP_MS = 10 * 60_000;

/** Photos kept in the data folder: list, read, save and remove, by id (16 hex digits). */
export function createPhotoStore(dataDir) {
  const dir = join(dataDir, 'photos');
  mkdirSync(dir, { recursive: true });
  const file = (id) => (/^[a-f0-9]{16}$/.test(id) ? join(dir, `${id}.jpg`) : null);
  return {
    list() {
      return readdirSync(dir).filter((name) => /^[a-f0-9]{16}\.jpg$/.test(name))
        .map((name) => ({ id: name.slice(0, 16), at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => a.at - b.at).map((photo) => photo.id);
    },
    read(id) { const path = file(id); try { return path ? readFileSync(path) : null; } catch { return null; } },
    save(data) {
      if (!Buffer.isBuffer(data) || data.length < 200 || data.length > MAX_BYTES) throw new Error('A photo must be a JPEG under 900 KB.');
      if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error('Only JPEG photos can be kept.');
      if (this.list().length >= MAX_PHOTOS) throw new Error(`The Spot keeps up to ${MAX_PHOTOS} photos. Remove some first.`);
      const id = randomBytes(8).toString('hex');
      writeFileSync(file(id), data);
      return id;
    },
    remove(id) { const path = file(id); if (path) rmSync(path, { force: true }); },
    clear() { for (const id of this.list()) this.remove(id); },
  };
}

// Immich (immich.app): the album's photos (not videos), and one photo at the "preview" size (about 1440 pixels).
let albumKept = { key: '', at: 0, ids: [] };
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
export const immichReady = (immich) => Boolean(immich?.url && immich?.key && immich?.album);
export async function immichPhotos(immich, signal) {
  const key = `${immichBase(immich)}|${immich.album}|${String(immich.key).slice(-6)}`;
  if (albumKept.key === key && Date.now() - albumKept.at < KEEP_MS) return albumKept.ids;
  const album = await (await immichFetch(immich, `albums/${encodeURIComponent(immich.album)}`, signal)).json();
  const ids = (album.assets || []).filter((asset) => asset.type === 'IMAGE' && /^[a-f0-9-]{36}$/i.test(asset.id)).map((asset) => asset.id).slice(0, 2000);
  albumKept = { key, at: Date.now(), ids };
  return ids;
}
export async function immichPhoto(immich, id, signal) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  const response = await immichFetch(immich, `assets/${id}/thumbnail?size=preview`, signal);
  return { type: response.headers.get('content-type') || 'image/jpeg', body: Buffer.from(await response.arrayBuffer()) };
}

/** Every photo the frame can show, as ids: "k-<id>" for kept ones, "i-<id>" for Immich's. */
export async function framePhotos(store, config, signal) {
  const kept = store.list().map((id) => `k-${id}`);
  const immich = immichReady(config.photos?.immich) ? (await immichPhotos(config.photos.immich, signal).catch(() => [])).map((id) => `i-${id}`) : [];
  return [...kept, ...immich];
}

// "Show my photos", "start the photo frame", "stop the photos".
export function photosCommand(said) {
  if (/^(?:show|open|start|play)(?: me)? (?:my |the |our )?(?:photos|pictures|photo frame|slide ?show)$|^(?:start|turn on) (?:the )?photo frame$/.test(said)) return { show: true };
  if (/^(?:stop|close|hide|turn off|end)(?: the)? (?:photos|pictures|photo frame|slide ?show)$/.test(said)) return { show: false };
  return null;
}
