// A small mDNS (Bonjour) responder, for AirPlay (lib/airplay.mjs): it answers "who plays AirPlay here?" with the Spot,
// announces it when it starts or changes name, says goodbye when it stops, and can look up a name another device
// announces (an iPhone's remote-control service, so "next song" by voice reaches the phone).
// The socket shares port 5353 with librespot's own responder (both use SO_REUSEADDR); multicast needs the Wi-Fi
// multicast lock, which BrainService holds.
import dgram from 'node:dgram';

const GROUP = '224.0.0.251', PORT = 5353;
export const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 };

// Names have to be split on dots between labels only: an instance name ("ABC@Jaxels") is one label, kept whole.
function encodeLabels(labels) {
  return Buffer.concat([...labels.flatMap((label) => { const bytes = Buffer.from(label, 'utf8').subarray(0, 63); return [Buffer.from([bytes.length]), bytes]; }), Buffer.from([0])]);
}

function readName(buf, at) {
  const labels = [];
  let end = -1, jumps = 0;
  for (;;) {
    if (at >= buf.length) throw new Error('name runs past the packet');
    const len = buf[at];
    if (len === 0) { at += 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (++jumps > 16) throw new Error('name loops');
      if (end < 0) end = at + 2;
      at = ((len & 0x3f) << 8) | buf[at + 1];
      continue;
    }
    labels.push(buf.toString('utf8', at + 1, at + 1 + len));
    at += 1 + len;
  }
  return { labels, end: end < 0 ? at : end };
}
const key = (labels) => labels.join('.').toLowerCase();

/** Parses a packet: its id, whether it is a response, its questions and its records. */
export function parsePacket(buf) {
  const id = buf.readUInt16BE(0), flags = buf.readUInt16BE(2), counts = [4, 6, 8, 10].map((at) => buf.readUInt16BE(at));
  let at = 12;
  const questions = [], records = [];
  for (let i = 0; i < counts[0]; i++) {
    const { labels, end } = readName(buf, at);
    questions.push({ name: key(labels), labels, type: buf.readUInt16BE(end), unicast: Boolean(buf.readUInt16BE(end + 2) & 0x8000) });
    at = end + 4;
  }
  for (let i = 0; i < counts[1] + counts[2] + counts[3]; i++) {
    const { labels, end } = readName(buf, at);
    const type = buf.readUInt16BE(end), ttl = buf.readUInt32BE(end + 4), length = buf.readUInt16BE(end + 8), data = end + 10;
    const record = { name: key(labels), labels, type, ttl };
    if (type === TYPE.PTR) record.target = key(readName(buf, data).labels), record.targetLabels = readName(buf, data).labels;
    else if (type === TYPE.SRV) record.port = buf.readUInt16BE(data + 4), record.target = key(readName(buf, data + 6).labels);
    else if (type === TYPE.A) record.address = [...buf.subarray(data, data + 4)].join('.');
    else if (type === TYPE.TXT) { record.text = []; for (let p = data; p < data + length;) { const n = buf[p]; record.text.push(buf.toString('utf8', p + 1, p + 1 + n)); p += 1 + n; } }
    records.push(record);
    at = data + length;
  }
  return { id, response: Boolean(flags & 0x8000), questions, records };
}

function record(labels, type, ttl, data, unique) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0); head.writeUInt16BE(unique ? 0x8001 : 1, 2); head.writeUInt32BE(ttl, 4); head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeLabels(labels), head, data]);
}
function packet({ id = 0, response = true, questions = [], answers = [], additional = [] }) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0); head.writeUInt16BE(response ? 0x8400 : 0, 2);
  head.writeUInt16BE(questions.length, 4); head.writeUInt16BE(answers.length, 6); head.writeUInt16BE(additional.length, 10);
  return Buffer.concat([head, ...questions, ...answers, ...additional]);
}
const question = (labels, type) => { const tail = Buffer.alloc(4); tail.writeUInt16BE(type, 0); tail.writeUInt16BE(1, 2); return Buffer.concat([encodeLabels(labels), tail]); };

/**
 * One service: { instance: 'ABC@Jaxels', type: '_raop._tcp', host: 'jaxels-abc', port, txt: ['k=v', ...] }, at the
 * address address(). answer(query, legacy) is the reply to a query packet (or null): pure, for the checks.
 */
export function serviceRecords(service, address, ttlScale = 1) {
  const typeLabels = [...service.type.split('.'), 'local'], instanceLabels = [service.instance, ...typeLabels], hostLabels = [service.host, 'local'];
  const srv = Buffer.alloc(6); srv.writeUInt16BE(0, 0); srv.writeUInt16BE(0, 2); srv.writeUInt16BE(service.port, 4);
  const txt = Buffer.concat(service.txt.map((entry) => { const bytes = Buffer.from(entry, 'utf8'); return Buffer.concat([Buffer.from([bytes.length]), bytes]); }));
  const ttl = (seconds) => Math.round(seconds * ttlScale);
  return {
    typeName: key(typeLabels), instanceName: key(instanceLabels), hostName: key(hostLabels),
    ptr: () => record(typeLabels, TYPE.PTR, ttl(4500), encodeLabels(instanceLabels), false), // shared: never cache-flush
    srv: (unique) => record(instanceLabels, TYPE.SRV, ttl(120), Buffer.concat([srv, encodeLabels(hostLabels)]), unique),
    txt: (unique) => record(instanceLabels, TYPE.TXT, ttl(4500), txt, unique),
    a: (unique) => address ? record(hostLabels, TYPE.A, ttl(120), Buffer.from(address.split('.').map(Number)), unique) : null,
    services: () => record(['_services', '_dns-sd', '_udp', 'local'], TYPE.PTR, ttl(4500), encodeLabels(typeLabels), false),
  };
}
export function answer(query, service, address, { legacy = false } = {}) {
  let parsed;
  try { parsed = parsePacket(query); } catch { return null; }
  if (parsed.response) return null;
  const r = serviceRecords(service, address, legacy ? 10 / 4500 : 1), unique = !legacy;
  const answers = [], additional = [], have = new Set();
  const add = (list, name, make) => { if (have.has(name)) return; const value = make(); if (value) { have.add(name); list.push(value); } };
  for (const q of parsed.questions) {
    const any = q.type === TYPE.ANY;
    if (q.name === r.typeName && (any || q.type === TYPE.PTR)) {
      add(answers, 'ptr', () => r.ptr()); add(additional, 'srv', () => r.srv(unique)); add(additional, 'txt', () => r.txt(unique)); add(additional, 'a', () => r.a(unique));
    } else if (q.name === r.instanceName && (any || q.type === TYPE.SRV || q.type === TYPE.TXT)) {
      if (any || q.type === TYPE.SRV) add(answers, 'srv', () => r.srv(unique));
      if (any || q.type === TYPE.TXT) add(answers, 'txt', () => r.txt(unique));
      add(additional, 'a', () => r.a(unique));
    } else if (q.name === r.hostName && (any || q.type === TYPE.A)) add(answers, 'a', () => r.a(unique));
    else if (q.name === '_services._dns-sd._udp.local' && (any || q.type === TYPE.PTR)) add(answers, 'services', () => r.services());
  }
  if (!answers.length) return null;
  // A legacy query (not from port 5353) gets its id and question back, as plain DNS.
  const questions = legacy ? parsed.questions.map((q) => question(q.labels, q.type)) : [];
  return { packet: packet({ id: legacy ? parsed.id : 0, questions, answers, additional }), unicast: legacy || parsed.questions.some((q) => q.unicast) };
}

/** The responder: start(service) announces it; update(service) re-announces; stop() says goodbye; lookup(name) finds a port. */
export function createMdns({ address, log = () => {} }) {
  let socket = null, service = null, announced = null, timer = 0;
  const waiting = new Map(); // lowercased SRV name -> resolve
  const send = (buf, host = GROUP, port = PORT) => { try { socket?.send(buf, port, host); } catch { /* the Wi-Fi went away */ } };
  const announce = (what, goodbye = false) => {
    const here = address();
    if (!what || !here) return;
    const r = serviceRecords(what, here, goodbye ? 0 : 1);
    send(packet({ answers: [r.ptr(), r.srv(true), r.txt(true), r.a(true)].filter(Boolean) }));
  };
  function open() {
    if (socket) return;
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', (error) => { log(`AirPlay · Bonjour · ${error.message}`); try { socket?.close(); } catch {} socket = null; });
    socket.on('message', (message, from) => {
      let parsed;
      try { parsed = parsePacket(message); } catch { return; }
      if (parsed.response) {
        for (const r of parsed.records) if (r.type === TYPE.SRV && waiting.has(r.name)) { waiting.get(r.name)(r.port); waiting.delete(r.name); }
        return;
      }
      if (!service) return;
      const legacy = from.port !== PORT, reply = answer(message, service, address(), { legacy });
      if (!reply) return;
      if (reply.unicast) send(reply.packet, from.address, from.port);
      else setTimeout(() => send(reply.packet), 20 + Math.floor(Math.random() * 100)); // as the standard asks, a short random wait
    });
    socket.bind(PORT, () => {
      try {
        const here = address();
        socket.setMulticastTTL(255); socket.setMulticastLoopback(true);
        if (here) { socket.addMembership(GROUP, here); socket.setMulticastInterface(here); } else socket.addMembership(GROUP);
      } catch (error) { log(`AirPlay · Bonjour · ${error.message}`); }
      if (service) { announce(service); setTimeout(() => announce(service), 1000); }
    });
  }
  return {
    start(next) {
      const fresh = !socket;
      service = announced = next; open();
      if (!fresh) { announce(next); setTimeout(() => announce(next), 1000); } // a new socket announces once bound
      clearInterval(timer); timer = setInterval(() => announce(service), 60 * 60_000);
    },
    update(next) { if (announced && JSON.stringify(announced) !== JSON.stringify(next)) announce(announced, true); service = next; announced = next; announce(next); setTimeout(() => announce(next), 1000); },
    /** The port of a service another device announces, by its full name ('iTunes_Ctrl_X._dacp._tcp.local'), or 0. */
    lookup(name, ms = 1500) {
      open();
      const wanted = name.toLowerCase();
      return new Promise((resolve) => {
        const timeout = setTimeout(() => { waiting.delete(wanted); resolve(0); }, ms);
        waiting.set(wanted, (port) => { clearTimeout(timeout); resolve(port); });
        send(packet({ response: false, questions: [question(name.split('.'), TYPE.SRV)] }));
      });
    },
    stop() {
      clearInterval(timer);
      if (announced) announce(announced, true);
      service = announced = null;
      const closing = socket; socket = null;
      setTimeout(() => { try { closing?.close(); } catch {} }, 200);
    },
  };
}
