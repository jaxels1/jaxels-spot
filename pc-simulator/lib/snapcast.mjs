// Snapcast: the Spot as one more speaker of a Snapcast server (snapserver), playing in step with the other rooms.
// It speaks Snapcast's binary protocol over TCP (port 1704): Hello, then the server's settings (buffer, latency,
// volume, mute) and its codec header, then the sound in chunks stamped with the server's clock. The two clocks are
// compared every second (Time messages, as snapclient does: half the difference of the two one-way delays, the median
// of the last ones), so each chunk can be played at its stamp plus the server's buffer, on this Spot's own clock.
// Codecs: FLAC (the server's default; lib/flac.mjs) and PCM. Opus and Ogg are not here: such a stream says so.
// The page plays the decoded chunks at their times (public/snapcast.mjs), through the music player.
// With no server set, it looks for one with Bonjour (_snapcast._tcp).
import dgram from 'node:dgram';
import net from 'node:net';
import { createFlacDecoder } from './flac.mjs';
import { parsePacket } from './mdns.mjs';

export const TYPE = { codecHeader: 1, wireChunk: 2, serverSettings: 3, time: 4, hello: 5, clientInfo: 7, error: 8 };
const now = () => performance.timeOrigin + performance.now(); // this Spot's clock, in ms (does not jump)
const stamp = (ms) => [Math.floor(ms / 1000), Math.round((ms - Math.floor(ms / 1000) * 1000) * 1000)];

/** One message: the 26-byte base (little-endian) and its body. */
export function encode(type, body = Buffer.alloc(0), { id = 0, refersTo = 0, sent = now(), received = [0, 0] } = {}) {
  const head = Buffer.alloc(26), [sec, usec] = Array.isArray(sent) ? sent : stamp(sent);
  head.writeUInt16LE(type, 0); head.writeUInt16LE(id, 2); head.writeUInt16LE(refersTo, 4);
  head.writeInt32LE(sec, 6); head.writeInt32LE(usec, 10); head.writeInt32LE(received[0], 14); head.writeInt32LE(received[1], 18);
  head.writeUInt32LE(body.length, 22);
  return Buffer.concat([head, body]);
}
const json = (value) => { const text = Buffer.from(JSON.stringify(value)), size = Buffer.alloc(4); size.writeUInt32LE(text.length); return Buffer.concat([size, text]); };
const ms = (sec, usec) => sec * 1000 + usec / 1000;

/** The messages whole in buffer: [{ type, id, refersTo, sent, received, body }], and what is left over. */
export function decode(buffer) {
  const messages = [];
  let at = 0;
  while (buffer.length - at >= 26) {
    const size = buffer.readUInt32LE(at + 22);
    if (size > 8 << 20) throw new Error('a Snapcast message too big to be real');
    if (buffer.length - at < 26 + size) break;
    messages.push({ type: buffer.readUInt16LE(at), id: buffer.readUInt16LE(at + 2), refersTo: buffer.readUInt16LE(at + 4),
      sent: ms(buffer.readInt32LE(at + 6), buffer.readInt32LE(at + 10)), received: ms(buffer.readInt32LE(at + 14), buffer.readInt32LE(at + 18)),
      body: buffer.subarray(at + 26, at + 26 + size) });
    at += 26 + size;
  }
  return { messages, rest: buffer.subarray(at) };
}

/** A RIFF WAVE header's format: { rate, channels, bits }. */
export function wavInfo(header) {
  let at = 12;
  while (at + 8 <= header.length) {
    const id = header.toString('ascii', at, at + 4), size = header.readUInt32LE(at + 4);
    if (id === 'fmt ') return { channels: header.readUInt16LE(at + 10), rate: header.readUInt32LE(at + 12), bits: header.readUInt16LE(at + 22) };
    at += 8 + size + (size & 1);
  }
  throw new Error('a PCM header without its format');
}

function pcmDecoder(info) {
  return {
    info,
    decode(chunk) {
      const width = info.bits / 8, frames = Math.floor(chunk.length / width / info.channels), samples = new Int16Array(frames * info.channels);
      for (let i = 0; i < samples.length; i++) {
        const at = i * width;
        samples[i] = width === 2 ? chunk.readInt16LE(at) : width === 3 ? chunk.readIntLE(at, 3) >> 8 : width === 4 ? chunk.readInt32LE(at) >> 16 : (chunk[at] - 128) << 8;
      }
      return { samples, frames, channels: info.channels, rate: info.rate };
    },
  };
}

/** Snapcast servers on this network, by Bonjour: [{ name, host, port }] (a second or so). */
export function findSnapservers({ wait = 1500 } = {}) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true }), found = new Map();
    const query = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
      ...['_snapcast', '_tcp', 'local'].map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])), Buffer.from([0, 0, 12, 0, 1])]);
    socket.on('message', (packet, from) => {
      try {
        const { records } = parsePacket(packet);
        for (const srv of records.filter((r) => r.type === 33 && r.name.includes('._snapcast._tcp.'))) {
          const address = records.find((r) => r.type === 1 && r.name === srv.target)?.address || from.address;
          found.set(`${address}:${srv.port}`, { name: srv.name.split('._snapcast')[0], host: address, port: srv.port });
        }
      } catch { /* not ours */ }
    });
    socket.on('error', () => { try { socket.close(); } catch {} resolve([...found.values()]); });
    socket.bind(0, () => { try { socket.send(query, 5353, '224.0.0.251'); } catch {} });
    setTimeout(() => { try { socket.close(); } catch {} resolve([...found.values()]); }, wait);
  });
}

/**
 * createSnapcast({ config, name, id, version, onChunk, onState, log }) gives { apply, stop, state, hold }.
 * config() is settings.snapcast ({ on, server: 'host' or 'host:port' or '' to look for one }). onChunk({ at, rate,
 * channels, samples }) gets each decoded chunk with the time (this Spot's clock, ms) its first sample should be heard.
 * onState(state) hears of a change: connected, playing, volume, muted, codec, error.
 */
export function createSnapcast({ config, name = 'jaxels', id = 'jaxels', version = '0', onChunk = () => {}, onState = () => {}, log = () => {}, find = findSnapservers }) {
  let socket = null, wanted = '', retry = 0, timer = 0, buffer = Buffer.alloc(0), decoder = null, settings = { bufferMs: 1000, latency: 0, volume: 100, muted: false };
  let generation = 0, diffs = [], diff = 0, nextId = 1, held = false, lastSound = 0, lastChunk = 0, quietTimer = 0;
  const state = { connected: false, server: '', playing: false, codec: '', error: '', volume: 100, muted: false };
  const tell = () => onState({ ...state });
  const set = (changes) => { let changed = false; for (const [k, v] of Object.entries(changes)) if (state[k] !== v) { state[k] = v; changed = true; } if (changed) tell(); };

  function send(type, body, extra) { if (socket && !socket.destroyed) socket.write(encode(type, body, { id: nextId++ & 0xffff, ...extra })); }
  function hello() {
    send(TYPE.hello, json({ Arch: process.arch, ClientName: 'jaxels', HostName: name, ID: id, Instance: 1, MAC: id, OS: 'Android', SnapStreamProtocolVersion: 2, Version: version }));
  }
  function sync() { send(TYPE.time, Buffer.alloc(8)); }

  function message({ type, sent, received, body }) {
    if (type === TYPE.serverSettings) {
      const value = JSON.parse(body.subarray(4, 4 + body.readUInt32LE(0)).toString('utf8'));
      settings = { ...settings, ...value };
      set({ volume: Number(settings.volume ?? 100), muted: Boolean(settings.muted) });
    } else if (type === TYPE.codecHeader) {
      const codecLength = body.readUInt32LE(0), codec = body.toString('utf8', 4, 4 + codecLength);
      const size = body.readUInt32LE(4 + codecLength), payload = body.subarray(8 + codecLength, 8 + codecLength + size);
      try {
        decoder = codec === 'flac' ? createFlacDecoder(payload) : codec === 'pcm' ? pcmDecoder(wavInfo(payload)) : null;
        set({ codec, error: decoder ? '' : `The server sends ${codec}; set its stream to flac or pcm (codec=flac).` });
        if (decoder) log(`Snapcast · ${codec}, ${decoder.info.rate} Hz, ${decoder.info.channels} channel${decoder.info.channels === 1 ? '' : 's'}`);
      } catch (error) { decoder = null; set({ codec, error: error.message }); }
    } else if (type === TYPE.time) {
      // latency = server received - client sent (c2s); received - sent here = client received - server sent (s2c).
      const c2s = ms(body.readInt32LE(0), body.readInt32LE(4)), s2c = received - sent;
      diffs.push((c2s - s2c) / 2); if (diffs.length > 50) diffs.shift();
      const sorted = [...diffs].sort((a, b) => a - b); diff = sorted[Math.floor(sorted.length / 2)];
    } else if (type === TYPE.wireChunk) {
      if (!decoder || !diffs.length) return;
      const start = ms(body.readInt32LE(0), body.readInt32LE(4)), size = body.readUInt32LE(8);
      const out = decoder.decode(body.subarray(12, 12 + size));
      if (!out.frames) return;
      lastChunk = now();
      let loud = false;
      for (let i = 0; i < out.samples.length; i += 7) if (Math.abs(out.samples[i]) > 8) { loud = true; break; }
      if (loud) lastSound = lastChunk;
      if (held) return;
      // Heard at the server's time start + buffer - latency, which is that minus diff on this clock.
      if (!state.playing && loud) set({ playing: true });
      if (state.playing) onChunk({ at: start + settings.bufferMs - settings.latency - diff, rate: out.rate, channels: out.channels, samples: out.samples });
    } else if (type === TYPE.error) {
      set({ error: body.length > 8 ? body.toString('utf8', 8, 8 + body.readUInt32LE(4)) : 'The server refused this speaker.' });
    }
  }

  function close() {
    clearTimeout(retry); clearInterval(timer); clearInterval(quietTimer);
    if (socket) { socket.removeAllListeners(); socket.on('error', () => {}); socket.destroy(); socket = null; }
    buffer = Buffer.alloc(0); decoder = null; diffs = [];
  }

  async function connect() {
    const mine = generation, want = config() || {};
    if (!want.on) return;
    let host = '', port = 1704;
    if (want.server) { const [h, p] = String(want.server).split(':'); host = h; port = Number(p) || 1704; }
    else { const [first] = await find(); if (first) ({ host, port } = first); }
    if (mine !== generation) return; // the settings changed while it looked
    if (!host) { set({ connected: false, error: 'No Snapcast server found on this network.' }); clearTimeout(retry); retry = setTimeout(connect, 30_000); return; }
    const attempt = net.connect({ host, port });
    socket = attempt;
    attempt.setNoDelay(true);
    attempt.on('connect', () => {
      set({ connected: true, server: `${host}:${port}`, error: '' });
      log(`Snapcast · connected to ${host}:${port}`);
      hello();
      // Fast clock comparisons first, then one a second.
      let quick = 0;
      timer = setInterval(() => { sync(); if (++quick === 20) { clearInterval(timer); timer = setInterval(sync, 1000); } }, 50);
      quietTimer = setInterval(() => {
        // Stopped: no chunks for 3 s, or only silence for 10 s.
        if (state.playing && (now() - lastChunk > 3000 || now() - lastSound > 10_000)) set({ playing: false });
        // A pause or stop here lasts until the server's own stream goes quiet: the next thing it plays is heard again.
        if (held && (now() - lastChunk > 3000 || now() - lastSound > 10_000)) held = false;
      }, 1000);
    });
    attempt.on('data', (data) => {
      const at = now();
      buffer = buffer.length ? Buffer.concat([buffer, data]) : data;
      let result;
      try { result = decode(buffer); } catch (error) { attempt.destroy(error); return; }
      buffer = Buffer.from(result.rest);
      for (const m of result.messages) {
        m.received = at;
        try { message(m); } catch (error) { log(`Snapcast · ${error.message}`); }
      }
    });
    const lost = (error) => {
      if (socket !== attempt) return;
      close();
      set({ connected: false, playing: false, error: error?.message ? `Snapcast server: ${error.message}` : state.error });
      retry = setTimeout(connect, 5000);
    };
    attempt.on('error', lost); attempt.on('close', () => lost());
  }

  const key = () => JSON.stringify({ on: Boolean(config()?.on), server: config()?.server || '' });
  return {
    apply() {
      if (key() === wanted) return;
      wanted = key(); generation++; close();
      set({ connected: false, playing: false, server: '', error: '' });
      if (config()?.on) void connect();
    },
    stop() { wanted = ''; generation++; close(); },
    /** clockDiff: the server's clock less this Spot's, in ms (for Settings and the checks). */
    state: () => ({ ...state, clockDiff: Math.round(diff * 10) / 10 }),
    /** "Pause": the sound stops here (the server cannot be paused by one speaker); "resume" picks it up live. */
    hold(on) { held = Boolean(on); },
    get diff() { return diff; },
  };
}
