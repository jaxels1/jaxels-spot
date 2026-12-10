// jaxels in Home Assistant as a device of its own (settings mqtt: { url, username, key }), through MQTT discovery: Home
// Assistant finds the entities by itself once its MQTT integration uses the same broker. From Home Assistant (its
// dashboards, automations, voice) you can then:
//   set the volume; turn every alarm off for a while (kept) and back on; turn bedtime on or off; choose the night screen, night clock style and its brightness; set the wake
//   word sensitivity; stop a ringing alarm; say "goodnight" or "good morning" to the screen; open a glance screen
//   (weather, rain map, calendar, home); and make jaxels say something (Announce: the text is spoken on the Spot);
//   change one alarm's time or turn it alone off (each alarm has its own time and switch, made and removed with it),
//   and add one (New alarm)
// and it shows the next alarm and what is playing. When jaxels goes offline, its broker's last will marks it unavailable.
import { createMqtt } from './mqtt.mjs';

const PREFIX = 'homeassistant';
const NIGHT_SCREENS = ['off', 'dark', 'clock'], CLOCKS = ['eyes', 'red', 'moon', 'hands'], LEVELS = ['auto', ...Array.from({ length: 10 }, (_, i) => String(i + 1))];
const GLANCES = ['weather', 'radar', 'calendar', 'home'];
const TIME = '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';
/** "7:05" -> { hour: 7, minute: 5 }, or null. */
export function readTime(text) { const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(String(text)); return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null; }
const hhmm = (a) => `${String(a.hour).padStart(2, '0')}:${String(a.minute).padStart(2, '0')}`;

/** The discovery messages for a device: [[topic, config]]. base is jaxels/<id>. */
export function discovery({ id, name, version, base }) {
  const device = { identifiers: [`jaxels_${id}`], name, manufacturer: 'jaxels', model: 'Echo Spot (jaxels)', sw_version: version };
  // Entity ids from the speaker's name ("Kitchen Spot" -> number.kitchen_spot_volume), so two Spots in one home read apart.
  const slug = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'jaxels';
  const common = (key, title, extra) => ({ name: title, unique_id: `jaxels_${id}_${key}`, object_id: `${slug}_${key}`, availability_topic: `${base}/status`, device, ...extra });
  const entity = (domain, key, title, extra) => [`${PREFIX}/${domain}/jaxels_${id}/${key}/config`, common(key, title, extra)];
  return [
    entity('number', 'volume', 'Volume', { command_topic: `${base}/volume/set`, state_topic: `${base}/volume`, min: 0, max: 100, step: 1, unit_of_measurement: '%', icon: 'mdi:volume-high' }),
    entity('switch', 'alarms', 'Alarms', { command_topic: `${base}/alarms/set`, state_topic: `${base}/alarms`, payload_on: 'ON', payload_off: 'OFF', icon: 'mdi:alarm' }),
    entity('switch', 'bedtime', 'Bedtime', { command_topic: `${base}/bedtime/set`, state_topic: `${base}/bedtime`, payload_on: 'ON', payload_off: 'OFF', icon: 'mdi:weather-night' }),
    entity('select', 'night_screen', 'Night screen', { command_topic: `${base}/night_screen/set`, state_topic: `${base}/night_screen`, options: NIGHT_SCREENS, entity_category: 'config', icon: 'mdi:monitor' }),
    entity('select', 'night_clock', 'Night clock style', { command_topic: `${base}/night_clock/set`, state_topic: `${base}/night_clock`, options: CLOCKS, entity_category: 'config', icon: 'mdi:clock-outline' }),
    entity('select', 'night_brightness', 'Night clock brightness', { command_topic: `${base}/night_brightness/set`, state_topic: `${base}/night_brightness`, options: LEVELS, entity_category: 'config', icon: 'mdi:brightness-4' }),
    entity('select', 'wake_sensitivity', 'Wake word sensitivity', { command_topic: `${base}/wake_sensitivity/set`, state_topic: `${base}/wake_sensitivity`, options: ['low', 'normal', 'high'], entity_category: 'config', icon: 'mdi:ear-hearing' }),
    entity('select', 'glance', 'Show on screen', { command_topic: `${base}/glance/set`, state_topic: `${base}/glance`, options: ['face', ...GLANCES], icon: 'mdi:monitor-dashboard' }),
    entity('button', 'stop_alarm', 'Stop alarm', { command_topic: `${base}/stop_alarm/press`, icon: 'mdi:alarm-off' }),
    entity('button', 'goodnight', 'Goodnight', { command_topic: `${base}/goodnight/press`, icon: 'mdi:sleep' }),
    entity('button', 'good_morning', 'Good morning', { command_topic: `${base}/good_morning/press`, icon: 'mdi:white-balance-sunny' }),
    entity('text', 'new_alarm', 'New alarm', { command_topic: `${base}/new_alarm/set`, state_topic: `${base}/new_alarm`, min: 0, max: 5, pattern: `${TIME.slice(0, -1)}|^$`, icon: 'mdi:alarm-plus' }),
    entity('text', 'announce', 'Announce', { command_topic: `${base}/announce/set`, state_topic: `${base}/announce`, max: 200, icon: 'mdi:bullhorn' }),
    entity('sensor', 'next_alarm', 'Next alarm', { state_topic: `${base}/next_alarm`, device_class: 'timestamp', icon: 'mdi:alarm' }),
    entity('sensor', 'now_playing', 'Now playing', { state_topic: `${base}/now_playing`, icon: 'mdi:music' }),
    // On the Spot only (the launcher's updater, Updater.java): the installed and latest version, and Install checks now
    // (a newer signed release installs by itself, as it does every 6 hours).
    ...(version ? [entity('update', 'firmware', 'Firmware', { state_topic: `${base}/firmware`, command_topic: `${base}/firmware/install`, payload_install: 'install', device_class: 'firmware', entity_category: 'config', title: 'jaxels' })] : []),
  ];
}

/**
 * The bridge. config() the settings now; save(patch) saves settings (and tells the pages); state() gives
 * { volume, playing: { title, artist } | null, nextAlarm: ms | null, latest: version | '' }; act(kind, data) does the
 * rest on the pages: 'volume', 'ring-stop', 'bedtime' (night/morning), 'glance', 'announce', 'update', 'alarms' (all on or off),
 * 'alarm-time' { id, hour, minute }, 'alarm-on' { id, on }, 'alarm-new' { hour, minute }. state().alarms: the waiting
 * alarms, [{ id, hour, minute, label, on }].
 */
/** One alarm's own entities (its time and its switch), numbered by when it was made; [] config bodies remove them. */
export function alarmDiscovery({ id, name, base, alarm, index, remove = false }) {
  const device = { identifiers: [`jaxels_${id}`] };
  const slug = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'jaxels';
  const key = `alarm_${alarm.id}`, title = `Alarm ${index + 1}${alarm.label && alarm.label.toLowerCase() !== 'alarm' ? ` (${alarm.label})` : ''}`;
  const common = (k, t, extra) => ({ name: t, unique_id: `jaxels_${id}_${k}`, object_id: `${slug}_${k}`, availability_topic: `${base}/status`, device, ...extra });
  return [
    [`${PREFIX}/text/jaxels_${id}/${key}/config`, remove ? '' : common(key, `${title} time`, { command_topic: `${base}/${key}/set`, state_topic: `${base}/${key}`, min: 4, max: 5, pattern: TIME, icon: 'mdi:alarm' })],
    [`${PREFIX}/switch/jaxels_${id}/${key}_on/config`, remove ? '' : common(`${key}_on`, title, { command_topic: `${base}/${key}_on/set`, state_topic: `${base}/${key}_on`, payload_on: 'ON', payload_off: 'OFF', icon: 'mdi:alarm-check' })],
  ];
}

export function createHaMqtt({ id, version = '', config, save, state, act, log = () => {} }) {
  let client = null, signature = '', timer = 0, base = '', last = new Map(), shown = new Map(); // alarm id -> its title in Home Assistant
  function publishState(force = false) {
    if (!client?.ready) return;
    const c = config(), now = state();
    const values = {
      volume: String(Math.round(now.volume ?? 50)), alarms: now.alarmsOn === false ? 'OFF' : 'ON', bedtime: c.bedtime?.on ? 'ON' : 'OFF',
      night_screen: c.bedtime?.screen || 'off', night_clock: c.bedtime?.clock || 'eyes', night_brightness: String(c.bedtime?.level ?? 'auto'),
      wake_sensitivity: c.wakeSensitivity || 'normal', glance: now.glance || 'face',
      next_alarm: now.nextAlarm ? new Date(now.nextAlarm).toISOString() : 'unknown',
      now_playing: now.playing ? [now.playing.title, now.playing.artist].filter(Boolean).join(' — ').slice(0, 250) : 'Nothing',
      ...(version ? { firmware: JSON.stringify({ installed_version: version, latest_version: now.latest || version }) } : {}),
    };
    // Each waiting alarm: its entities when it is new (or renumbered), then its time and switch; a gone one is removed.
    const alarms = [...(now.alarms || [])].sort((a, b) => a.id - b.id), name = c.spotify?.name || 'Jaxels';
    alarms.forEach((alarm, index) => {
      const title = `${index}:${alarm.label}`;
      if (force || shown.get(alarm.id) !== title) {
        for (const [topic, body] of alarmDiscovery({ id, name, base, alarm, index })) client.publish(topic, JSON.stringify(body), true);
        shown.set(alarm.id, title);
      }
      values[`alarm_${alarm.id}`] = hhmm(alarm); values[`alarm_${alarm.id}_on`] = alarm.on === false ? 'OFF' : 'ON';
    });
    for (const gone of [...shown.keys()].filter((key) => !alarms.some((a) => a.id === key))) {
      for (const [topic] of alarmDiscovery({ id, name, base, alarm: { id: gone }, index: 0, remove: true })) client.publish(topic, '', true);
      for (const key of [`alarm_${gone}`, `alarm_${gone}_on`]) { client.publish(`${base}/${key}`, '', true); last.delete(key); }
      shown.delete(gone);
    }
    for (const [key, value] of Object.entries(values)) {
      if (!force && last.get(key) === value) continue;
      last.set(key, value); client.publish(`${base}/${key}`, value, true);
    }
  }
  function command(topic, payload) {
    const key = topic.slice(base.length + 1).replace(/\/(set|press|install)$/, ''), c = config(), value = String(payload).trim();
    if (key === 'volume') { const level = Math.round(Number(value)); if (level >= 0 && level <= 100) act('volume', level); }
    else if (key === 'alarms' && ['ON', 'OFF'].includes(value)) act('alarms', value === 'ON');
    else if (key === 'bedtime' && ['ON', 'OFF'].includes(value)) save({ bedtime: { ...c.bedtime, on: value === 'ON' } });
    else if (key === 'night_screen' && NIGHT_SCREENS.includes(value)) save({ bedtime: { ...c.bedtime, screen: value } });
    else if (key === 'night_clock' && CLOCKS.includes(value)) save({ bedtime: { ...c.bedtime, clock: value } });
    else if (key === 'night_brightness' && LEVELS.includes(value)) save({ bedtime: { ...c.bedtime, level: value } });
    else if (key === 'wake_sensitivity' && ['low', 'normal', 'high'].includes(value)) save({ wakeSensitivity: value });
    else if (key === 'glance' && ['face', ...GLANCES].includes(value)) act('glance', value);
    else if (key === 'stop_alarm') act('ring-stop');
    else if (key === 'goodnight') act('bedtime', 'night');
    else if (key === 'good_morning') act('bedtime', 'morning');
    else if (key === 'firmware' && version) act('update');
    else if (/^alarm_\d+$/.test(key) && readTime(value)) act('alarm-time', { id: Number(key.slice(6)), ...readTime(value) });
    else if (/^alarm_\d+_on$/.test(key) && ['ON', 'OFF'].includes(value)) act('alarm-on', { id: Number(key.slice(6, -3)), on: value === 'ON' });
    else if (key === 'new_alarm' && readTime(value)) act('alarm-new', readTime(value));
    else if (key === 'announce' && value) { act('announce', value.slice(0, 200)); client.publish(`${base}/announce`, value.slice(0, 200), true); }
    else return;
    log(`Home Assistant · ${key}${value && key !== 'announce' ? ` ${value}` : ''}`);
    setTimeout(() => publishState(), 300);
  }
  return {
    /** (Re)connects after the MQTT settings change (nothing when they are blank); otherwise sends what changed. */
    apply() {
      const c = config(), m = c.mqtt || {}, name = c.spotify?.name || 'Jaxels';
      const next = m.url ? JSON.stringify([m.url, m.username, m.key, name]) : '';
      // The same broker: settings may still have changed (bedtime, night clock), so they show at once, not at the next 15 s.
      if (next === signature) { publishState(); return; }
      signature = next; client?.stop(); client = null; clearInterval(timer); last = new Map(); shown = new Map();
      if (!next) return;
      base = `jaxels/${id}`;
      try {
        client = createMqtt({ url: m.url, username: m.username || '', password: m.key || '', id: `jaxels-${id}`, log,
          will: { topic: `${base}/status`, payload: 'offline', retain: true },
          onConnect() {
            for (const [topic, body] of discovery({ id, name, version, base })) client.publish(topic, JSON.stringify(body), true);
            client.publish(`${base}/status`, 'online', true);
            client.subscribe([`${base}/+/set`, `${base}/+/press`, `${base}/+/install`]);
            publishState(true);
          },
          onMessage: command });
        timer = setInterval(() => publishState(), 15_000);
      } catch (error) { log(`MQTT · ${error.message}`); }
    },
    /** Something shown in Home Assistant changed (music, volume, alarms): send it now. */
    changed() { publishState(); },
    get connected() { return Boolean(client?.ready); },
    stop() { clearInterval(timer); client?.stop(); client = null; signature = ''; },
  };
}
