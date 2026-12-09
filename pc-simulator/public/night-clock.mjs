// The night clock (bedtime, screen "clock"): the time over black, drawn for the round screen in one of four styles,
// with the next alarm under it. Its brightness is a step from 1 to 10 or Auto, which follows the room's light (the
// Spot's light sensor). Two things dim it: the backlight (the launcher, `backlight`) and the clock's own light
// (`glow`), so step 1 is darker than the panel's lowest backlight alone.
//   eyes   jaxels asleep: its eyes closed, breathing slowly, the time under them
//   red    large deep-red digits: no blue light at all
//   moon   tonight's moon in its real phase, the time under it
//   hands  a round clock face with hands, the shape of the screen

import { locale } from './i18n.mjs';
export const STYLES = ['eyes', 'red', 'moon', 'hands'];
const SYNODIC = 29.530588853, NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** Tonight's moon: 0 new, .25 first quarter, .5 full, .75 last quarter. */
export function moonPhase(at = Date.now()) {
  const days = (at - NEW_MOON) / 864e5;
  return ((days / SYNODIC) % 1 + 1) % 1;
}

/** The lit part of the moon as an SVG path in a circle of radius r at (c, c), as seen from the northern hemisphere. */
export function moonPath(phase, c, r) {
  const k = Math.abs(Math.cos(2 * Math.PI * phase)) * r, top = `${c} ${c - r}`, bottom = `${c} ${c + r}`;
  if (phase < .5) return `M${top}A${r} ${r} 0 0 1 ${bottom}A${k.toFixed(2)} ${r} 0 0 ${phase < .25 ? 0 : 1} ${top}Z`;
  return `M${top}A${r} ${r} 0 0 0 ${bottom}A${k.toFixed(2)} ${r} 0 0 ${phase > .75 ? 1 : 0} ${top}Z`;
}

/** A step from 1 to 10 for the room's light in lux: dark room 1, lamp-lit about 5, daylight 10. */
export function stepForLux(lux) {
  if (!(lux >= 0)) return 3;
  return Math.max(1, Math.min(10, Math.round(1 + 2.6 * Math.log10(lux + 1))));
}

/** What a step means: the backlight (the launcher's window brightness, 0.04 to 0.55) and the clock's own light (0 to 1).
 * 0.04 is the Spot panel's lowest (backlight 11 of 255; anything lower is ignored and leaves it at the day level). */
export function levels(step) {
  const s = Math.max(1, Math.min(10, Math.round(step))), part = (s - 1) / 9;
  return { backlight: +(.04 + Math.pow(part, 1.6) * .51).toFixed(3), glow: +(.4 + .6 * part).toFixed(2) };
}

const time = (date) => date.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const meridiem = (date) => (/([AP]M)$/i.exec(date.toLocaleTimeString(locale(), { hour: 'numeric' })) || [])[1] || '';

export function createNightClock({ element, nextAlarm = () => null }) {
  let style = '', last = '';
  function draw(chosen, date = new Date()) {
    const next = nextAlarm(), alarm = next ? `⏰ ${time(new Date(next))}${meridiem(new Date(next)) ? ' ' + meridiem(new Date(next)) : ''}` : '';
    const key = `${chosen}|${time(date)}|${alarm}|${chosen === 'hands' ? date.getMinutes() : ''}`;
    if (key === last && style === chosen) return;
    last = key; style = chosen;
    element.dataset.style = chosen;
    const now = time(date), half = meridiem(date);
    if (chosen === 'red') {
      element.innerHTML = `<div class="nc-red">${now}</div><div class="nc-alarm">${alarm}</div>`;
    } else if (chosen === 'moon') {
      const phase = moonPhase(date.getTime());
      element.innerHTML = `<svg class="nc-moon" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="40" class="nc-moon-dark"/><path d="${moonPath(phase, 50, 40)}" class="nc-moon-lit"/></svg>`
        + `<div class="nc-time">${now}<small>${half}</small></div><div class="nc-alarm">${alarm}</div>`;
    } else if (chosen === 'hands') {
      const minute = date.getMinutes() + date.getSeconds() / 60, hour = (date.getHours() % 12) + minute / 60;
      const ticks = Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6, r1 = i % 3 ? 44 : 41; return `<line x1="${(50 + r1 * Math.sin(a)).toFixed(1)}" y1="${(50 - r1 * Math.cos(a)).toFixed(1)}" x2="${(50 + 47 * Math.sin(a)).toFixed(1)}" y2="${(50 - 47 * Math.cos(a)).toFixed(1)}"/>`; }).join('');
      element.innerHTML = `<svg class="nc-hands" viewBox="0 0 100 100" aria-label="${now} ${half}"><g class="nc-ticks">${ticks}</g>`
        + `<line class="nc-hour" x1="50" y1="50" x2="50" y2="27" transform="rotate(${(hour * 30).toFixed(1)} 50 50)"/>`
        + `<line class="nc-minute" x1="50" y1="50" x2="50" y2="12" transform="rotate(${(minute * 6).toFixed(1)} 50 50)"/><circle cx="50" cy="50" r="1.8"/></svg>`
        + `<div class="nc-alarm nc-under">${alarm}</div>`;
    } else {
      element.innerHTML = `<svg class="nc-eyes" viewBox="0 0 100 40" aria-hidden="true"><path d="M14 18 Q27 30 40 18"/><path d="M60 18 Q73 30 86 18"/></svg>`
        + `<div class="nc-time">${now}<small>${half}</small></div><div class="nc-alarm">${alarm}</div>`;
    }
  }
  return {
    /** Shows (or redraws) the clock in `chosen` style with the clock's own light at glow (0 to 1). */
    show(chosen, glow = 1) {
      draw(STYLES.includes(chosen) ? chosen : 'eyes');
      element.style.setProperty('--glow', String(glow));
      if (element.hidden) element.hidden = false;
    },
    hide() { if (!element.hidden) element.hidden = true; last = ''; },
    get shown() { return !element.hidden; },
  };
}
