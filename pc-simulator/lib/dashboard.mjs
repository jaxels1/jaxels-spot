// Home Assistant dashboards on the round screen ("show my dashboard"). Home Assistant will not be shown inside another
// page (X-Frame-Options) and wants a sign-in, so the brain passes it through on loopback only (this device, never the
// Wi-Fi): it drops the framing rule and signs the dashboard in with the token jaxels already has (settings home.key),
// set before Home Assistant's own page starts, as its "hassTokens". Web sockets (the dashboard's live updates) pass too.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export function createDashboardProxy({ port = 8124, home, log = () => {} }) {
  let servers = [];
  const target = () => { try { return new URL(String(home()?.url || '')); } catch { return null; } };
  const ready = () => Boolean(target() && home()?.key);

  function signIn(origin) {
    const tokens = { access_token: home().key, token_type: 'Bearer', expires_in: 315_360_000, hassUrl: origin, clientId: `${origin}/`, expires: Date.now() + 315_360_000_000, refresh_token: '' };
    return `<script>try{localStorage.setItem('hassTokens',${JSON.stringify(JSON.stringify(tokens))});localStorage.setItem('dockedSidebar','"always_hidden"');}catch(e){}</script>`;
  }

  function handle(request, response) {
    const base = target();
    if (!ready()) { response.writeHead(503, { 'content-type': 'text/plain' }); return response.end('Connect Home Assistant in Settings first.'); }
    const headers = { ...request.headers, host: base.host, 'accept-encoding': 'identity' };
    delete headers.origin; delete headers.referer;
    const outgoing = (base.protocol === 'https:' ? https : http).request({ hostname: base.hostname, port: base.port || (base.protocol === 'https:' ? 443 : 80),
      path: request.url, method: request.method, headers, timeout: 20_000 }, (upstream) => {
      const pass = { ...upstream.headers };
      delete pass['x-frame-options']; delete pass['content-security-policy'];
      if (pass.location?.startsWith(base.origin)) pass.location = pass.location.slice(base.origin.length) || '/';
      const html = /text\/html/.test(pass['content-type'] || '') && request.method === 'GET';
      if (!html) { response.writeHead(upstream.statusCode, pass); return upstream.pipe(response); }
      const parts = [];
      upstream.on('data', (part) => parts.push(part));
      upstream.on('end', () => {
        const origin = `http://${request.headers.host}`;
        const page = Buffer.concat(parts).toString('utf8').replace(/<head([^>]*)>/i, (tag) => tag + signIn(origin));
        delete pass['content-length'];
        response.writeHead(upstream.statusCode, pass); response.end(page);
      });
    });
    outgoing.on('timeout', () => outgoing.destroy(new Error('Home Assistant did not answer.')));
    outgoing.on('error', (error) => { if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' }); response.end(error.message); });
    request.pipe(outgoing);
  }

  // The dashboard's web socket (/api/websocket): passed through as it is.
  function upgrade(request, socket, head) {
    const base = target();
    if (!ready()) return socket.destroy();
    const secure = base.protocol === 'https:', port = Number(base.port) || (secure ? 443 : 80);
    const upstream = secure ? tls.connect({ host: base.hostname, port, servername: base.hostname }) : net.connect(port, base.hostname);
    upstream.on('connect', () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (let i = 0; i < request.rawHeaders.length; i += 2) {
        const name = request.rawHeaders[i];
        if (/^origin$/i.test(name)) continue;
        lines.push(`${name}: ${/^host$/i.test(name) ? base.host : request.rawHeaders[i + 1]}`);
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
    });
    const end = () => { socket.destroy(); upstream.destroy(); };
    upstream.on('error', end); socket.on('error', end); upstream.on('close', end); socket.on('close', end);
  }

  return {
    // On both loopback addresses ("localhost" may be either): the page frames it as localhost, the same site as itself,
    // so the dashboard may keep its sign-in (a frame from another site gets no storage in Chrome or Android's WebView).
    start() {
      if (servers.length) return;
      for (const host of ['127.0.0.1', '::1']) {
        const server = http.createServer(handle);
        server.on('upgrade', upgrade);
        server.on('error', (error) => { if (host === '127.0.0.1') log(`Dashboard · ${error.message}`); });
        server.listen(port, host);
        servers.push(server);
      }
    },
    stop() { for (const server of servers) try { server.close(); } catch {} servers = []; },
    ready,
    port,
  };
}

/** "Show my dashboard", "open the energy dashboard", "close the dashboard". */
export function dashboardCommand(said) {
  if (/^(?:close|hide|exit|leave)(?: the)? (?:dashboard|home assistant)$/.test(said)) return { show: false };
  const open = /^(?:show|open)(?: me)? (?:my |the )?(?:(.+?) )?(?:dashboard|home assistant)$/.exec(said);
  if (open) return { show: true, name: open[1] && !/^home$/.test(open[1]) ? open[1] : '' };
  return null;
}
