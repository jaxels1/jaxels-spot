// Casting (UPnP/DLNA media renderer): the Spot shows up as a speaker in Home Assistant (its DLNA integration finds it
// by itself), Music Assistant, BubbleUPnP and other apps that cast to network speakers. They hand it the address of a
// song or stream; the page's music player plays it through this server (/api/music/audio/^<n>) like any other song,
// so voice, ducking and the player screen all work, and "pause", "stop" and "what's playing" too.
//  - Found on the network by SSDP (multicast 239.255.255.250:1900): it answers searches and says hello every few
//    minutes. The description and the three services are served under /dlna/ (no pairing: a speaker answers anyone on
//    the Wi-Fi, as Spotify Connect does).
//  - AVTransport (play, pause, stop, seek, what is playing and where), RenderingControl (volume, mute),
//    ConnectionManager (what it can play). Events: LastChange is sent to subscribers when anything changes.
import dgram from 'node:dgram';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const SSDP = { address: '239.255.255.250', port: 1900 };
const DEVICE = 'urn:schemas-upnp-org:device:MediaRenderer:1';
const SERVICES = {
  avt: { type: 'urn:schemas-upnp-org:service:AVTransport:1', id: 'urn:upnp-org:serviceId:AVTransport' },
  rc: { type: 'urn:schemas-upnp-org:service:RenderingControl:1', id: 'urn:upnp-org:serviceId:RenderingControl' },
  cm: { type: 'urn:schemas-upnp-org:service:ConnectionManager:1', id: 'urn:upnp-org:serviceId:ConnectionManager' },
};
const SINK = ['video/mp4', 'video/webm', 'video/x-m4v', 'video/quicktime', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/aac', 'audio/x-m4a', 'audio/flac', 'audio/x-flac', 'audio/wav', 'audio/x-wav', 'audio/L16', 'audio/ogg', 'audio/opus', 'audio/webm', 'application/ogg']
  .map((mime) => `http-get:*:${mime}:*`).join(',');

const escapeXml = (text) => String(text ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
const unescapeXml = (text) => String(text ?? '').replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[e.toLowerCase()]
  ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
/** The text of the first <name> element (any namespace prefix) in xml, unescaped. */
const tag = (xml, name) => { const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(xml); return m ? unescapeXml(m[1]).trim() : ''; };
const clock = (seconds) => { const s = Math.max(0, Math.floor(Number(seconds) || 0)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const seconds = (text) => { const parts = String(text || '').split(':').map(Number); return parts.length === 3 && parts.every(Number.isFinite) ? parts[0] * 3600 + parts[1] * 60 + parts[2] : NaN; };

/** The Spot's own address on the Wi-Fi, for the description's location. */
export function lanAddress() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) => (list || []).map((net) => ({ name, ...net })))
    .filter((net) => net.family === 'IPv4' && !net.internal && /^(?:10|172|192)\./.test(net.address));
  return (all.find((net) => /^wlan/.test(net.name)) || all[0])?.address || '';
}

/** The answer to an SSDP search (M-SEARCH) for st, or '' when it is not for this speaker. */
export function searchReply(st, { location, udn }) {
  const types = ['ssdp:all', 'upnp:rootdevice', udn, DEVICE, ...Object.values(SERVICES).map((s) => s.type)];
  if (!types.includes(st)) return '';
  const answer = st === 'ssdp:all' ? 'upnp:rootdevice' : st;
  return ['HTTP/1.1 200 OK', 'CACHE-CONTROL: max-age=1800', 'EXT:', `LOCATION: ${location}`, 'SERVER: Linux/4.9 UPnP/1.0 jaxels/0.1',
    `ST: ${answer}`, `USN: ${answer === udn ? udn : `${udn}::${answer}`}`, '', ''].join('\r\n');
}

export function createDlna({ dataDir, port, name, play, control, now, volume, log = () => {}, ssdp = true }) {
  const idFile = join(dataDir, 'dlna-udn');
  const udn = existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : `uuid:${randomUUID()}`;
  if (!existsSync(idFile)) writeFileSync(idFile, udn);
  const location = () => `http://${lanAddress() || '127.0.0.1'}:${port}/dlna/device.xml`;
  // What was cast: { uri, title, artist, art, duration, id } and whether it is playing (from the page's reports).
  let current = null, muted = false, castId = '';
  const subscribers = new Map(); // sid -> { service, callback, expires, seq }

  // ---- the description and services ---------------------------------------------------------------------------------
  const description = () => `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><device>
<deviceType>${DEVICE}</deviceType><friendlyName>${escapeXml(name())}</friendlyName><manufacturer>jaxels</manufacturer>
<modelName>jaxels Spot</modelName><modelDescription>A voice assistant that plays what you cast</modelDescription><UDN>${udn}</UDN>
<serviceList>${Object.entries(SERVICES).map(([key, s]) => `<service><serviceType>${s.type}</serviceType><serviceId>${s.id}</serviceId>`
    + `<SCPDURL>/dlna/${key}.xml</SCPDURL><controlURL>/dlna/${key}/control</controlURL><eventSubURL>/dlna/${key}/event</eventSubURL></service>`).join('')}</serviceList>
</device></root>`;
  const arg = (name, direction, variable) => `<argument><name>${name}</name><direction>${direction}</direction><relatedStateVariable>${variable}</relatedStateVariable></argument>`;
  const action = (name, ins = [], outs = []) => `<action><name>${name}</name><argumentList>${arg('InstanceID', 'in', 'A_ARG_TYPE_InstanceID').repeat(name.startsWith('GetProtocol') || name.startsWith('GetCurrentConnection') ? 0 : 1)}`
    + ins.map(([n, v]) => arg(n, 'in', v)).join('') + outs.map(([n, v]) => arg(n, 'out', v)).join('') + '</argumentList></action>';
  const variable = (name, type, events = false, allowed = null) => `<stateVariable sendEvents="${events ? 'yes' : 'no'}"><name>${name}</name><dataType>${type}</dataType>${allowed ? `<allowedValueList>${allowed.map((v) => `<allowedValue>${v}</allowedValue>`).join('')}</allowedValueList>` : ''}</stateVariable>`;
  const scpd = (actions, variables) => `<?xml version="1.0"?><scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><actionList>${actions.join('')}</actionList><serviceStateTable>${variables.join('')}</serviceStateTable></scpd>`;
  const SCPD = {
    avt: scpd([
      action('SetAVTransportURI', [['CurrentURI', 'AVTransportURI'], ['CurrentURIMetaData', 'AVTransportURIMetaData']]),
      action('SetNextAVTransportURI', [['NextURI', 'NextAVTransportURI'], ['NextURIMetaData', 'NextAVTransportURIMetaData']]),
      action('Play', [['Speed', 'TransportPlaySpeed']]), action('Pause'), action('Stop'), action('Next'), action('Previous'),
      action('Seek', [['Unit', 'A_ARG_TYPE_SeekMode'], ['Target', 'A_ARG_TYPE_SeekTarget']]),
      action('GetTransportInfo', [], [['CurrentTransportState', 'TransportState'], ['CurrentTransportStatus', 'TransportStatus'], ['CurrentSpeed', 'TransportPlaySpeed']]),
      action('GetPositionInfo', [], [['Track', 'CurrentTrack'], ['TrackDuration', 'CurrentTrackDuration'], ['TrackMetaData', 'CurrentTrackMetaData'], ['TrackURI', 'CurrentTrackURI'], ['RelTime', 'RelativeTimePosition'], ['AbsTime', 'AbsoluteTimePosition'], ['RelCount', 'RelativeCounterPosition'], ['AbsCount', 'AbsoluteCounterPosition']]),
      action('GetMediaInfo', [], [['NrTracks', 'NumberOfTracks'], ['MediaDuration', 'CurrentMediaDuration'], ['CurrentURI', 'AVTransportURI'], ['CurrentURIMetaData', 'AVTransportURIMetaData'], ['NextURI', 'NextAVTransportURI'], ['NextURIMetaData', 'NextAVTransportURIMetaData'], ['PlayMedium', 'PlaybackStorageMedium'], ['RecordMedium', 'RecordStorageMedium'], ['WriteStatus', 'RecordMediumWriteStatus']]),
      action('GetCurrentTransportActions', [], [['Actions', 'CurrentTransportActions']]),
      action('GetTransportSettings', [], [['PlayMode', 'CurrentPlayMode'], ['RecQualityMode', 'CurrentRecordQualityMode']]),
      action('GetDeviceCapabilities', [], [['PlayMedia', 'PossiblePlaybackStorageMedia'], ['RecMedia', 'PossibleRecordStorageMedia'], ['RecQualityModes', 'PossibleRecordQualityModes']]),
    ], [
      variable('TransportState', 'string', false, ['STOPPED', 'PLAYING', 'PAUSED_PLAYBACK', 'TRANSITIONING', 'NO_MEDIA_PRESENT']),
      variable('TransportStatus', 'string'), variable('TransportPlaySpeed', 'string'), variable('AVTransportURI', 'string'), variable('AVTransportURIMetaData', 'string'),
      variable('NextAVTransportURI', 'string'), variable('NextAVTransportURIMetaData', 'string'), variable('CurrentTrack', 'ui4'), variable('CurrentTrackDuration', 'string'),
      variable('CurrentTrackMetaData', 'string'), variable('CurrentTrackURI', 'string'), variable('RelativeTimePosition', 'string'), variable('AbsoluteTimePosition', 'string'),
      variable('RelativeCounterPosition', 'i4'), variable('AbsoluteCounterPosition', 'i4'), variable('NumberOfTracks', 'ui4'), variable('CurrentMediaDuration', 'string'),
      variable('PlaybackStorageMedium', 'string'), variable('RecordStorageMedium', 'string'), variable('RecordMediumWriteStatus', 'string'), variable('CurrentTransportActions', 'string'),
      variable('CurrentPlayMode', 'string'), variable('CurrentRecordQualityMode', 'string'), variable('PossiblePlaybackStorageMedia', 'string'), variable('PossibleRecordStorageMedia', 'string'),
      variable('PossibleRecordQualityModes', 'string'), variable('LastChange', 'string', true), variable('A_ARG_TYPE_InstanceID', 'ui4'),
      variable('A_ARG_TYPE_SeekMode', 'string', false, ['REL_TIME', 'ABS_TIME']), variable('A_ARG_TYPE_SeekTarget', 'string'),
    ]),
    rc: scpd([
      action('GetVolume', [['Channel', 'A_ARG_TYPE_Channel']], [['CurrentVolume', 'Volume']]), action('SetVolume', [['Channel', 'A_ARG_TYPE_Channel'], ['DesiredVolume', 'Volume']]),
      action('GetMute', [['Channel', 'A_ARG_TYPE_Channel']], [['CurrentMute', 'Mute']]), action('SetMute', [['Channel', 'A_ARG_TYPE_Channel'], ['DesiredMute', 'Mute']]),
    ], [variable('Volume', 'ui2'), variable('Mute', 'boolean'), variable('LastChange', 'string', true), variable('A_ARG_TYPE_Channel', 'string', false, ['Master']), variable('A_ARG_TYPE_InstanceID', 'ui4')]),
    cm: scpd([
      action('GetProtocolInfo', [], [['Source', 'SourceProtocolInfo'], ['Sink', 'SinkProtocolInfo']]),
      action('GetCurrentConnectionIDs', [], [['ConnectionIDs', 'CurrentConnectionIDs']]),
      action('GetCurrentConnectionInfo', [['ConnectionID', 'A_ARG_TYPE_ConnectionID']], [['RcsID', 'A_ARG_TYPE_RcsID'], ['AVTransportID', 'A_ARG_TYPE_AVTransportID'], ['ProtocolInfo', 'A_ARG_TYPE_ProtocolInfo'], ['PeerConnectionManager', 'A_ARG_TYPE_ConnectionManager'], ['PeerConnectionID', 'A_ARG_TYPE_ConnectionID'], ['Direction', 'A_ARG_TYPE_Direction'], ['Status', 'A_ARG_TYPE_ConnectionStatus']]),
    ], ['SourceProtocolInfo', 'SinkProtocolInfo', 'CurrentConnectionIDs', 'A_ARG_TYPE_ConnectionID', 'A_ARG_TYPE_RcsID', 'A_ARG_TYPE_AVTransportID', 'A_ARG_TYPE_ProtocolInfo', 'A_ARG_TYPE_ConnectionManager', 'A_ARG_TYPE_Direction', 'A_ARG_TYPE_ConnectionStatus'].map((v) => variable(v, v.endsWith('ID') && !v.endsWith('IDs') ? 'i4' : 'string'))),
  };

  // ---- state -----------------------------------------------------------------------------------------------------------
  const ours = () => { const playing = now(); return playing?.track?.id === castId && castId ? playing : null; };
  const transportState = () => { const mine = ours(); return !current ? 'NO_MEDIA_PRESENT' : !mine ? 'STOPPED' : mine.playing ? 'PLAYING' : 'PAUSED_PLAYBACK'; };
  const metadata = () => !current ? '' : `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${escapeXml(current.title)}</dc:title><upnp:artist>${escapeXml(current.artist)}</upnp:artist>${current.art ? `<upnp:albumArtURI>${escapeXml(current.art)}</upnp:albumArtURI>` : ''}<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:audio/mpeg:*">${escapeXml(current.uri)}</res></item></DIDL-Lite>`;
  const lastChange = (service) => {
    const values = service === 'rc' ? { Volume: volume.get(), Mute: muted ? 1 : 0 }
      : { TransportState: transportState(), CurrentTrackURI: current?.uri || '', AVTransportURI: current?.uri || '', CurrentTrackDuration: clock(current?.duration), CurrentTrackMetaData: metadata() };
    const ns = service === 'rc' ? 'urn:schemas-upnp-org:metadata-1-0/RCS/' : 'urn:schemas-upnp-org:metadata-1-0/AVT/';
    return `<Event xmlns="${ns}"><InstanceID val="0">${Object.entries(values).map(([k, v]) => `<${k} ${service === 'rc' ? 'channel="Master" ' : ''}val="${escapeXml(v)}"/>`).join('')}</InstanceID></Event>`;
  };
  async function notify(sid, sub) {
    const body = `<?xml version="1.0"?><e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0"><e:property><LastChange>${escapeXml(lastChange(sub.service))}</LastChange></e:property></e:propertyset>`;
    try {
      await fetch(sub.callback, { method: 'NOTIFY', body, signal: AbortSignal.timeout(3000),
        headers: { 'content-type': 'text/xml; charset="utf-8"', nt: 'upnp:event', nts: 'upnp:propchange', sid, seq: String(sub.seq++) } });
    } catch { /* a subscriber that went away expires */ }
  }
  let lastSent = '';
  /** Called when anything may have changed (the page's music reports, volume): subscribers hear about real changes. */
  function changed() {
    const key = `${transportState()}|${current?.uri || ''}|${volume.get()}|${muted}`;
    if (key === lastSent) return;
    lastSent = key;
    for (const [sid, sub] of subscribers) { if (Date.now() > sub.expires) subscribers.delete(sid); else void notify(sid, sub); }
  }

  // ---- actions ---------------------------------------------------------------------------------------------------------
  const actions = {
    async SetAVTransportURI(args) {
      const uri = args.CurrentURI, meta = args.CurrentURIMetaData || '';
      if (!/^https?:\/\//i.test(uri)) throw Object.assign(new Error('Only http and https can be played.'), { code: 714 });
      const art = tag(meta, 'albumArtURI');
      current = { uri, title: tag(meta, 'title') || 'Cast', artist: tag(meta, 'artist') || tag(meta, 'creator') || tag(meta, 'album') || '',
        art: /^https?:\/\//i.test(art) ? art : '', duration: seconds(/duration="([^"]+)"/.exec(meta)?.[1]?.split('.')[0]) || 0,
        // A video (played on the screen): said so by its class or its format, or by the file's ending when there is no metadata.
        video: /videoItem/i.test(tag(meta, 'class')) || /protocolInfo="[^"]*:video\//i.test(meta) || (!meta && /\.(?:mp4|m4v|webm|mov)(?:\?|$)/i.test(uri)) };
      log(`Casting · ${current.title}`);
      // A new address while one of ours plays: it plays at once. Otherwise it waits for Play, as the standard says.
      if (ours()?.playing) castId = await play(current);
      changed();
      return {};
    },
    SetNextAVTransportURI: () => ({}),
    async Play() {
      if (!current) throw Object.assign(new Error('Nothing to play.'), { code: 701 });
      const mine = ours();
      if (mine && !mine.playing) control('resume');
      else if (!mine) castId = await play(current);
      setTimeout(changed, 300);
      return {};
    },
    Pause() { if (ours()) control('pause'); setTimeout(changed, 300); return {}; },
    Stop() { if (ours()) control('stop'); setTimeout(changed, 300); return {}; },
    Next: () => ({}), Previous: () => ({}),
    Seek(args) { const at = seconds(args.Target); if (ours() && Number.isFinite(at)) control('seek', at); return {}; },
    GetTransportInfo: () => ({ CurrentTransportState: transportState(), CurrentTransportStatus: 'OK', CurrentSpeed: '1' }),
    GetPositionInfo() {
      const mine = ours();
      return { Track: current ? 1 : 0, TrackDuration: clock(mine?.duration || current?.duration), TrackMetaData: metadata(), TrackURI: current?.uri || '',
        RelTime: clock(mine?.position), AbsTime: clock(mine?.position), RelCount: 2147483647, AbsCount: 2147483647 };
    },
    GetMediaInfo: () => ({ NrTracks: current ? 1 : 0, MediaDuration: clock(current?.duration), CurrentURI: current?.uri || '', CurrentURIMetaData: metadata(),
      NextURI: '', NextURIMetaData: '', PlayMedium: 'NETWORK', RecordMedium: 'NOT_IMPLEMENTED', WriteStatus: 'NOT_IMPLEMENTED' }),
    GetCurrentTransportActions: () => ({ Actions: ours()?.playing ? 'Pause,Stop,Seek' : 'Play,Stop' }),
    GetTransportSettings: () => ({ PlayMode: 'NORMAL', RecQualityMode: 'NOT_IMPLEMENTED' }),
    GetDeviceCapabilities: () => ({ PlayMedia: 'NETWORK', RecMedia: 'NOT_IMPLEMENTED', RecQualityModes: 'NOT_IMPLEMENTED' }),
    GetVolume: () => ({ CurrentVolume: volume.get() }),
    SetVolume(args) { const level = Number(args.DesiredVolume); if (Number.isFinite(level)) volume.set(Math.max(0, Math.min(100, Math.round(level)))); setTimeout(changed, 100); return {}; },
    GetMute: () => ({ CurrentMute: muted ? 1 : 0 }),
    SetMute(args) { muted = ['1', 'true'].includes(String(args.DesiredMute).toLowerCase()); volume.mute(muted); setTimeout(changed, 100); return {}; },
    GetProtocolInfo: () => ({ Source: '', Sink: SINK }),
    GetCurrentConnectionIDs: () => ({ ConnectionIDs: '0' }),
    GetCurrentConnectionInfo: () => ({ RcsID: 0, AVTransportID: 0, ProtocolInfo: '', PeerConnectionManager: '', PeerConnectionID: -1, Direction: 'Input', Status: 'OK' }),
  };

  const soap = (service, name, values) => `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${name}Response xmlns:u="${SERVICES[service].type}">${Object.entries(values).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('')}</u:${name}Response></s:Body></s:Envelope>`;
  const fault = (code, text) => `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode><errorDescription>${escapeXml(text)}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`;
  const readBody = (request) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    request.on('data', (chunk) => { size += chunk.length; if (size > 256_000) { reject(new Error('too big')); request.destroy(); } else chunks.push(chunk); });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); request.on('error', reject);
  });

  /** Requests under /dlna/. */
  async function handle(request, response) {
    const path = (request.url || '').split('?')[0], xml = (status, body) => { response.writeHead(status, { 'content-type': 'text/xml; charset="utf-8"', 'cache-control': 'no-store' }); response.end(body); };
    if (request.method === 'GET' && path === '/dlna/device.xml') return xml(200, description());
    const scpdMatch = /^\/dlna\/(avt|rc|cm)\.xml$/.exec(path);
    if (request.method === 'GET' && scpdMatch) return xml(200, SCPD[scpdMatch[1]]);
    const control = /^\/dlna\/(avt|rc|cm)\/control$/.exec(path);
    if (request.method === 'POST' && control) {
      const service = control[1], body = await readBody(request).catch(() => '');
      // The action is named in the SOAPACTION header ("urn:...:AVTransport:1#Play"), and again in the body.
      const name = String(request.headers.soapaction || '').replace(/"/g, '').split('#')[1] || /<(?:[\w-]+:)?Body>\s*<(?:[\w-]+:)?(\w+)/.exec(body)?.[1] || '';
      const run = actions[name];
      if (!run) return xml(500, fault(401, 'Invalid Action'));
      const args = {};
      for (const m of body.matchAll(/<([A-Za-z]+)>([\s\S]*?)<\/\1>/g)) args[m[1]] = unescapeXml(m[2]);
      for (const m of body.matchAll(/<([A-Za-z]+)\s*\/>/g)) args[m[1]] ??= '';
      try { return xml(200, soap(service, name, await run(args))); }
      catch (error) { return xml(500, fault(error.code || 501, error.message)); }
    }
    const event = /^\/dlna\/(avt|rc|cm)\/event$/.exec(path);
    if (event && request.method === 'SUBSCRIBE') {
      const sid = request.headers.sid || `uuid:${randomUUID()}`, callback = /<([^>]+)>/.exec(request.headers.callback || '')?.[1];
      const seconds = Math.min(3600, Number(/Second-(\d+)/i.exec(request.headers.timeout || '')?.[1]) || 1800);
      const known = subscribers.get(sid);
      if (!known && !/^http:\/\//.test(callback || '')) { response.writeHead(412); return response.end(); }
      if (known) known.expires = Date.now() + seconds * 1000;
      else subscribers.set(sid, { service: event[1], callback, expires: Date.now() + seconds * 1000, seq: 0 });
      response.writeHead(200, { sid, timeout: `Second-${seconds}`, server: 'Linux/4.9 UPnP/1.0 jaxels/0.1' }); response.end();
      if (!known) setTimeout(() => { const sub = subscribers.get(sid); if (sub) void notify(sid, sub); }, 200);
      return;
    }
    if (event && request.method === 'UNSUBSCRIBE') { subscribers.delete(request.headers.sid); response.writeHead(200); return response.end(); }
    response.writeHead(404); response.end();
  }

  // ---- found on the network --------------------------------------------------------------------------------------------
  let socket = null, timer = 0;
  const notifyAll = (nts) => {
    if (!socket) return;
    for (const nt of ['upnp:rootdevice', udn, DEVICE, ...Object.values(SERVICES).map((s) => s.type)]) {
      const message = ['NOTIFY * HTTP/1.1', `HOST: ${SSDP.address}:${SSDP.port}`, 'CACHE-CONTROL: max-age=1800', `LOCATION: ${location()}`, `NT: ${nt}`, `NTS: ${nts}`,
        'SERVER: Linux/4.9 UPnP/1.0 jaxels/0.1', `USN: ${nt === udn ? udn : `${udn}::${nt}`}`, '', ''].join('\r\n');
      socket.send(message, SSDP.port, SSDP.address, () => {});
    }
  };
  function start() {
    if (!ssdp || socket) return;
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', (error) => { log(`Casting · ${error.message}`); socket?.close(); socket = null; });
    socket.on('message', (message, from) => {
      const text = message.toString('utf8');
      if (!/^M-SEARCH \* HTTP\/1\.1/i.test(text)) return;
      const st = /^ST:\s*(.+?)\s*$/im.exec(text)?.[1] || '', reply = searchReply(st, { location: location(), udn });
      // Answered within MX seconds; at once is allowed.
      if (reply) socket?.send(reply, from.port, from.address, () => {});
    });
    socket.bind(SSDP.port, () => {
      try { socket.addMembership(SSDP.address, lanAddress() || undefined); socket.setMulticastTTL(2); } catch (error) { log(`Casting · ${error.message}`); }
      notifyAll('ssdp:alive');
      timer = setInterval(() => notifyAll('ssdp:alive'), 5 * 60_000);
    });
  }
  function stop() { clearInterval(timer); if (socket) { notifyAll('ssdp:byebye'); setTimeout(() => { socket?.close(); socket = null; }, 200); } }

  return { handle, start, stop, changed, udn, get current() { return current; } };
}
