// Calls (settings `calls`): the Spot is a SIP phone. It signs in to your phone system (FreePBX, Asterisk, a SIP
// provider, Home Assistant's own) and calls or is called like a desk phone, and it calls other jaxels on the Wi-Fi
// directly, with no phone system at all ("call the kitchen"). The sound is G.711 (PCMU or PCMA, 8 kHz) over RTP.
//   - Incoming calls ring on the Spot; a tap or "answer" picks up, "hang up" ends it.
//   - Drop In: another jaxels of the same household (both have the same household key in Settings) may connect at once,
//     after a chime, when Drop In is on. Calls from other devices on the Wi-Fi ring like any call.
//   - The help call ("call for help") rings the help contacts one after another until one answers.
// One call at a time. The microphone reaches the call as 16 kHz PCM (micPcm); the far side's voice comes back as 16 kHz
// PCM in 100 ms pieces (onEvent 'sound'). Nothing is recorded.
import dgram from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const md5 = (text) => createHash('md5').update(text).digest('hex');
const token = (bytes = 6) => randomBytes(bytes).toString('hex');
const COMPACT = { v: 'via', f: 'from', t: 'to', i: 'call-id', m: 'contact', l: 'content-length', c: 'content-type', k: 'supported' };
const RING_MS = 45_000, HELP_RING_MS = 25_000;

// ---- G.711 -------------------------------------------------------------------------------------------------------
export function mulawEncode(sample) {
  const sign = sample < 0 ? 0x80 : 0; let s = Math.min(32635, Math.abs(sample)) + 132, exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; exponent--, mask >>= 1);
  return ~(sign | (exponent << 4) | ((s >> (exponent + 3)) & 0x0f)) & 0xff;
}
export function mulawDecode(byte) {
  byte = ~byte & 0xff; const sign = byte & 0x80, exponent = (byte >> 4) & 7, mantissa = byte & 0x0f;
  const s = (((mantissa << 3) + 132) << exponent) - 132; return sign ? -s : s;
}
export function alawEncode(sample) {
  const sign = sample >= 0 ? 0x80 : 0; let s = Math.min(32767, Math.abs(sample)) >> 3, out;
  if (s < 32) out = s >> 1; else { let exponent = 1; for (let v = s >> 5; v > 1; v >>= 1) exponent++; out = (exponent << 4) | ((s >> exponent) & 0x0f); }
  return (out | sign) ^ 0x55;
}
export function alawDecode(byte) {
  byte ^= 0x55; const sign = byte & 0x80, exponent = (byte >> 4) & 7, mantissa = byte & 0x0f;
  let s = exponent ? ((mantissa << 4) + 0x108) << (exponent - 1) : (mantissa << 4) + 8; return sign ? s : -s;
}

// ---- SIP messages ---------------------------------------------------------------------------------------------------
export function parseSip(text) {
  const split = text.indexOf('\r\n\r\n'), head = (split < 0 ? text : text.slice(0, split)).split('\r\n'), body = split < 0 ? '' : text.slice(split + 4);
  const start = head.shift() || '', headers = {};
  for (const line of head) {
    const colon = line.indexOf(':'); if (colon < 1) continue;
    let name = line.slice(0, colon).trim().toLowerCase(); name = COMPACT[name] || name;
    (headers[name] ||= []).push(line.slice(colon + 1).trim());
  }
  const response = /^SIP\/2\.0 (\d{3}) ?(.*)$/.exec(start), request = /^([A-Z]+) (\S+) SIP\/2\.0$/.exec(start);
  return { status: response ? Number(response[1]) : 0, reason: response?.[2] || '', method: request?.[1] || '', uri: request?.[2] || '',
    headers, body, get: (name) => headers[name]?.[0] || '' };
}
const tagOf = (value) => /;tag=([^;>\s]+)/.exec(value)?.[1] || '';
const uriOf = (value) => /<([^>]+)>/.exec(value)?.[1] || value.split(';')[0].trim();
const userOf = (value) => /sip:([^@;>]+)@/.exec(value)?.[1] || '';
const nameOf = (value) => /^\s*"([^"]*)"/.exec(value)?.[1] || /^\s*([^<"]+?)\s*</.exec(value)?.[1] || userOf(value);
const cseqOf = (message) => { const [n, method] = message.get('cseq').split(/\s+/); return { n: Number(n) || 0, method: method || '' }; };

/** Digest login (RFC 2617/8760, MD5) for a 401/407 challenge. */
export function digest(challenge, { user, key, method, uri }) {
  const field = (name) => new RegExp(`${name}="?([^",]+)"?`, 'i').exec(challenge)?.[1] || '';
  const realm = field('realm'), nonce = field('nonce'), opaque = field('opaque'), qop = /qop="?[^"]*\bauth\b/i.test(challenge) ? 'auth' : '';
  const ha1 = md5(`${user}:${realm}:${key}`), ha2 = md5(`${method}:${uri}`), cnonce = token(8), nc = '00000001';
  const response = qop ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`);
  return `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}", algorithm=MD5`
    + (qop ? `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"` : '') + (opaque ? `, opaque="${opaque}"` : '');
}

export function sdpOffer(ip, port, session = Date.now()) {
  return ['v=0', `o=jaxels ${session} ${session} IN IP4 ${ip}`, 's=jaxels', `c=IN IP4 ${ip}`, 't=0 0', `m=audio ${port} RTP/AVP 0 8 101`,
    'a=rtpmap:0 PCMU/8000', 'a=rtpmap:8 PCMA/8000', 'a=rtpmap:101 telephone-event/8000', 'a=fmtp:101 0-15', 'a=ptime:20', 'a=sendrecv', ''].join('\r\n');
}
export function sdpAnswerFor(offer) {
  const ip = /^c=IN IP4 (\S+)/m.exec(offer)?.[1], media = /^m=audio (\d+) RTP\/AVP ([\d ]+)/m.exec(offer);
  if (!ip || !media) return null;
  const codec = media[2].split(' ').map(Number).find((pt) => pt === 0 || pt === 8);
  return codec === undefined ? null : { ip, port: Number(media[1]), codec };
}

// ---- the phone ------------------------------------------------------------------------------------------------------
/**
 * config(): settings.calls; address(): this device's Wi-Fi address; onEvent(type, data): 'call' (state changes) and
 * 'sound' ({ pcm: base64 16 kHz }); devices(): other jaxels on the Wi-Fi, [{ name, address }].
 */
export function createSip({ port = 5060, config, address, name = () => 'Jaxels', onEvent = () => {}, devices = async () => [], log = () => {} }) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
  let started = false, registration = null, regTimer = 0, cseq = 1, call = null, helpQueue = [];
  const pending = new Map(); // branch -> { resolve, timer } for requests we sent
  const account = () => config()?.sip || {};
  const server = () => { const [host, p] = String(account().server || '').trim().split(':'); return host ? { host, port: Number(p) || 5060 } : null; };
  const ip = () => address() || '127.0.0.1';
  const me = () => `sip:${account().user || 'jaxels'}@${server()?.host || ip()}`;
  const contact = () => `<sip:${account().user || 'jaxels'}@${ip()}:${port}>`;
  const household = () => String(config()?.household?.key || '');
  const proof = (callId) => createHmac('sha256', household()).update(callId).digest('hex').slice(0, 32);
  const trusted = (message) => {
    if (!household()) return false;
    const given = Buffer.from(message.get('x-jaxels-household')), want = Buffer.from(proof(message.get('call-id')));
    return given.length === want.length && timingSafeEqual(given, want);
  };

  function send(text, to) { socket.send(Buffer.from(text), to.port, to.host); }
  function request(method, uri, to, extra, body = '', { tries = 5 } = {}) {
    const branch = `z9hG4bK${token()}`;
    const headers = [`${method} ${uri} SIP/2.0`, `Via: SIP/2.0/UDP ${ip()}:${port};branch=${branch};rport`, 'Max-Forwards: 70', ...extra,
      `User-Agent: jaxels/${process.env.JAXELS_VERSION || 'dev'}`, ...(body ? ['Content-Type: application/sdp'] : []), `Content-Length: ${Buffer.byteLength(body)}`, '', body];
    const text = headers.join('\r\n');
    return new Promise((resolve) => {
      let n = 0;
      const again = () => {
        if (n++ >= tries) { pending.delete(branch); return resolve(null); }
        send(text, to);
        pending.get(branch).timer = setTimeout(again, Math.min(4000, 500 * 2 ** (n - 1)));
      };
      pending.set(branch, { resolve: (message) => { if (message.status >= 200 || method !== 'INVITE') { clearTimeout(pending.get(branch)?.timer); pending.delete(branch); resolve(message); } else clearTimeout(pending.get(branch)?.timer); }, timer: 0 });
      again();
    });
  }
  function respond(message, status, reason, extra = [], body = '', from) {
    const to = message.get('to');
    const text = [`SIP/2.0 ${status} ${reason}`, ...message.headers.via.map((v) => `Via: ${v}`), `From: ${message.get('from')}`,
      `To: ${to}${status > 100 && !tagOf(to) ? `;tag=${call?.callId === message.get('call-id') ? call.localTag : token(4)}` : ''}`,
      `Call-ID: ${message.get('call-id')}`, `CSeq: ${message.get('cseq')}`, ...extra, `User-Agent: jaxels/${process.env.JAXELS_VERSION || 'dev'}`,
      ...(body ? ['Content-Type: application/sdp'] : []), `Content-Length: ${Buffer.byteLength(body)}`, '', body].join('\r\n');
    send(text, from);
    return text;
  }

  // ---- registration ----
  async function register(expires = 300) {
    clearTimeout(regTimer);
    const at = server(), { user, key } = account();
    if (!at || !user || !config()?.on) { registration = null; return; }
    const callId = registration?.callId || `${token(8)}@jaxels`, fromTag = registration?.fromTag || token(4);
    const base = [`From: <${me()}>;tag=${fromTag}`, `To: <${me()}>`, `Call-ID: ${callId}`, `Contact: ${contact()};expires=${expires}`, `Expires: ${expires}`];
    let answer = await request('REGISTER', `sip:${at.host}`, at, [...base, `CSeq: ${cseq++} REGISTER`]);
    if (answer?.status === 401 || answer?.status === 407) {
      const header = answer.status === 401 ? 'Authorization' : 'Proxy-Authorization';
      const auth = digest(answer.get(answer.status === 401 ? 'www-authenticate' : 'proxy-authenticate'), { user, key, method: 'REGISTER', uri: `sip:${at.host}` });
      answer = await request('REGISTER', `sip:${at.host}`, at, [...base, `CSeq: ${cseq++} REGISTER`, `${header}: ${auth}`]);
    }
    const ok = answer?.status === 200, resolved = await lookup(at.host, { family: 4 }).catch(() => null);
    registration = { callId, fromTag, ok, at: Date.now(), ip: resolved?.address || at.host, error: ok ? '' : answer ? `${answer.status} ${answer.reason}` : 'no answer' };
    log(ok ? `Calls · signed in to ${at.host}` : `Calls · could not sign in to ${at.host}: ${registration.error}`);
    onEvent('call', state());
    if (expires) regTimer = setTimeout(() => void register(expires), (ok ? expires * 800 : 60_000));
  }

  // ---- RTP ----
  async function openRtp() {
    const rtp = dgram.createSocket('udp4');
    await new Promise((resolve, reject) => { rtp.once('error', reject); rtp.bind(0, '0.0.0.0', resolve); });
    return rtp;
  }
  function startMedia() {
    if (!call || call.media) return;
    const { rtp, remote } = call, encode = remote.codec === 8 ? alawEncode : mulawEncode, decode = remote.codec === 8 ? alawDecode : mulawDecode;
    let seq = Math.floor(Math.random() * 65535), stamp = Math.floor(Math.random() * 2 ** 31), heard = [], heardCount = 0;
    const ssrc = randomBytes(4).readUInt32BE(0);
    call.mic = []; // 8 kHz samples waiting to be sent
    rtp.on('message', (packet) => {
      if (packet.length < 12 || (packet[1] & 0x7f) !== remote.codec) return;
      const offset = 12 + (packet[0] & 0x0f) * 4;
      for (let i = offset; i < packet.length; i++) { const s = decode(packet[i]); heard.push(s, s); } // 8 -> 16 kHz
      heardCount += packet.length - offset;
      if (heard.length >= 1600) { // 100 ms
        const pcm = Buffer.alloc(heard.length * 2);
        heard.forEach((s, i) => pcm.writeInt16LE(Math.max(-32768, Math.min(32767, s)), i * 2));
        heard = []; onEvent('sound', { pcm: pcm.toString('base64') });
      }
    });
    call.media = setInterval(() => {
      const frame = Buffer.alloc(172);
      frame[0] = 0x80; frame[1] = remote.codec; frame.writeUInt16BE(seq = (seq + 1) & 0xffff, 2); frame.writeUInt32BE(stamp = (stamp + 160) >>> 0, 4); frame.writeUInt32BE(ssrc, 8);
      const samples = call.mic.splice(0, 160);
      for (let i = 0; i < 160; i++) frame[12 + i] = encode(call.muted ? 0 : samples[i] || 0);
      rtp.send(frame, remote.port, remote.ip);
      if (call.mic.length > 4000) call.mic.splice(0, call.mic.length - 1600); // never more than 0.2 s behind
    }, 20);
    call.heard = () => heardCount;
  }

  // ---- calls ----
  function state() {
    return { signedIn: Boolean(registration?.ok), server: server()?.host || '', error: registration?.error || '',
      call: call && { id: call.id, state: call.state, who: call.who, direction: call.direction, dropIn: call.dropIn, help: call.help, since: call.since, muted: Boolean(call.muted) } };
  }
  function end(reason) {
    if (!call) return;
    clearInterval(call.media); clearTimeout(call.timer); clearTimeout(call.resend);
    try { call.rtp?.close(); } catch {}
    log(`Calls · ${call.who}: ${reason}`);
    const was = call; call = null;
    onEvent('call', { ...state(), ended: reason, who: was.who });
    if (was.help && reason !== 'hung up' && reason !== 'ended by them' && helpQueue.length) void dial(helpQueue.shift(), { help: true });
  }
  async function target(said) {
    const contacts = config()?.contacts || [], word = String(said || '').trim().toLowerCase();
    const known = contacts.find((c) => c.name.toLowerCase() === word);
    if (known) return { who: known.name, to: known.to };
    const device = (await devices().catch(() => [])).find((d) => d.name.toLowerCase() === word || d.name.toLowerCase() === `the ${word}` || `the ${d.name.toLowerCase()}` === word);
    if (device) return { who: device.name, to: `sip:jaxels@${device.address}:${device.sip || 5060}`, device: true };
    if (/^[+\d][\d\s-]{2,}$/.test(word)) return { who: word, to: word.replace(/[\s-]/g, '') };
    if (/^sip:/.test(word)) return { who: word, to: word };
    return null;
  }
  async function dial(said, { help = false, dropIn = false } = {}) {
    if (call) return { error: 'There is a call already.' };
    const found = typeof said === 'object' ? said : await target(said);
    if (!found) return { error: `I don't know who "${said}" is. Add them to the contacts in Settings.` };
    const at = server();
    const uri = /^sip:/.test(found.to) ? found.to : at ? `sip:${found.to}@${at.host}` : null;
    if (!uri) return { error: 'Calls to numbers need a phone system: add one in Settings, Calls.' };
    const hostPort = /@([^:;>]+)(?::(\d+))?/.exec(uri), to = found.device || !at ? { host: hostPort?.[1], port: Number(hostPort?.[2]) || 5060 } : at;
    const rtp = await openRtp();
    call = { id: token(4), callId: `${token(8)}@jaxels`, localTag: token(4), state: 'calling', who: found.who, direction: 'out', help, dropIn, since: Date.now(), rtp, uri, to };
    onEvent('call', state()); log(`Calls · calling ${found.who}`);
    const mine = call, body = sdpOffer(ip(), rtp.address().port);
    const head = (n, auth) => [`From: "${name()}" <${me()}>;tag=${mine.localTag}`, `To: <${uri}>`, `Call-ID: ${mine.callId}`, `CSeq: ${n} INVITE`, `Contact: ${contact()}`,
      ...(household() && found.device ? [`X-Jaxels-Household: ${proof(mine.callId)}`] : []), ...(dropIn ? ['X-Jaxels-Drop-In: 1'] : []), ...(auth ? [auth] : [])];
    mine.timer = setTimeout(() => { if (call === mine && mine.state !== 'talking') { void bye(true); end('no answer'); } }, help ? HELP_RING_MS : RING_MS);
    mine.cseq = cseq++;
    let answer = await request('INVITE', uri, to, head(mine.cseq), body, { tries: 7 });
    if (call !== mine) return { ok: false };
    if (answer && (answer.status === 401 || answer.status === 407)) {
      sendAck(answer, mine);
      const { user, key } = account(), header = answer.status === 401 ? 'Authorization' : 'Proxy-Authorization';
      const auth = `${header}: ${digest(answer.get(answer.status === 401 ? 'www-authenticate' : 'proxy-authenticate'), { user, key, method: 'INVITE', uri })}`;
      mine.cseq = cseq++;
      answer = await request('INVITE', uri, to, head(mine.cseq, auth), body, { tries: 7 });
      if (call !== mine) return { ok: false };
    }
    if (!answer || answer.status >= 300) { if (answer) sendAck(answer, mine); end(answer ? (answer.status === 486 || answer.status === 600 ? 'busy' : answer.status === 603 ? 'declined' : `${answer.status} ${answer.reason}`) : 'no answer'); return { ok: false }; }
    mine.remoteTag = tagOf(answer.get('to')); mine.remoteContact = uriOf(answer.get('contact')) || uri;
    mine.remote = sdpAnswerFor(answer.body);
    sendAck(answer, mine);
    if (!mine.remote) { await bye(); end('no sound format in common'); return { ok: false }; }
    clearTimeout(mine.timer); mine.state = 'talking'; mine.since = Date.now(); helpQueue = [];
    startMedia(); onEvent('call', state());
    return { ok: true };
  }
  function sendAck(answer, mine) {
    const uri = answer.status < 300 ? uriOf(answer.get('contact')) || mine.uri : mine.uri;
    const branch = answer.status < 300 ? `z9hG4bK${token()}` : /branch=([^;]+)/.exec(answer.headers.via?.[0] || '')?.[1];
    send([`ACK ${uri} SIP/2.0`, `Via: SIP/2.0/UDP ${ip()}:${port};branch=${branch};rport`, 'Max-Forwards: 70', `From: "${name()}" <${me()}>;tag=${mine.localTag}`,
      `To: ${answer.get('to')}`, `Call-ID: ${mine.callId}`, `CSeq: ${cseqOf(answer).n} ACK`, 'Content-Length: 0', '', ''].join('\r\n'), mine.to);
  }
  async function bye(cancel = false) {
    const mine = call; if (!mine) return;
    if (mine.direction === 'out' && (cancel || mine.state !== 'talking')) {
      await request('CANCEL', mine.uri, mine.to, [`From: "${name()}" <${me()}>;tag=${mine.localTag}`, `To: <${mine.uri}>`, `Call-ID: ${mine.callId}`, `CSeq: ${mine.cseq} CANCEL`], '', { tries: 3 });
      return;
    }
    const ours = `"${name()}" <${me()}>;tag=${mine.localTag}`, theirs = mine.direction === 'out' ? `<${mine.uri}>;tag=${mine.remoteTag}` : mine.remoteFrom;
    await request('BYE', mine.remoteContact || mine.uri, mine.to, [`From: ${ours}`, `To: ${theirs}`, `Call-ID: ${mine.callId}`, `CSeq: ${cseq++} BYE`], '', { tries: 4 });
  }

  async function incoming(message, from) {
    const callId = message.get('call-id');
    if (call?.callId === callId) { if (call.lastResponse) send(call.lastResponse, from); return; } // a resend
    // From the phone system it signed in to, or straight from a device on the Wi-Fi.
    const direct = !(registration?.ok && from.address === registration.ip);
    const lan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(from.address);
    const isTrusted = trusted(message);
    if (!config()?.on || (direct && !lan) || (direct && !isTrusted && config()?.fromDevices === false)) return respond(message, 403, 'Forbidden', [], '', from);
    if (call) return respond(message, 486, 'Busy Here', [], '', from);
    const remote = sdpAnswerFor(message.body);
    if (!remote) return respond(message, 488, 'Not Acceptable Here', [], '', from);
    const rtp = await openRtp();
    const dropIn = isTrusted && config()?.dropIn === true && message.get('x-jaxels-drop-in') === '1';
    call = { id: token(4), callId, localTag: token(4), state: 'ringing', who: nameOf(message.get('from')) || from.address, direction: 'in', dropIn, since: Date.now(),
      rtp, remote, invite: message, to: from, uri: uriOf(message.get('contact')) || `sip:${from.address}:${from.port}`, remoteFrom: message.get('from'),
      remoteContact: uriOf(message.get('contact')) };
    respond(message, 100, 'Trying', [], '', from);
    call.lastResponse = respond(message, 180, 'Ringing', [`Contact: ${contact()}`], '', from);
    log(`Calls · ${call.who} is ${dropIn ? 'dropping in' : 'calling'}`);
    const mine = call;
    mine.timer = setTimeout(() => { if (call === mine && mine.state === 'ringing') { respond(message, 480, 'Temporarily Unavailable', [], '', from); end('missed'); } }, RING_MS);
    onEvent('call', state());
    if (dropIn) setTimeout(() => { if (call === mine && mine.state === 'ringing') answer(); }, 1500);
  }
  function answer() {
    const mine = call;
    if (!mine || mine.direction !== 'in' || mine.state !== 'ringing') return false;
    clearTimeout(mine.timer);
    const body = sdpOffer(ip(), mine.rtp.address().port).replace(/m=audio (\d+) RTP\/AVP [\d ]+/, `m=audio $1 RTP/AVP ${mine.remote.codec} 101`);
    mine.lastResponse = respond(mine.invite, 200, 'OK', [`Contact: ${contact()}`], body, mine.to);
    let n = 0;
    const again = () => { if (call !== mine || mine.acked || n++ > 6) return; send(mine.lastResponse, mine.to); mine.resend = setTimeout(again, 500 * 2 ** n); };
    mine.resend = setTimeout(again, 500);
    mine.state = 'talking'; mine.since = Date.now();
    startMedia(); onEvent('call', state());
    return true;
  }
  function decline() {
    const mine = call;
    if (!mine || mine.direction !== 'in' || mine.state !== 'ringing') return false;
    respond(mine.invite, 603, 'Decline', [], '', mine.to); end('declined');
    return true;
  }

  socket.on('message', (buffer, from) => {
    let message; try { message = parseSip(buffer.toString('utf8')); } catch { return; }
    const peer = { host: from.address, port: from.port, address: from.address };
    if (message.status) {
      const branch = /branch=([^;]+)/.exec(message.headers.via?.[0] || '')?.[1];
      pending.get(branch)?.resolve(message);
      return;
    }
    const id = message.get('call-id'), mine = call?.callId === id ? call : null;
    switch (message.method) {
      case 'INVITE': void incoming(message, peer); break;
      case 'ACK': if (mine) mine.acked = true; break;
      case 'BYE': respond(message, mine ? 200 : 481, mine ? 'OK' : 'Call Does Not Exist', [], '', peer); if (mine) end('ended by them'); break;
      case 'CANCEL':
        respond(message, mine ? 200 : 481, mine ? 'OK' : 'Call Does Not Exist', [], '', peer);
        if (mine && mine.state === 'ringing') { respond(mine.invite, 487, 'Request Terminated', [], '', mine.to); end('missed'); }
        break;
      case 'OPTIONS': respond(message, 200, 'OK', ['Allow: INVITE, ACK, BYE, CANCEL, OPTIONS'], '', peer); break;
      default: respond(message, 405, 'Method Not Allowed', [], '', peer);
    }
  });

  return {
    async start() {
      if (started) return;
      await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(port, '0.0.0.0', () => { socket.off('error', reject); resolve(); }); });
      socket.on('error', (error) => log(`Calls · ${error.message}`));
      started = true; log(`Calls · listening on ${port}`);
      void register();
    },
    apply() { if (started) void register(); },
    stop() { clearTimeout(regTimer); if (call) { void bye(); end('the Spot stopped'); } if (registration?.ok) void register(0); try { socket.close(); } catch {} },
    state,
    dial: (said, options) => dial(said, options),
    async help() {
      const list = (config()?.contacts || []).filter((c) => c.help).map((c) => ({ who: c.name, to: c.to }));
      if (!list.length) return { error: 'No help contacts yet: mark some in Settings, Calls.' };
      helpQueue = list.slice(1);
      return dial(list[0], { help: true });
    },
    answer, decline,
    async hangUp() { if (!call) return false; if (call.direction === 'in' && call.state === 'ringing') return decline(); helpQueue = []; await bye(); end('hung up'); return true; },
    mute(on) { if (!call) return false; call.muted = on; onEvent('call', state()); return true; },
    /** The microphone, 16 kHz 16-bit PCM: sent on while a call is talking. */
    micPcm(pcm) {
      if (call?.state !== 'talking' || !call.mic) return false;
      for (let i = 0; i + 3 < pcm.length; i += 4) call.mic.push((pcm.readInt16LE(i) + pcm.readInt16LE(i + 2)) >> 1); // 16 -> 8 kHz
      return true;
    },
    get talking() { return call?.state === 'talking'; },
    get port() { return port; },
  };
}

/** "Call mom", "call the kitchen", "drop in on the kitchen", "answer", "hang up", "call for help". */
export function callCommand(said) {
  if (/^(?:answer|pick up|answer (?:it|the call|the phone))$/.test(said)) return { action: 'answer' };
  if (/^(?:hang up|end (?:the )?call|decline|reject (?:the )?call|stop (?:the )?call)$/.test(said)) return { action: 'hangup' };
  if (/^(?:call for help|help me|get help|call help)$/.test(said)) return { action: 'help' };
  if (/^(?:mute|unmute) (?:the )?call$/.test(said)) return { action: said.startsWith('mute') ? 'mute' : 'unmute' };
  const drop = /^drop in (?:on )?(?:the )?(.+)$/.exec(said);
  if (drop) return { action: 'call', who: drop[1], dropIn: true };
  const dial = /^(?:call|ring|phone|dial|video call) (?!for\b)(.+?)(?: (?:please|now))?$/.exec(said);
  if (dial && !/^(?:me|it|that|back)$/.test(dial[1])) return { action: 'call', who: dial[1].replace(/^the /, '') };
  return null;
}
