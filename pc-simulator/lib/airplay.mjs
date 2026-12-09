// AirPlay: the Spot as a classic AirPlay (RAOP) speaker, for iPhones, iPads, Macs and anything else that sends AirPlay
// audio. The phone finds it through Bonjour (lib/mdns.mjs), talks RTSP to it on one TCP port, and sends the sound as
// encrypted ALAC over UDP. Here it is decrypted (AES with the key the phone sent, itself encrypted with the AirPort key
// in lib/airplay-key.mjs), decoded (lib/alac.mjs), put back in order, and handed to the page's music player as one
// endless WAV stream at /api/music/audio/!<n>, like Spotify's. The phone's song title, artist, cover, position and
// volume come along. Voice commands reach the phone through its remote-control service (DACP): "pause", "next song".
// What it doesn't do: AirPlay 2 (multi-room) and exact timing with the phone's own clock. Sound plays as it arrives,
// a little ahead of the phone's screen, which matters for video but not for music.
import { constants, createDecipheriv, createPrivateKey, privateDecrypt, privateEncrypt, randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import { readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { AIRPORT_KEY } from './airplay-key.mjs';
import { alacConfig, createAlac } from './alac.mjs';

const KEY = createPrivateKey(AIRPORT_KEY);
const RATE = 44_100, BYTES_PER_SECOND = RATE * 4;
const GAP_PACKETS = 40, GAP_MS = 400; // how long a missing packet is waited for before silence takes its place
const BACKLOG_BYTES = 2 * BYTES_PER_SECOND; // a page that stops reading: sound past two seconds is dropped, not stored

function wavHeader() {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(0xFFFFFFFF, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(BYTES_PER_SECOND, 28); h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(0xFFFFFFFF - 36, 40);
  return h;
}

/** The answer to an Apple-Challenge: the challenge, the address the phone reached, and the device id, signed with the key. */
export function challengeResponse(challenge, localAddress, deviceId) {
  const asked = Buffer.from(String(challenge || ''), 'base64');
  if (!asked.length || asked.length > 16) return '';
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(String(localAddress || ''));
  const address = v4 ? Buffer.from(v4[1].split('.').map(Number)) : Buffer.alloc(16);
  let message = Buffer.concat([asked, address, deviceId]);
  if (message.length < 32) message = Buffer.concat([message, Buffer.alloc(32 - message.length)]);
  return privateEncrypt({ key: KEY, padding: constants.RSA_PKCS1_PADDING }, message).toString('base64').replace(/=+$/, '');
}

/** The parts of an ANNOUNCE's SDP that matter: codec, its settings, the encrypted key and its IV. */
export function parseSdp(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const a = /^a=([\w-]+):\s*(.*)$/.exec(line.trim());
    if (a) out[a[1]] = a[2].trim();
  }
  const codec = /^\d+\s+(\S+)/.exec(out.rtpmap || '')?.[1] || '';
  return { codec, fmtp: out.fmtp || '' /* payload number first, as alacConfig reads it */, rsaaeskey: out.rsaaeskey || '', aesiv: out.aesiv || '', fpaeskey: out.fpaeskey || '' };
}

/** DMAP-tagged song details (title minm, artist asar, album asal, length astm in ms), from SET_PARAMETER. */
export function parseDmap(buf) {
  const out = {};
  const walk = (start, end) => {
    for (let at = start; at + 8 <= end;) {
      const tag = buf.toString('latin1', at, at + 4), length = buf.readUInt32BE(at + 4), data = at + 8;
      if (data + length > end) break;
      if (tag === 'mlit' || tag === 'mlcl') walk(data, data + length);
      else if (tag === 'astm' && length === 4) out.astm = buf.readUInt32BE(data);
      else if (['minm', 'asar', 'asal', 'asaa'].includes(tag)) out[tag] = buf.toString('utf8', data, data + length).slice(0, 200);
      at = data + length;
    }
  };
  walk(0, buf.length);
  return out;
}

/** Seconds since 1900 as NTP's 64 bits. */
function ntpNow() {
  const ms = Date.now(), b = Buffer.alloc(8);
  b.writeUInt32BE(Math.floor(ms / 1000) + 2_208_988_800, 0);
  b.writeUInt32BE(Math.floor(((ms % 1000) / 1000) * 0x1_0000_0000), 4);
  return b;
}
const before = (a, b) => ((a - b) & 0xffff) > 0x8000; // sequence a comes before b (they wrap at 65536)
const v4 = (address) => String(address || '').replace(/^::ffff:/, '');

/**
 * createAirplay({ dataDir, config, host, port, mdns, toPages, log, volume, lookupDacp }) gives
 * { apply, stop, now, listen, art, hold, control, release, port }.
 * toPages('airplay', { action: 'play', track, playing, position }) and { action: 'stop' } tell the page.
 */
export function createAirplay({ dataDir, config, host = '0.0.0.0', port: wanted = 5000, mdns = null, toPages, log = () => {}, volume = { set() {} }, lookupDacp = null }) {
  const idFile = join(dataDir, 'airplay-id');
  let deviceId;
  try { deviceId = Buffer.from(readFileSync(idFile, 'utf8').trim(), 'hex'); if (deviceId.length !== 6) throw new Error('bad'); }
  catch { deviceId = randomBytes(6); deviceId[0] = (deviceId[0] & 0xfe) | 0x02; try { writeFileSync(idFile, deviceId.toString('hex')); } catch { /* kept for this run */ } }
  const hexId = deviceId.toString('hex').toUpperCase();
  const settings = () => ({ on: config().airplay?.on !== false, name: String(config().spotify?.name || 'Jaxels').slice(0, 40) });

  let server = null, port = 0, current = null, listener = null, held = false, count = 0, announcedName = '';
  const art = new Map(); // track id -> { type, body }

  const service = () => ({
    instance: `${hexId}@${settings().name}`, type: '_raop._tcp', host: `jaxels-${hexId.toLowerCase()}`, port,
    txt: ['txtvers=1', 'ch=2', 'cn=0,1', 'da=true', 'et=0,1', 'ek=1', 'md=0,1,2', 'pw=false', 'sm=false', 'sr=44100', 'ss=16', 'sv=false',
      'tp=UDP', 'vn=65537', 'vs=105.1', 'am=JaxelsSpot', 'sf=0x4'],
  });

  // ---- what the page is told
  const positionMs = (s) => {
    const p = s?.progress;
    if (!p) return 0;
    return Math.max(0, ((p.curr - p.start) >>> 0) / RATE * 1000 + (s.playing && !held ? Date.now() - p.at : 0));
  };
  const tell = (s) => { if (s === current && s.track) toPages('airplay', { action: 'play', track: s.track, playing: s.playing && !held, position: positionMs(s) }); };
  function setTrack(s, details) {
    const title = details.title || s.track?.title || 'AirPlay', artist = details.artist ?? s.track?.artist ?? s.client;
    const changed = !s.track || title !== s.track.title || artist !== s.track.artist;
    const id = changed ? `!${++count}` : s.track.id;
    s.track = { id, title, artist, album: details.album ?? (changed ? '' : s.track.album), seconds: details.seconds ?? (changed ? 0 : s.track.seconds), source: 'airplay' };
    if (changed && s.pendingArt) { art.set(id, s.pendingArt); }
    if (art.size > 8) art.delete(art.keys().next().value);
    tell(s);
  }

  // ---- the sound
  function out(s, pcm) {
    if (s !== current) return;
    s.lastAudio = Date.now();
    if (!s.playing) { s.playing = true; if (s.progress) s.progress.at = Date.now(); tell(s); }
    if (!listener || held) return;
    if (listener.writableLength > BACKLOG_BYTES) return;
    listener.write(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  }
  function drain(s) {
    for (;;) {
      while (s.pending.has(s.expected)) { const pcm = s.pending.get(s.expected); s.pending.delete(s.expected); out(s, pcm); s.expected = (s.expected + 1) & 0xffff; }
      if (!s.pending.size) { s.gapSince = 0; return; }
      // A gap: ask the phone to send it again (and again every few packets while it lasts), and after a while play
      // silence in its place: when many packets wait behind it, or a moment passed (skipGap, on a timer).
      if (s.gapAt !== s.expected) { s.gapAt = s.expected; s.gapSince = Date.now(); s.gapAsks = 0; }
      if (s.pending.size > s.gapAsks * 8 && s.gapAsks < 4) {
        let last = s.expected, missing = 0;
        while (!s.pending.has(last) && missing < 64) { last = (last + 1) & 0xffff; missing++; }
        resend(s, s.expected, missing);
        s.gapAsks++;
      }
      if (s.pending.size < GAP_PACKETS) return;
      skip(s);
    }
  }
  function skip(s) { out(s, new Int16Array(s.frameLength * 2)); s.expected = (s.expected + 1) & 0xffff; }
  /** A gap older than GAP_MS is given up on, even when nothing more comes to push it out. */
  function skipGap(s) {
    if (!s.pending.size || !s.gapSince || Date.now() - s.gapSince < GAP_MS) return;
    while (s.pending.size && !s.pending.has(s.expected)) skip(s);
    drain(s);
  }
  function resend(s, first, n) {
    if (!s.remote.control || !s.udp.control) return;
    const b = Buffer.from([0x80, 0xd5, 0, 1, 0, 0, 0, 0]);
    b.writeUInt16BE(first, 4); b.writeUInt16BE(n, 6);
    s.udp.control.send(b, s.remote.control, s.remote.address, () => {});
  }
  function onAudio(s, packet) {
    if (packet.length < 12 || (packet[1] & 0x7f) !== 0x60 || !s.decode) return;
    const seq = packet.readUInt16BE(2);
    let payload = packet.subarray(12);
    if (s.key) {
      const whole = payload.length & ~15;
      if (whole) { const d = createDecipheriv('aes-128-cbc', s.key, s.iv); d.setAutoPadding(false); payload = Buffer.concat([d.update(payload.subarray(0, whole)), d.final(), payload.subarray(whole)]); }
    }
    let pcm;
    try { pcm = s.decode(payload); } catch (error) { if (!s.warned) { s.warned = true; log(`AirPlay · ${error.message}`); } pcm = new Int16Array(s.frameLength * 2); }
    if (s.expected < 0) s.expected = seq;
    if (before(seq, s.expected) || s.pending.has(seq)) return; // late, or already here
    s.pending.set(seq, pcm);
    drain(s);
  }

  // ---- a phone's session
  async function bind(s, onMessage) {
    const socket = dgram.createSocket(s.family);
    socket.on('message', onMessage); socket.on('error', () => {});
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(0, s.localHost, () => { socket.off('error', reject); resolve(); }); });
    // Room for a burst of packets (a phone fills the buffer at the start, and after a pause).
    try { socket.setRecvBufferSize(1 << 20); } catch { /* the system's own size */ }
    return socket;
  }
  async function setup(s, transport) {
    s.remote.control = Number(/control_port=(\d+)/.exec(transport)?.[1]) || 0;
    s.remote.timing = Number(/timing_port=(\d+)/.exec(transport)?.[1]) || 0;
    for (const socket of Object.values(s.udp)) try { socket.close(); } catch {}
    s.udp = {};
    s.udp.audio = await bind(s, (message) => onAudio(s, message));
    s.udp.control = await bind(s, (message) => { if ((message[1] & 0x7f) === 0x56 && message.length > 16) onAudio(s, message.subarray(4)); });
    s.udp.timing = await bind(s, (message, from) => {
      // The phone asks the time: the answer carries its own time back, and ours twice.
      if ((message[1] & 0x7f) !== 0x52 || message.length < 32) return;
      const reply = Buffer.concat([Buffer.from([0x80, 0xd3, 0, 7, 0, 0, 0, 0]), message.subarray(24, 32), ntpNow(), ntpNow()]);
      s.udp.timing.send(reply, from.port, from.address, () => {});
    });
    // And the Spot asks the phone's time now and then, as receivers do.
    clearInterval(s.timer);
    const ask = () => { if (s.remote.timing) s.udp.timing?.send(Buffer.concat([Buffer.from([0x80, 0xd2, 0, 7, 0, 0, 0, 0]), Buffer.alloc(16), ntpNow()]), s.remote.timing, s.remote.address, () => {}); };
    ask(); s.timer = setInterval(ask, 3000);
    clearInterval(s.gapTimer); s.gapTimer = setInterval(() => skipGap(s), 100);
    return `RTP/AVP/UDP;unicast;interleaved=0-1;mode=record;control_port=${s.udp.control.address().port};timing_port=${s.udp.timing.address().port};server_port=${s.udp.audio.address().port}`;
  }
  function end(s, why = '') {
    if (s.ended) return;
    s.ended = true;
    clearInterval(s.timer); clearInterval(s.gapTimer);
    for (const socket of Object.values(s.udp)) try { socket.close(); } catch {}
    try { s.socket.destroy(); } catch {}
    if (current === s) {
      current = null; held = false;
      toPages('airplay', { action: 'stop' });
      if (why) log(`AirPlay · ${why}`);
    }
  }

  function reply(s, cseq, status, extra = {}, body = '') {
    const text = { 200: 'OK', 400: 'Bad Request', 415: 'Unsupported Media Type', 453: 'Not Enough Bandwidth', 501: 'Not Implemented' }[status] || 'OK';
    const headers = { CSeq: cseq, Server: 'AirTunes/105.1', 'Audio-Jack-Status': 'connected; type=analog', ...extra };
    const content = Buffer.from(body);
    if (content.length) headers['Content-Length'] = content.length;
    s.socket.write(`RTSP/1.0 ${status} ${text}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
    if (content.length) s.socket.write(content);
  }

  async function handle(s, method, uri, headers, body) {
    const cseq = headers.cseq || '0', extra = {};
    if (headers['apple-challenge']) { const answer = challengeResponse(headers['apple-challenge'], s.socket.localAddress, deviceId); if (answer) extra['Apple-Response'] = answer; }
    if (headers['dacp-id'] && headers['active-remote']) s.dacp = { id: headers['dacp-id'], remote: headers['active-remote'] };
    if (headers['x-apple-client-name']) s.client = headers['x-apple-client-name'].slice(0, 60);
    switch (method) {
      case 'OPTIONS':
        return reply(s, cseq, 200, { ...extra, Public: 'ANNOUNCE, SETUP, RECORD, PAUSE, FLUSH, TEARDOWN, OPTIONS, GET_PARAMETER, SET_PARAMETER' });
      case 'ANNOUNCE': {
        const sdp = parseSdp(body.toString('utf8'));
        if (sdp.fpaeskey) return reply(s, cseq, 415, extra);
        try {
          if (/^AppleLossless$/i.test(sdp.codec)) { const c = alacConfig(sdp.fmtp); s.frameLength = c.frameLength; s.decode = createAlac(c); }
          else if (/^L16\b/i.test(sdp.codec)) { s.frameLength = 352; s.decode = (b) => { const pcm = new Int16Array(b.length >> 1); for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16BE(i * 2); return pcm; }; }
          else return reply(s, cseq, 415, extra);
          s.key = sdp.rsaaeskey ? privateDecrypt({ key: KEY, padding: constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(sdp.rsaaeskey, 'base64')) : null;
          s.iv = sdp.aesiv ? Buffer.from(sdp.aesiv, 'base64') : null;
          if (s.key && (s.key.length !== 16 || s.iv?.length !== 16)) throw new Error('bad key');
        } catch (error) { log(`AirPlay · ${error.message}`); return reply(s, cseq, 400, extra); }
        // The newest phone takes over, as on any AirPlay speaker.
        if (current && current !== s) end(current, 'another device took over');
        current = s; held = false;
        log(`AirPlay · ${s.client || 'a device'} connected`);
        return reply(s, cseq, 200, extra);
      }
      case 'SETUP': {
        if (s !== current) return reply(s, cseq, 453, extra);
        try { return reply(s, cseq, 200, { ...extra, Transport: await setup(s, headers.transport || ''), Session: '1' }); }
        catch (error) { log(`AirPlay · ${error.message}`); return reply(s, cseq, 453, extra); }
      }
      case 'RECORD': {
        const seq = /seq=(\d+)/.exec(headers['rtp-info'] || '')?.[1];
        if (seq !== undefined) s.expected = Number(seq) & 0xffff;
        if (!s.track) setTrack(s, { title: 'AirPlay', artist: s.client || '' });
        return reply(s, cseq, 200, { ...extra, 'Audio-Latency': '11025' });
      }
      case 'FLUSH': {
        // Pause, or a jump to another song or place: what is waiting is dropped, and the sound starts again later.
        s.pending.clear(); s.gapSince = 0;
        const seq = /seq=(\d+)/.exec(headers['rtp-info'] || '')?.[1];
        s.expected = seq === undefined ? -1 : Number(seq) & 0xffff;
        if (s.playing) {
          // The position stops where it was.
          if (s.progress) { s.progress.curr = (s.progress.curr + Math.round(((Date.now() - s.progress.at) / 1000) * RATE)) >>> 0; s.progress.at = Date.now(); }
          s.playing = false; tell(s);
        }
        return reply(s, cseq, 200, extra);
      }
      case 'SET_PARAMETER': {
        const type = String(headers['content-type'] || '');
        if (type.startsWith('text/parameters')) {
          const text = body.toString('utf8');
          const db = /volume:\s*(-?[\d.]+)/.exec(text)?.[1];
          if (db !== undefined) {
            const level = Number(db) <= -144 ? 0 : Math.round(Math.max(0, Math.min(100, ((Number(db) + 30) / 30) * 100)));
            s.volume = Number(db);
            volume.set(level);
          }
          const progress = /progress:\s*(\d+)\/(\d+)\/(\d+)/.exec(text);
          if (progress) {
            const [start, curr, last] = progress.slice(1).map(Number);
            s.progress = { start, curr, at: Date.now() };
            if (s.track) setTrack(s, { seconds: Math.round(((last - start) >>> 0) / RATE) });
          }
        } else if (type.startsWith('application/x-dmap-tagged')) {
          const d = parseDmap(body);
          setTrack(s, { title: d.minm || '', artist: d.asar || d.asaa || '', album: d.asal || '', ...(d.astm ? { seconds: Math.round(d.astm / 1000) } : {}) });
        } else if (type.startsWith('image/') && body.length && body.length < 4_000_000) {
          const picture = { type: type.split(';')[0], body: Buffer.from(body) };
          s.pendingArt = picture;
          if (s.track) { art.set(s.track.id, picture); tell(s); }
        }
        return reply(s, cseq, 200, extra);
      }
      case 'GET_PARAMETER':
        return reply(s, cseq, 200, { ...extra, 'Content-Type': 'text/parameters' }, /volume/.test(body.toString('utf8')) ? `volume: ${(s.volume ?? -15).toFixed(6)}\r\n` : '');
      case 'TEARDOWN':
        reply(s, cseq, 200, { ...extra, Connection: 'close' });
        return end(s, `${s.client || 'the device'} stopped`);
      case 'POST':
        return reply(s, cseq, uri === '/feedback' ? 200 : 501, extra);
      default:
        return reply(s, cseq, 501, extra);
    }
  }

  function onConnection(socket) {
    const s = { socket, family: socket.localAddress?.includes(':') && !socket.localAddress.startsWith('::ffff:') ? 'udp6' : 'udp4', localHost: v4(socket.localAddress),
      remote: { address: v4(socket.remoteAddress), control: 0, timing: 0 }, udp: {}, pending: new Map(), gapAt: -1, gapSince: 0, gapAsks: 0, expected: -1, frameLength: 352,
      decode: null, key: null, iv: null, track: null, playing: false, progress: null, client: '', dacp: null, chain: Promise.resolve() };
    let buffer = Buffer.alloc(0);
    socket.setNoDelay(true);
    socket.on('error', () => {});
    socket.on('close', () => end(s, s === current ? `${s.client || 'the device'} went away` : ''));
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > 8_000_000) { socket.destroy(); return; }
      for (;;) {
        const split = buffer.indexOf('\r\n\r\n');
        if (split < 0) return;
        const lines = buffer.toString('latin1', 0, split).split('\r\n'), headers = {};
        for (const line of lines.slice(1)) { const colon = line.indexOf(':'); if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim(); }
        const length = Number(headers['content-length']) || 0;
        if (buffer.length < split + 4 + length) return;
        const body = buffer.subarray(split + 4, split + 4 + length);
        buffer = buffer.subarray(split + 4 + length);
        const [method = '', uri = ''] = lines[0].split(' ');
        s.chain = s.chain.then(() => handle(s, method.toUpperCase(), uri, headers, Buffer.from(body))).catch((error) => log(`AirPlay · ${error.message}`));
      }
    });
  }

  // ---- the phone's remote control (DACP): "pause", "play", "next song" by voice.
  async function dacp(command) {
    const s = current;
    if (!s?.dacp) return false;
    try {
      s.dacpPort ||= lookupDacp ? await lookupDacp(s.dacp.id) : await mdns?.lookup(`iTunes_Ctrl_${s.dacp.id}._dacp._tcp.local`) || 0;
      if (!s.dacpPort) return false;
      const response = await fetch(`http://${s.remote.address}:${s.dacpPort}/ctrl-int/1/${command}`, { headers: { 'Active-Remote': s.dacp.remote }, signal: AbortSignal.timeout(3000) });
      return response.status < 300;
    } catch { return false; }
  }

  function start() {
    if (server) return;
    const attempt = (p, tries) => {
      server = net.createServer(onConnection);
      server.once('error', (error) => {
        server = null;
        if (error.code === 'EADDRINUSE' && tries > 0) return attempt(p + 1, tries - 1);
        log(`AirPlay · ${error.message}`);
      });
      server.listen(p, host, () => { port = server.address().port; announcedName = settings().name; mdns?.start(service()); });
    };
    attempt(wanted, 9);
  }
  function stop() {
    if (current) end(current);
    mdns?.stop();
    server?.close(); server = null; port = 0;
  }

  return {
    /** Starts, stops or renames to match the settings. */
    apply() {
      const want = settings();
      if (!want.on) { if (server) stop(); return; }
      if (!server) return start();
      if (port && want.name !== announcedName) { announcedName = want.name; mdns?.update(service()); }
    },
    stop,
    get port() { return port; },
    get id() { return hexId; },
    /** What is playing through AirPlay, or null. */
    now: () => (current?.track ? { track: current.track, playing: current.playing && !held, position: positionMs(current) } : null),
    /** The page's player asks for the sound: from now on it goes there (an earlier listener is let go). */
    listen(request, response, headers) {
      if (!current) { response.writeHead(404, headers); return response.end(); }
      if (listener && listener !== response) listener.end();
      listener = response;
      response.writeHead(200, { ...headers, 'content-type': 'audio/wav' });
      response.write(wavHeader());
      response.on('close', () => { if (listener === response) listener = null; });
    },
    /** The song's cover, as the phone sent it. */
    art(id, response, headers) {
      const picture = art.get(id);
      if (!picture) { response.writeHead(404, headers); return response.end(); }
      response.writeHead(200, { ...headers, 'content-type': picture.type, 'content-length': picture.body.length });
      response.end(picture.body);
    },
    /** "Pause" and "resume" by voice: the phone is asked to pause or play; meanwhile its sound is held back here. */
    async hold(on) {
      held = Boolean(on);
      if (current) tell(current);
      return dacp(held ? 'pause' : 'play');
    },
    /** "Next song", "previous song" by voice, through the phone. False when the phone can't be reached. */
    control(action) {
      const command = { next: 'nextitem', previous: 'previtem', pause: 'pause', play: 'play' }[action];
      return command ? dacp(command) : Promise.resolve(false);
    },
    /** "Stop", or something else played by voice: the phone is asked to pause, and the session ends. */
    async release() {
      const s = current;
      if (!s) return;
      await dacp('pause');
      end(s, 'stopped here');
    },
  };
}
