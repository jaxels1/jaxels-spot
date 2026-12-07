// Where jaxels' internet comes from (settings, Connections, Internet):
//  - home: the home network's own internet, as usual;
//  - relay: through a computer the Spot is plugged into by USB (jaxels-spot/tools/relay.mjs on that computer, reached
//    over `adb reverse` at the relay address), which sends it out over its own connection, such as a phone hotspot;
//  - auto: home while the home network reaches the internet; when it does not and the relay does, the relay, and back
//    to home as soon as the home network works again. Checked every minute and when the setting changes.
// On the relay, every request the brain makes to the internet goes through it (Node's own proxy support); addresses on
// this network (the home server, LAN voices, this device) stay direct. The home server is on the home network only
// (Ethernet), so while the relay is used jaxels also passes the home server's internet through: a port on this device
// that accepts the home server alone and forwards to the relay. The music service is told that port with each request
// (lib/music.mjs, X-Jaxels-Relay) and uses it for YouTube.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { lookup } from 'node:dns/promises';

const CHECK_URL = process.env.JAXELS_INTERNET_CHECK || 'https://www.gstatic.com/generate_204';
const SERVER_PORT = Number(process.env.JAXELS_RELAY_PORT) || 3129;
const EVERY_MS = 60_000, CHECK_MS = 6000;

const PRIVATE = /^(?:localhost|.*\.local|.*\.localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|::1|\[::1\]|f[cd][0-9a-f]*:.*|fe80:.*)$/i;
export const isLocalHost = (host) => PRIVATE.test(String(host || '').replace(/^\[|\]$/g, ''));
const hostOf = (value) => { try { return new URL(/^[a-z]+:\/\//i.test(value) ? value : `http://${value}`).hostname; } catch { return ''; } };

/** Every address on this network named in the settings (home server, LAN voices and models): they stay direct. */
export function localHosts(config) {
  const found = new Set(['localhost', '127.0.0.1', '::1']);
  const walk = (value) => {
    if (typeof value === 'string' && /^(?:https?:\/\/)?[\w.-]+(?::\d+)?(?:\/|$)/i.test(value)) { const host = hostOf(value); if (host && isLocalHost(host)) found.add(host); }
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(config);
  return [...found];
}

/** Does the internet answer, directly (no relay) or through the relay? */
export function check(relay = '', url = CHECK_URL) {
  return new Promise((resolve) => {
    const secure = url.startsWith('https:'), module = secure ? https : http;
    const agent = new module.Agent(relay ? { proxyEnv: { HTTP_PROXY: relay, HTTPS_PROXY: relay } } : {});
    const request = module.get(url, { agent, timeout: CHECK_MS }, (response) => { response.resume(); resolve(response.statusCode === 204); agent.destroy(); });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', () => { resolve(false); agent.destroy(); });
  });
}

export function createInternet({ config, onChange = () => {}, log = () => {} }) {
  let route = 'home', home = null, relayed = null, timer = 0, checking = null, again = false, server = null, serverHost = '';
  const settings = () => config().internet;

  // The brain's own requests: through the relay, or not.
  function useRoute(next, relay) {
    if (typeof http.setGlobalProxyFromEnv !== 'function') { if (next === 'relay') log('Internet · this Node cannot use a relay'); next = 'home'; }
    else http.setGlobalProxyFromEnv(next === 'relay' ? { HTTP_PROXY: relay, HTTPS_PROXY: relay, NO_PROXY: localHosts(config()).join(',') } : {});
    if (next !== route) { route = next; log(`Internet · ${next === 'relay' ? 'through the relay' : 'the home network'}`); }
    // Once open, the port stays open (unless Home is chosen): a short switch to home would otherwise cut the music
    // service's connections through it. It is only told the port while the relay is used.
    void serveHomeServer(next === 'relay' || (Boolean(server) && settings().use !== 'home'));
    onChange(status());
  }

  // The home server's way out while the relay is used: this device's port, for the home server's address only.
  async function serveHomeServer(on) {
    const host = hostOf(config().homeServer?.url || '');
    if (!on || !host) { server?.close(); server = null; return; }
    let allowed = host;
    try { allowed = (await lookup(host, { family: 4 })).address; } catch {}
    serverHost = allowed;
    if (server) return;
    server = net.createServer((socket) => {
      const from = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (from !== serverHost) { socket.destroy(); return; }
      const target = new URL(settings().relay);  // the relay as set now
      const upstream = net.connect(Number(target.port) || 80, target.hostname);
      socket.pipe(upstream).pipe(socket);
      const end = () => { socket.destroy(); upstream.destroy(); };
      socket.on('error', end); upstream.on('error', end); socket.on('close', end); upstream.on('close', end);
    });
    server.on('error', (error) => { log(`Internet · the home server's relay port: ${error.message}`); server = null; });
    server.listen(SERVER_PORT, '0.0.0.0');
  }

  async function decide() {
    const { use, relay } = settings();
    // One slow answer over a phone hotspot is not a lost relay: it is asked twice before it counts as gone.
    const relayWorks = async () => await check(relay) || await check(relay);
    if (use === 'home') { home = relayed = null; return useRoute('home', relay); }
    if (use === 'relay') { relayed = await relayWorks(); home = null; return useRoute('relay', relay); }
    home = await check('');
    relayed = home ? relayed : await relayWorks();
    useRoute(!home && relayed ? 'relay' : 'home', relay);
  }

  // One check at a time; a change while one runs checks again right after it, with the new setting.
  function recheck() {
    clearTimeout(timer);
    timer = setTimeout(recheck, EVERY_MS);
    timer.unref?.();
    if (checking) { again = true; return checking; }
    checking = (async () => {
      do { again = false; await decide().catch((error) => log(`Internet · ${error.message}`)); } while (again);
    })().finally(() => { checking = null; });
    return checking;
  }

  /** This device's address on the home server's network, for the music service to reach the relay port. */
  function addressFor(host) {
    const target = net.isIPv4(host) ? host.split('.').map(Number) : null;
    let first = '';
    for (const entries of Object.values(os.networkInterfaces())) for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      first ||= entry.address;
      if (target && entry.netmask) {
        const mask = entry.netmask.split('.').map(Number), mine = entry.address.split('.').map(Number);
        if (mask.every((part, index) => (part & mine[index]) === (part & target[index]))) return entry.address;
      }
    }
    return first;
  }

  function status() { return { use: settings().use, route, home, relay: relayed }; }

  /** Whether the internet works the way jaxels uses it now: true, false, or null when that was not checked. */
  function online() { return route === 'relay' ? relayed : home; }

  return {
    start() { return recheck(); },
    /** The setting changed: check again now. */
    changed() { return recheck(); },
    status,
    online,
    /** For the home server's music service: the relay port to use, or '' for its own internet. */
    forHomeServer() {
      if (route !== 'relay' || !server) return '';
      const address = addressFor(serverHost);
      return address ? `http://${address}:${SERVER_PORT}` : '';
    },
    stop() { clearTimeout(timer); server?.close(); server = null; },
  };
}
