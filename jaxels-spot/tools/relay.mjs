// The relay for jaxels' Internet setting (settings, Connections, Internet: Relay, or Auto when the home network has no
// internet). Run it on a computer the Spot is plugged into by USB, with adb (Android platform-tools) and USB debugging
// on: jaxels and the home server then reach the internet through this computer's own connection, such as a phone
// hotspot. It is a small web proxy on this computer only (127.0.0.1), passed to the Spot over USB with `adb reverse`;
// it goes only to public internet addresses on the web's ports (80, 443), never to this computer or its networks.
// It also carries jaxels' microphone mode ("hey computer, turn on microphone mode"): the Spot sends what its microphone
// hears here, and mic-sink.ps1 plays it into VB-Audio Virtual Cable's "CABLE Input" (Windows), so programs on this
// computer can use "CABLE Output" (renamed "Spot Mic") as their microphone. Nothing is kept.
// Usage: node relay.mjs [--port 3128] [--no-adb] [--mic-device "CABLE Input"]
// Stop with Ctrl+C (the USB link is taken down too).
import http from 'node:http';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const PORT = Number(option('--port')) || 3128, ADB = !args.includes('--no-adb');
const WEB_PORTS = new Set([80, 443]), MAX = 200;

// Addresses that are not the public internet: this computer, private networks, link-local, carrier NAT, multicast.
function isPublic(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31
      || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 192 && b === 0);
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPublic(v6.slice(7));
  return !(v6 === '::' || v6 === '::1' || /^f[cd]|^fe[89ab]|^ff/.test(v6));
}

// Where to connect: the name looked up here, and the address checked (a name cannot point back inside).
async function destination(host, port) {
  if (!WEB_PORTS.has(port)) throw new Error(`port ${port} is not a web port`);
  const { address } = await lookup(host.replace(/^\[|\]$/g, ''));
  if (!isPublic(address)) throw new Error(`${host} is not on the internet`);
  return address;
}

let open = 0, total = 0, bytes = 0;
const count = (socket) => { open++; total++; socket.on('close', () => { open--; bytes += (socket.bytesRead || 0) + (socket.bytesWritten || 0); }); };

// Microphone mode. GET /jaxels/mic/check: can this computer play it ({ ok, device } or { ok: false, reason })?
// POST /jaxels/mic: the microphone itself, 16-bit mono PCM at 48 kHz, for as long as the request lasts.
const SINK = fileURLToPath(new URL('./mic-sink.ps1', import.meta.url)), MIC_DEVICE = option('--mic-device') || 'CABLE Input';
let micDevice = null, micChecked = 0, micNow = null;
const sink = (...rest) => spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SINK, '-Device', MIC_DEVICE, ...rest],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
async function findMicDevice() {
  if (process.platform !== 'win32') return null;
  if (micDevice && Date.now() - micChecked < 60_000) return micDevice;
  const child = sink('-Find');
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const code = await new Promise((resolve) => { child.on('exit', resolve); child.on('error', () => resolve(-1)); });
  micDevice = code === 0 ? out.trim() : null; micChecked = Date.now();
  return micDevice;
}
async function microphone(request, response) {
  const reply = (code, value) => {
    const body = JSON.stringify(value);
    if (!response.headersSent) response.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
    response.end(body);
  };
  const missing = () => ({ ok: false, reason: process.platform === 'win32' ? 'no-cable' : 'not-windows' });
  if (request.method === 'GET' && request.url === '/jaxels/mic/check') {
    const device = await findMicDevice();
    return reply(200, device ? { ok: true, device } : missing());
  }
  if (request.method !== 'POST' || request.url !== '/jaxels/mic') return reply(404, { ok: false });
  const device = await findMicDevice();
  if (!device) { request.resume(); return reply(409, missing()); }
  micNow?.(); // one microphone at a time: a new one replaces the last
  const child = sink(), started = Date.now();
  let ended = false;
  const end = () => { if (ended) return; ended = true; micNow = null; request.unpipe(child.stdin); child.stdin.end(); };
  micNow = () => { end(); request.destroy(); };
  child.stdin.on('error', () => {});
  child.stdout.on('data', (chunk) => { const line = String(chunk).trim(); if (line && !line.startsWith('ready')) console.log(`Microphone mode: ${line}.`); });
  child.on('exit', (code) => { if (!ended) { end(); request.destroy(); } if (code) console.log(`Microphone mode: the player stopped (${code}).`); });
  console.log(`Microphone mode: on, playing the Spot's microphone into ${device}.`);
  request.pipe(child.stdin);
  request.on('close', () => { end(); console.log(`Microphone mode: off after ${Math.round((Date.now() - started) / 1000)} s.`); reply(200, { ok: true }); });
}

const server = http.createServer(async (request, response) => {
  if (request.url.startsWith('/jaxels/mic')) return microphone(request, response);
  // Plain web addresses (http://...): passed on as they are.
  let url;
  try { url = new URL(request.url); if (url.protocol !== 'http:') throw new Error('only http'); } catch { response.writeHead(400); return response.end('jaxels relay: not a web address'); }
  try {
    const address = await destination(url.hostname, Number(url.port) || 80);
    const headers = { ...request.headers, host: url.host };
    delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const upstream = http.request({ host: address, port: Number(url.port) || 80, method: request.method, path: url.pathname + url.search, headers, setHost: false },
      (answer) => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response); });
    upstream.on('socket', count);
    upstream.on('error', () => { if (!response.headersSent) response.writeHead(502); response.end(); });
    request.pipe(upstream);
  } catch (error) { response.writeHead(403); response.end(`jaxels relay: ${error.message}`); }
});

// Secure addresses (https://...): a tunnel to the site; what passes through stays encrypted.
server.on('connect', async (request, socket, head) => {
  socket.on('error', () => {});
  if (open >= MAX) return socket.end('HTTP/1.1 503 Busy\r\n\r\n');
  const at = request.url.lastIndexOf(':'), host = request.url.slice(0, at), port = Number(request.url.slice(at + 1));
  try {
    const address = await destination(host, port);
    const upstream = net.connect(port, address, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    count(upstream);
    const end = () => { socket.destroy(); upstream.destroy(); };
    upstream.on('error', () => { if (!socket.writableEnded) socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
    socket.on('close', end); upstream.on('close', end);
  } catch (error) { socket.end(`HTTP/1.1 403 Forbidden\r\n\r\njaxels relay: ${error.message}`); }
});

// A microphone stream lasts as long as microphone mode: no limit on how long one request may take.
server.requestTimeout = 0;
server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is in use: is the relay already running?` : error.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`jaxels relay on 127.0.0.1:${PORT}.${ADB ? ' Plug the Spot in by USB (USB debugging on).' : ''} Ctrl+C stops it.`);
});

// The USB link: `adb reverse` gives the Spot this port as its own 127.0.0.1:PORT. Set again every few seconds, so it
// comes back after the Spot is unplugged, restarts or a second Spot is plugged in.
const adb = (...rest) => new Promise((resolve) => execFile('adb', rest, { timeout: 8000, windowsHide: true }, (error, out) => resolve(error ? null : String(out))));
let linked = null;
async function link() {
  const devices = (await adb('devices'))?.split('\n').slice(1).filter((line) => /\tdevice$/.test(line.trim())).map((line) => line.split('\t')[0]) ?? null;
  if (devices === null) { if (linked !== 'no-adb') console.log('adb was not found: install Android platform-tools and put adb on the PATH.'); linked = 'no-adb'; return; }
  for (const device of devices) await adb('-s', device, 'reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  const now = devices.length ? devices.join(', ') : '';
  if (now !== linked) console.log(now ? `Linked to the Spot over USB (${now}).` : 'No Spot on USB yet.');
  linked = now;
}
if (ADB) { void link(); setInterval(link, 5000).unref(); }

setInterval(() => { if (open || total) console.log(`relay: ${open} open, ${total} in the last minute, ${(bytes / 1e6).toFixed(1)} MB`); total = 0; }, 60_000).unref();

const stop = async () => { if (ADB) await adb('reverse', '--remove', `tcp:${PORT}`); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
