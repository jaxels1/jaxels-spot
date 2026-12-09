// Glance screens on the round display (lib/glance.mjs gives their data): weather, the rain map, the calendar and the
// home's devices. Opened by voice ("show the weather") or by swiping sideways on the face; a sideways swipe moves to the
// next one and past the last back to the face. A tap on anything that is not a tile closes it, and so does a minute
// with no touch.
//   weather   the temperature in the middle; the next 12 hours sit around the edge at their own clock positions, a
//             blue arc under each hour as strong as the chance of rain; the next four days along the bottom
//   radar     the last hour of rain over a dark map, looping, home as a dot in the middle
//   calendar  today and tomorrow, the next thing largest
//   home      round tiles by area; a tap switches one
//   todo      a to-do or shopping list (lib/todo.mjs); a tap ticks a thing off, or back

import { locale } from './i18n.mjs';
export const ORDER = ['weather', 'radar', 'calendar', 'todo', 'home'];
const IDLE_MS = 60_000, FRAME_MS = 650, SIZE = 480;

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A small weather picture as SVG markup: clear (sun or moon), partly, cloudy, fog, rain, snow, storm. */
export function weatherIcon(icon, day = true, size = 64) {
  const cloud = '<path d="M20 44h26a10 10 0 0 0 0-20 14 14 0 0 0-27-3A11 11 0 0 0 20 44z" fill="#9fb3c2"/>';
  const sun = '<circle cx="32" cy="30" r="11" fill="#ffc14d"/><g stroke="#ffc14d" stroke-width="3" stroke-linecap="round">' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => { const r = Math.PI * a / 180; return `<line x1="${(32 + 16 * Math.cos(r)).toFixed(1)}" y1="${(30 + 16 * Math.sin(r)).toFixed(1)}" x2="${(32 + 21 * Math.cos(r)).toFixed(1)}" y2="${(30 + 21 * Math.sin(r)).toFixed(1)}"/>`; }).join('') + '</g>';
  const moon = '<path d="M38 14a16 16 0 1 0 12 24 13 13 0 0 1-12-24z" fill="#d9d2bd"/>';
  const parts = {
    clear: day ? sun : moon,
    partly: (day ? '<g transform="translate(-8 -6)">' + sun + '</g>' : '<g transform="translate(-6 -6)">' + moon + '</g>') + '<g transform="translate(6 8) scale(.85)">' + cloud + '</g>',
    cloudy: cloud,
    fog: '<g stroke="#9fb3c2" stroke-width="4" stroke-linecap="round"><line x1="12" y1="24" x2="52" y2="24"/><line x1="8" y1="34" x2="48" y2="34"/><line x1="16" y1="44" x2="56" y2="44"/></g>',
    rain: cloud + '<g stroke="#4fa8ff" stroke-width="3" stroke-linecap="round"><line x1="22" y1="50" x2="19" y2="58"/><line x1="32" y1="50" x2="29" y2="58"/><line x1="42" y1="50" x2="39" y2="58"/></g>',
    snow: cloud + '<g fill="#e8f4ff"><circle cx="22" cy="54" r="2.6"/><circle cx="32" cy="57" r="2.6"/><circle cx="42" cy="54" r="2.6"/></g>',
    storm: cloud + '<path d="M33 44l-7 10h6l-4 9 11-13h-6l4-6z" fill="#ffd34d"/>',
  };
  return `<svg class="g-icon" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">${parts[icon] || cloud}</svg>`;
}

/** The weather screen's markup: hours around the edge at their clock positions. */
export function weatherMarkup(w, unitMark = '°') {
  const c = SIZE / 2, ring = 205, label = 178;
  const hours = w.hours.map((hour, i) => {
    const angle = ((hour.hour % 12) / 12) * 2 * Math.PI - Math.PI / 2;
    const x = c + label * Math.cos(angle), y = c + label * Math.sin(angle);
    // The rain arc under this hour: a twelfth of the circle, as strong as the chance of rain.
    const a0 = angle - Math.PI / 12 + .03, a1 = angle + Math.PI / 12 - .03;
    const arc = hour.rain >= 10 ? `<path d="M${(c + ring * Math.cos(a0)).toFixed(1)} ${(c + ring * Math.sin(a0)).toFixed(1)}A${ring} ${ring} 0 0 1 ${(c + ring * Math.cos(a1)).toFixed(1)} ${(c + ring * Math.sin(a1)).toFixed(1)}" class="g-rain" opacity="${(.25 + .75 * hour.rain / 100).toFixed(2)}"/>` : '';
    return `${arc}<g class="g-hour${i === 0 ? ' now' : ''}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><text y="-7">${hour.temp}${unitMark}</text><text y="12" class="g-hour-at">${i === 0 ? 'now' : (hour.hour % 12 || 12)}</text></g>`;
  }).join('');
  const days = w.days.slice(1, 5).map((day) => {
    const name = new Date(`${day.date}T12:00:00`).toLocaleDateString(locale(), { weekday: 'short' });
    return `<div class="g-day"><span>${esc(name)}</span>${weatherIcon(day.icon, true, 26)}<span>${day.max}°<small> ${day.min}°</small></span></div>`;
  }).join('');
  const today = w.days[0];
  return `<svg class="g-ring" viewBox="0 0 ${SIZE} ${SIZE}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${ring}" class="g-ring-track"/>${hours}</svg>`
    + `<div class="g-weather-mid">${weatherIcon(w.now.icon, w.now.day, 78)}<div class="g-temp">${w.now.temp}°</div>`
    + `<div class="g-words">${esc(w.now.words)}${today ? ` · H ${today.max}° L ${today.min}°` : ''}</div><div class="g-place">${esc(w.place)}</div>${(w.alerts?.length ? `<div class="g-alert ${esc(w.alerts[0].level)}" translate="no">⚠ ${esc(w.alerts[0].event)}${w.alerts[0].until ? ` · ${esc(new Date(w.alerts[0].until).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}` : ''}</div>` : '')}</div>`
    + `<div class="g-days">${days}</div>`;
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
  let kind = '', idle = 0, loop = 0, opened = 0;
  const close = () => {
    if (!kind) return;
    kind = ''; clearTimeout(idle); clearInterval(loop);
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
  let list = '', view = 'day';
  async function open(which, options = {}) {
    if (!ORDER.includes(which)) return;
    if (which === 'todo') list = options.list ?? list;
    if (which === 'calendar') view = options.view || (kind === 'calendar' ? view : 'day');
    clearInterval(loop);
    kind = which; opened = performance.now(); touch(); onChange(true);
    element.hidden = false; element.dataset.kind = which;
    element.innerHTML = '<div class="g-loading">…</div>';
    const asked = kind;
    let data;
    try { data = await fetchJson(which === 'todo' && list ? `glance/todo?list=${encodeURIComponent(list)}` : which === 'calendar' && view !== 'day' ? `glance/calendar?view=${view}` : `glance/${which}`); } catch (error) { data = { error: error.message }; }
    if (kind !== asked) return;
    if (data.error) { element.innerHTML = `<div class="g-title">${esc({ weather: 'Weather', radar: 'Rain map', calendar: 'Calendar', home: 'Home', todo: 'Lists' }[which])}</div><div class="g-empty">${esc(data.error)}</div>`; return; }
    if (which === 'weather') element.innerHTML = weatherMarkup(data);
    else if (which === 'radar') radar(data);
    else if (which === 'calendar') element.innerHTML = calendarMarkup(data);
    else if (which === 'todo') { list = data.list; element.innerHTML = todoMarkup(data); }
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
  return { open, close, swipe, get kind() { return kind; } };
}
