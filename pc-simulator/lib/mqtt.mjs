// A small MQTT 3.1.1 client (no package needed on the Spot): connect with a name and password, a last will, publish
// (QoS 0, retained or not), subscribe, keep alive, reconnect after a drop. Enough for Home Assistant's MQTT discovery
// (lib/ha-mqtt.mjs). mqtt:// and mqtts:// (TLS) addresses.
import net from 'node:net';
import tls from 'node:tls';

const text = (value) => { const b = Buffer.from(String(value), 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
function length(n) {
  const out = [];
  do { let byte = n % 128; n = Math.floor(n / 128); if (n > 0) byte |= 128; out.push(byte); } while (n > 0);
  return Buffer.from(out);
}
const packet = (first, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([first]), length(body.length), body]); };

/** Splits complete packets off the front of a buffer: [{ type, flags, body }], and what is left. */
export function readPackets(buffer) {
  const packets = [];
  for (;;) {
    if (buffer.length < 2) break;
    let size = 0, multiplier = 1, at = 1, done = false;
    for (; at < Math.min(buffer.length, 5); at++) { size += (buffer[at] & 127) * multiplier; multiplier *= 128; if (!(buffer[at] & 128)) { done = true; at++; break; } }
    if (!done || buffer.length < at + size) break;
    packets.push({ type: buffer[0] >> 4, flags: buffer[0] & 15, body: buffer.subarray(at, at + size) });
    buffer = buffer.subarray(at + size);
  }
  return { packets, rest: buffer };
}

export function connectPacket({ id, username = '', password = '', will = null, keepAlive = 60 }) {
  let flags = 2; // clean session
  if (will) flags |= 4 | (will.retain ? 32 : 0);
  if (username) flags |= 128;
  if (password) flags |= 64;
  return packet(0x10, text('MQTT'), Buffer.from([4, flags, keepAlive >> 8, keepAlive & 255]), text(id),
    ...(will ? [text(will.topic), text(will.payload)] : []), ...(username ? [text(username)] : []), ...(password ? [text(password)] : []));
}
export const publishPacket = (topic, payload, retain = false) => packet(0x30 | (retain ? 1 : 0), text(topic), Buffer.from(String(payload), 'utf8'));
export const subscribePacket = (id, topics) => packet(0x82, Buffer.from([id >> 8, id & 255]), ...topics.map((topic) => Buffer.concat([text(topic), Buffer.from([0])])));

/**
 * A connection that keeps itself up. onMessage(topic, payloadText) for what it subscribed to; onConnect() after each
 * (re)connect, to subscribe and publish again.
 */
export function createMqtt({ url, username = '', password = '', id, will = null, onConnect = () => {}, onMessage = () => {}, log = () => {} }) {
  const address = new URL(url);
  if (!['mqtt:', 'mqtts:'].includes(address.protocol)) throw new Error('The MQTT broker is an address like mqtt://192.168.1.5:1883.');
  const port = Number(address.port) || (address.protocol === 'mqtts:' ? 8883 : 1883);
  let socket = null, stopped = false, buffer = Buffer.alloc(0), ping = 0, retry = 0, wait = 2000, nextId = 1, ready = false;
  function open() {
    if (stopped) return;
    buffer = Buffer.alloc(0); ready = false;
    socket = address.protocol === 'mqtts:' ? tls.connect({ host: address.hostname, port, servername: address.hostname }) : net.connect({ host: address.hostname, port });
    socket.setNoDelay(true);
    socket.once(address.protocol === 'mqtts:' ? 'secureConnect' : 'connect', () => socket.write(connectPacket({ id, username, password, will })));
    socket.on('data', (chunk) => {
      const { packets, rest } = readPackets(Buffer.concat([buffer, chunk]));
      buffer = rest;
      for (const p of packets) {
        if (p.type === 2) { // CONNACK
          if (p.body[1] !== 0) { log(`MQTT · the broker refused (code ${p.body[1]}${p.body[1] === 4 || p.body[1] === 5 ? ': check the name and password' : ''})`); socket.destroy(); return; }
          ready = true; wait = 2000; log(`MQTT · connected to ${address.hostname}:${port}`);
          clearInterval(ping); ping = setInterval(() => socket?.write(Buffer.from([0xc0, 0])), 30_000);
          try { onConnect(); } catch (error) { log(`MQTT · ${error.message}`); }
        } else if (p.type === 3) { // PUBLISH (QoS 0 only is asked for)
          const size = (p.body[0] << 8) | p.body[1], topic = p.body.toString('utf8', 2, 2 + size);
          const start = 2 + size + ((p.flags >> 1) & 3 ? 2 : 0);
          try { onMessage(topic, p.body.toString('utf8', start)); } catch (error) { log(`MQTT · ${error.message}`); }
        }
      }
    });
    const lost = () => {
      clearInterval(ping); ready = false;
      if (stopped) return;
      clearTimeout(retry); retry = setTimeout(open, wait); wait = Math.min(60_000, wait * 2);
    };
    socket.on('error', (error) => log(`MQTT · ${error.message}`));
    socket.on('close', lost);
  }
  open();
  return {
    get ready() { return ready; },
    publish(topic, payload, retain = false) { if (ready) socket.write(publishPacket(topic, payload, retain)); },
    subscribe(topics) { if (ready) socket.write(subscribePacket(nextId = (nextId % 65535) + 1, topics)); },
    stop() {
      stopped = true; clearInterval(ping); clearTimeout(retry);
      if (socket && ready) {
        if (will) socket.write(publishPacket(will.topic, will.offline || 'offline', true));
        socket.end(Buffer.from([0xe0, 0]));
      } else socket?.destroy();
    },
  };
}
