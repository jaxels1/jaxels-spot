// Glance screens on the round display (lib/glance.mjs gives their data): weather, the rain map, the calendar and the
// home's devices. Opened by voice ("show the weather") or by swiping sideways on the face; a sideways swipe moves to the
// next one and past the last back to the face. A tap on anything that is not a tile closes it, and so does a minute
// with no touch.
//   weather   the weather outside as a moving sky (weather-sky.mjs) behind one big temperature, the weather in a word
//             with today's high and low, and one line on rain or snow in the next 12 hours, with those hours as 12
//             small lights (a warning, when there is one, takes the line's place)
//   radar     the last hour of rain over a dark map, looping, home as a dot in the middle
//   calendar  today and tomorrow, the next thing largest
//   home      round tiles by area; a tap switches one
//   todo      a to-do or shopping list (lib/todo.mjs); a tap ticks a thing off, or back
//   alarms    the alarms waiting: a tap on one changes its time and days (and Skip there passes over its next ringing),
//             the switch turns it off for a while and back on, × removes it, + adds one (server.mjs /api/glance/alarm)

import { locale } from './i18n.mjs';
import { startSky } from './weather-sky.mjs';
export const ORDER = ['weather', 'radar', 'calendar', 'alarms', 'todo', 'home'];
const IDLE_MS = 60_000, FRAME_MS = 650, SIZE = 480;

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const WET = new Set(['rain', 'snow', 'storm']);
/** An hour of the place's day (0-23) as the screen's language writes it: "5 PM", "17:00". */
const hourWords = (hour) => {
  const at = new Date(2000, 0, 1, hour), twelve = new Intl.DateTimeFormat(locale(), { hour: 'numeric' }).resolvedOptions().hour12;
  return at.toLocaleTimeString(locale(), twelve ? { hour: 'numeric' } : { hour: '2-digit', minute: '2-digit' });
};
/** The one line under the temperature: rain or snow now and until when, or from when, or none in the next 12 hours. */
export function soonLine(w) {
  const wet = (h) => h.rain >= 50 || WET.has(h.icon), snowy = (h) => h.icon === 'snow';
  const hours = w.hours || [];
  if (w.now.raining || WET.has(w.now.icon)) {
    const word = w.now.icon === 'snow' ? 'Snow' : 'Rain', dry = hours.findIndex((h, i) => i > 0 && !wet(h));
    return { kind: word === 'Snow' ? 'snow' : 'rain', text: dry > 0 ? `${word} until ${hourWords(hours[dry].hour)}` : `${word} for the next 12 hours` };
  }
  const first = hours.findIndex((h, i) => i > 0 && wet(h));
  if (first < 0) return { kind: 'dry', text: 'Dry for the next 12 hours' };
  const word = snowy(hours[first]) ? 'Snow' : 'Rain';
  return { kind: word === 'Snow' ? 'snow' : 'rain', text: `${word} from ${hourWords(hours[first].hour)}` };
}

/** The weather screen's markup: the sky (started by startSky once it is in the page), the temperature, the weather in
 *  a word with today's high and low, and the line on rain with the next 12 hours as lights (the first one is now). */
export function weatherMarkup(w, unitMark = '°') {
  const today = w.days?.[0], soon = soonLine(w), words = String(w.now.words || '');
  const strength = /heavy/i.test(words) ? 'heavy' : /drizzle/i.test(words) ? 'light' : 'normal';
  const lights = (w.hours || []).map((h, i) => `<i class="${i === 0 ? 'now' : h.rain >= 50 || WET.has(h.icon) ? (h.icon === 'snow' ? 'snow' : 'wet') : ''}"></i>`).join('');
  const alert = w.alerts?.[0];
  const bottom = alert
    ? `<div class="g-alert ${esc(alert.level)}" translate="no">⚠ ${esc(alert.event)}${alert.until ? ` · ${esc(new Date(alert.until).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}` : ''}</div>`
    : `<div class="g-soon-words ${soon.kind}">${esc(soon.text)}</div>`;
  return `<canvas class="g-sky" width="${SIZE}" height="${SIZE}" aria-hidden="true" data-sky="${esc(w.now.icon)}" data-day="${w.now.day === false ? 0 : 1}" data-strength="${strength}" data-wind="${Number(w.now.wind) || 0}"></canvas>`
    + `<div class="g-weather-mid"><div class="g-temp">${esc(w.now.temp)}${unitMark}</div><div class="g-word">${esc(words)}</div>`
    + (today ? `<div class="g-hl">${esc(today.max)}° / ${esc(today.min)}°</div>` : '') + '</div>'
    + `<div class="g-soon">${bottom}<div class="g-lights">${lights}</div></div>`;
}

/** Tile numbers for a place at a zoom (Web Mercator, as map tiles are cut), with the place's pixel inside its tile. */
export function tileOf(latitude, longitude, zoom) {
  const n = 2 ** zoom, lat = latitude * Math.PI / 180;
  const x = (longitude + 180) / 360 * n, y = (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n;
  return { x: Math.floor(x), y: Math.floor(y), px: (x % 1) * 256, py: (y % 1) * 256 };
}

export function calendarMarkup(c, now = new Date()) {
  if (c.view === 'week') return weekMarkup(c, now);
  if (c.view === 'month') return monthMarkup(c, now);
  if (!c.events.length) return `<div class="g-title">${esc(now.toLocaleDateString(locale(), { weekday: 'long', month: 'short', day: 'numeric' }))}</div><div class="g-empty">${c.calendars ? 'Nothing on today or tomorrow' : 'No calendars in Home Assistant yet'}</div>`;
  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
  let tomorrowShown = false;
  const rows = c.events.map((event, i) => {
    const tomorrow = event.start > endOfToday.getTime();
    const split = tomorrow && !tomorrowShown ? (tomorrowShown = true, '<div class="g-split">Tomorrow</div>') : '';
    const time = event.allDay ? 'All day' : new Date(event.start).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    return `${split}<div class="g-event${i === 0 ? ' first' : ''}"><span class="g-when">${esc(time)}</span><span class="g-what">${esc(event.title)}${event.where ? `<small>${esc(event.where)}</small>` : ''}</span></div>`;
  }).join('');
  return `<div class="g-title">${esc(now.toLocaleDateString(locale(), { weekday: 'long', month: 'short', day: 'numeric' }))}</div><div class="g-events">${rows}</div>`;
}

/** A list's markup: its things to tap, the ticked ones struck through at the end. */
export function todoMarkup(t) {
  const title = t.list === 'shopping' ? 'Shopping list' : t.list === 'to-do' ? 'To-do list' : t.list.charAt(0).toUpperCase() + t.list.slice(1);
  const items = [...t.items.filter((item) => !item.done), ...t.items.filter((item) => item.done)].slice(0, 9);
  const rows = items.map((item) => `<button type="button" class="g-todo${item.done ? ' done' : ''}" data-text="${esc(item.text)}"><i aria-hidden="true"></i><span class="g-what">${esc(item.text)}</span></button>`).join('');
  return `<div class="g-title"${/list$/.test(title) ? '' : ' translate="no"'}>${esc(title)}</div>${rows ? `<div class="g-todos" data-list="${esc(t.list)}">${rows}</div>` : '<div class="g-empty">Nothing on this list</div>'}${t.items.length > items.length ? `<div class="g-more">and ${t.items.length - items.length} more</div>` : ''}`;
}

// Alarms: a time in the locale's own way, and its days ("Weekdays", "Mon, Wed", "Tomorrow").
const twelveHour = () => /(?:AM|PM|am|pm)/.test(new Date(2000, 0, 1, 15).toLocaleTimeString(locale(), { hour: 'numeric' }));
function alarmTime(hour, minute) {
  const text = new Date(2000, 0, 1, hour, minute).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  const m = /^(.*?)\s*([AaPp]\.?\s?[Mm]\.?)$/.exec(text);
  return m ? `${esc(m[1])}<small>${esc(m[2])}</small>` : esc(text);
}
const weekStart = () => /^en-US|^ja|^zh/.test(locale()) ? 0 : 1;
const dayName = (day, style = 'short') => new Date(2026, 1, 1 + day).toLocaleDateString(locale(), { weekday: style }); // 1 Feb 2026 was a Sunday
function alarmDays(a, now) {
  const days = a.days || [];
  if (days.length === 7) return 'Every day';
  if (days.join() === '1,2,3,4,5') return 'Weekdays';
  if (days.join() === '0,6') return 'Weekends';
  const next = new Date(a.due), today = new Date(now); today.setHours(0, 0, 0, 0);
  const inDays = Math.round((new Date(next).setHours(0, 0, 0, 0) - today) / 864e5);
  const when = inDays === 0 ? 'Today' : inDays === 1 ? 'Tomorrow' : dayName(next.getDay());
  if (!days.length) return when;
  const order = [...days].sort((x, y) => ((x - weekStart() + 7) % 7) - ((y - weekStart() + 7) % 7));
  return order.map((d) => dayName(d)).join(', ');
}
export function alarmsMarkup(list, now = new Date()) {
  const rows = list.slice(0, 4).map((a) => `<div class="g-alarm${a.on === false ? ' off' : ''}"><button type="button" class="g-alarm-time" data-act="edit" data-id="${a.id}">${alarmTime(a.hour, a.minute)}</button>`
    + `<span class="g-alarm-days">${esc(a.on === false ? 'Turned off' : alarmDays(a, now))}</span>`
    + `<button type="button" class="g-switch" role="switch" aria-checked="${a.on !== false}" aria-label="Alarm on" data-act="toggle" data-id="${a.id}"><i></i></button>`
    + `<button type="button" class="g-del" data-act="remove" data-id="${a.id}" aria-label="Delete">×</button></div>`).join('');
  return `<div class="g-title">Alarms</div>${rows ? `<div class="g-alarms">${rows}</div>` : '<div class="g-empty">No alarms</div>'}`
    + `${list.length > 4 ? `<div class="g-more">and ${list.length - 4} more</div>` : ''}<button type="button" class="g-add" data-act="add" aria-label="New alarm">+</button>`;
}
export function alarmEditMarkup(e) {
  const twelve = twelveHour(), shown = twelve ? (e.hour % 12 || 12) : String(e.hour).padStart(2, '0');
  const chips = Array.from({ length: 7 }, (_, i) => (i + weekStart()) % 7).map((d) => `<button type="button" data-act="day" data-day="${d}" class="${e.days.has(d) ? 'on' : ''}" aria-pressed="${e.days.has(d)}" aria-label="${esc(dayName(d, 'long'))}">${esc(dayName(d, 'narrow'))}</button>`).join('');
  return `<div class="g-title">${e.id ? 'Alarm' : 'New alarm'}</div><div class="g-set">`
    + `<div class="g-spin"><button type="button" data-act="hour" data-step="1" aria-label="Later hour">▲</button><b class="g-hour">${shown}</b><button type="button" data-act="hour" data-step="-1" aria-label="Earlier hour">▼</button></div>`
    + `<span class="g-colon">:</span><div class="g-spin"><button type="button" data-act="minute" data-step="5" aria-label="5 minutes later">▲</button><b class="g-minute">${String(e.minute).padStart(2, '0')}</b><button type="button" data-act="minute" data-step="-5" aria-label="5 minutes earlier">▼</button></div>`
    + (twelve ? `<button type="button" class="g-ampm" data-act="ampm">${e.hour < 12 ? 'AM' : 'PM'}</button>` : '')
    + `</div><div class="g-weekdays">${chips}</div><div class="g-note">${e.days.size ? 'Repeats on the lit days' : 'Rings once · tap days to repeat'}</div>`
    + `<div class="g-edit-actions">${e.id ? '<button type="button" class="danger" data-act="remove">Delete</button>' : ''}${e.repeats ? '<button type="button" data-act="skip">Skip next</button>' : ''}<button type="button" data-act="cancel">Cancel</button><button type="button" class="primary" data-act="save">Save</button></div>`;
}

// The next seven days: each day with something on it, its things under it.
function weekMarkup(c, now) {
  const title = '<div class="g-title" data-view="week">Next 7 days</div>';
  if (!c.events.length) return `${title}<div class="g-empty">Nothing in the next 7 days</div>`;
  let day = '', rows = 0;
  const parts = [];
  for (const event of c.events) {
    if (rows >= 9) break;
    const name = new Date(event.start).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'short' });
    if (name !== day) { day = name; parts.push(`<div class="g-split">${esc(name)}</div>`); }
    const time = event.allDay ? 'All day' : new Date(event.start).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    parts.push(`<div class="g-event"><span class="g-when">${esc(time)}</span><span class="g-what">${esc(event.title)}</span></div>`); rows++;
  }
  return `${title}<div class="g-events g-week">${parts.join('')}</div>`;
}
// This month as a grid, a dot under each day with something on it, today ringed; the next thing under the grid.
function monthMarkup(c, now) {
  const first = new Date(c.from || new Date(now.getFullYear(), now.getMonth(), 1)), month = first.getMonth();
  const monday = !/^en-US|^ja|^zh/.test(locale());
  const lead = (first.getDay() + (monday ? 6 : 0)) % 7;
  const busy = new Set(c.events.flatMap((event) => {
    const days = [], d = new Date(event.start); d.setHours(0, 0, 0, 0);
    for (let n = 0; n < 31 && d.getTime() < Math.max(event.end, event.start + 1); n++, d.setDate(d.getDate() + 1)) if (d.getMonth() === month) days.push(d.getDate());
    return days;
  }));
  const names = Array.from({ length: 7 }, (_, i) => new Date(2026, 1, (monday ? 2 : 1) + i).toLocaleDateString(locale(), { weekday: 'narrow' }));
  const cells = [...names.map((n) => `<b>${esc(n)}</b>`), ...Array(lead).fill('<span></span>')];
  for (let d = 1; new Date(first.getFullYear(), month, d).getMonth() === month; d++) {
    const today = now.getMonth() === month && now.getFullYear() === first.getFullYear() && now.getDate() === d;
    cells.push(`<span class="${today ? 'today' : ''}${busy.has(d) ? ' busy' : ''}">${d}</span>`);
  }
  const next = c.events.find((event) => event.end > now.getTime());
  const when = next && (next.allDay ? new Date(next.start).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' })
    : new Date(next.start).toLocaleString(locale(), { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
  return `<div class="g-title" data-view="month">${esc(first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' }))}</div><div class="g-month">${cells.join('')}</div>`
    + (next ? `<div class="g-next"><span class="g-when">${esc(when)}</span> <span class="g-what">${esc(next.title)}</span></div>` : '');
}

export function homeMarkup(h) {
  if (!h.tiles.length) return '<div class="g-title">Home</div><div class="g-empty">No lights or switches in Home Assistant yet</div>';
  let area = null;
  const tiles = h.tiles.map((tile) => {
    const head = tile.area !== area ? (area = tile.area, `<div class="g-area">${esc(tile.area || 'Other')}</div>`) : '';
    const state = tile.domain === 'climate' ? (tile.temp != null ? `${Math.round(tile.temp)}°` : tile.state) : tile.domain === 'lock' ? tile.state : tile.domain === 'scene' ? 'scene' : tile.state;
    return `${head}<button type="button" class="g-tile${tile.on ? ' on' : ''}" data-entity="${esc(tile.entity)}" data-domain="${esc(tile.domain)}"><span class="g-tile-name">${esc(tile.name)}</span><span class="g-tile-state">${esc(state)}</span></button>`;
  }).join('');
  return `<div class="g-title">Home</div><div class="g-tiles">${tiles}</div>${h.more ? `<div class="g-more">and ${h.more} more in Home Assistant</div>` : ''}`;
}

export function createGlance({ element, fetchJson, post, onChange = () => {}, log = () => {} }) {
  let kind = '', idle = 0, loop = 0, opened = 0, sky = null;
  const stopSky = () => { sky?.stop(); sky = null; };
  const close = () => {
    if (!kind) return;
    kind = ''; clearTimeout(idle); clearInterval(loop); stopSky();
    element.hidden = true; element.replaceChildren(); onChange(false);
  };
  const touch = () => { clearTimeout(idle); idle = setTimeout(close, IDLE_MS); };
  function radar(data) {
    const zoom = data.zoom, home = tileOf(data.latitude, data.longitude, zoom);
    // 3 by 3 tiles with home's tile in the middle, moved so home is at the screen's centre.
    const left = SIZE / 2 - 256 - home.px, top = SIZE / 2 - 256 - home.py;
    // Placed from script: the page's content security policy does not allow style attributes in markup.
    const grid = (holder, layer, frame = '') => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = (home.x + dx + 2 ** zoom) % 2 ** zoom, y = home.y + dy, image = new Image(256, 256);
        image.alt = ''; image.draggable = false; image.decoding = 'async';
        image.style.left = `${Math.round(left + (dx + 1) * 256)}px`; image.style.top = `${Math.round(top + (dy + 1) * 256)}px`;
        image.src = `/api/glance/tile/${layer}/${frame ? frame + '/' : ''}${zoom}/${x}/${y}`;
        holder.append(image);
      }
    };
    element.innerHTML = `<div class="g-map"><div class="g-base"></div><div class="g-home-dot"></div></div><div class="g-radar-time"></div><div class="g-credit">${esc(data.credit)}</div>`;
    const map = element.querySelector('.g-map');
    grid(element.querySelector('.g-base'), 'base');
    const layers = data.frames.map((frame) => { const layer = document.createElement('div'); layer.className = 'g-frame'; grid(layer, 'radar', frame.id); map.insertBefore(layer, map.lastChild); return layer; });
    const label = element.querySelector('.g-radar-time');
    let at = layers.length - 1;
    const show = () => {
      layers.forEach((layer, i) => { layer.style.opacity = i === at ? '.78' : '0'; });
      const minutes = Math.round((Date.now() / 1000 - data.frames[at].time) / 60);
      label.textContent = minutes <= 5 ? 'Now' : `${minutes} min ago`;
    };
    show();
    loop = setInterval(() => { at = (at + 1) % layers.length; show(); }, FRAME_MS);
  }
  let list = '', view = 'day', alarmList = [], editing = null;
  const alarmsView = () => { element.innerHTML = editing ? alarmEditMarkup(editing) : alarmsMarkup(alarmList); };
  async function alarmAct(button) {
    const act = button.dataset.act, id = Number(button.dataset.id) || editing?.id || 0;
    if (act === 'add') editing = { id: 0, hour: 7, minute: 0, days: new Set() };
    else if (act === 'edit') { const a = alarmList.find((x) => x.id === id); if (a) editing = { id: a.id, hour: a.hour, minute: a.minute, days: new Set(a.days), repeats: a.days.length > 0 && a.on !== false }; }
    else if (act === 'hour') editing.hour = (editing.hour + Number(button.dataset.step) + 24) % 24;
    else if (act === 'minute') editing.minute = (Math.round(editing.minute / 5) * 5 + Number(button.dataset.step) + 60) % 60;
    else if (act === 'ampm') editing.hour = (editing.hour + 12) % 24;
    else if (act === 'day') { const d = Number(button.dataset.day); if (editing.days.has(d)) editing.days.delete(d); else editing.days.add(d); }
    else if (act === 'cancel') editing = null;
    else {
      const body = act === 'save' ? { action: editing.id ? 'change' : 'add', id: editing.id, hour: editing.hour, minute: editing.minute, days: [...editing.days] }
        : act === 'toggle' ? { action: alarmList.find((x) => x.id === id)?.on === false ? 'on' : 'off', id } : { action: act, id };
      button.disabled = true;
      const done = await post('glance/alarm', body).catch((error) => ({ error: error.message }));
      if (done.alarms) alarmList = done.alarms;
      if (done.error) log(`Alarms · ${done.error}`); else editing = null;
      log(`Alarms · ${act}`);
    }
    if (kind === 'alarms') alarmsView();
  }
  async function open(which, options = {}) {
    if (!ORDER.includes(which)) return;
    if (which === 'todo') list = options.list ?? list;
    if (which === 'calendar') view = options.view || (kind === 'calendar' ? view : 'day');
    clearInterval(loop); stopSky();
    kind = which; opened = performance.now(); touch(); onChange(true);
    element.hidden = false; element.dataset.kind = which;
    element.innerHTML = '<div class="g-loading">…</div>';
    const asked = kind;
    let data;
    try { data = await fetchJson(which === 'todo' && list ? `glance/todo?list=${encodeURIComponent(list)}` : which === 'calendar' && view !== 'day' ? `glance/calendar?view=${view}` : `glance/${which}`); } catch (error) { data = { error: error.message }; }
    if (kind !== asked) return;
    if (data.error) { element.innerHTML = `<div class="g-title">${esc({ weather: 'Weather', radar: 'Rain map', calendar: 'Calendar', home: 'Home', todo: 'Lists', alarms: 'Alarms' }[which])}</div><div class="g-empty">${esc(data.error)}</div>`; return; }
    if (which === 'weather') { element.innerHTML = weatherMarkup(data); sky = startSky(element.querySelector('.g-sky')); }
    else if (which === 'radar') radar(data);
    else if (which === 'calendar') element.innerHTML = calendarMarkup(data);
    else if (which === 'todo') { list = data.list; element.innerHTML = todoMarkup(data); }
    else if (which === 'alarms') { alarmList = data.alarms || []; editing = null; alarmsView(); }
    else element.innerHTML = homeMarkup(data);
    log(`Glance · ${which}`);
  }
  let swiped = 0;
  element.addEventListener('click', async (event) => {
    touch();
    if (performance.now() - swiped < 400) return;
    // A tap on the calendar's title moves through its views: today and tomorrow, the week, the month.
    if (kind === 'calendar' && event.target.closest?.('.g-title')) {
      event.stopPropagation();
      void open('calendar', { view: { day: 'week', week: 'month', month: 'day' }[view] });
      return;
    }
    // The alarms screen: its buttons; a tap beside them closes it only from the list, never mid-change.
    if (kind === 'alarms') {
      const button = event.target.closest?.('button[data-act]');
      if (button) { event.stopPropagation(); await alarmAct(button); return; }
      if (editing) { event.stopPropagation(); return; }
    }
    const thing = event.target.closest?.('.g-todo');
    if (thing) {
      event.stopPropagation(); thing.classList.toggle('done');
      const done = await post('glance/todo', { list, text: thing.dataset.text }).catch((error) => ({ error: error.message }));
      if (done.error) { thing.classList.toggle('done'); log(`Lists · ${done.error}`); }
      return;
    }
    const tile = event.target.closest?.('.g-tile');
    if (!tile) { if (performance.now() - opened > 400) close(); return; }
    event.stopPropagation();
    if (tile.dataset.domain === 'climate') return;
    tile.classList.toggle('on'); tile.classList.add('busy');
    const done = await post('glance/toggle', { entity: tile.dataset.entity }).catch((error) => ({ error: error.message }));
    tile.classList.remove('busy');
    if (done.error) { tile.classList.toggle('on'); log(`Home · ${done.error}`); return; }
    setTimeout(() => { if (kind === 'home') void open('home'); }, 700);
  });
  // A sideways swipe on the open screen moves along; past the ends, back to the face.
  let start = null;
  element.addEventListener('pointerdown', (event) => { start = { x: event.clientX, y: event.clientY }; touch(); });
  element.addEventListener('pointerup', (event) => {
    if (!start) return;
    const box = element.getBoundingClientRect(), scale = SIZE / (box.width || SIZE);
    const dx = (event.clientX - start.x) * scale, dy = (event.clientY - start.y) * scale; start = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.4) { event.stopPropagation(); swiped = performance.now(); swipe(dx < 0 ? 1 : -1); }
  });
  function swipe(direction) {
    const i = ORDER.indexOf(kind) + direction;
    if (!kind) return void open(direction > 0 ? ORDER[0] : ORDER[ORDER.length - 1]);
    if (i < 0 || i >= ORDER.length) return close();
    void open(ORDER[i]);
  }
  return { open, close, swipe, get kind() { return kind; }, get editing() { return Boolean(editing); } };
}
