// Bedtime (settings: bedtime): from start to end, the Spot goes dark whenever nothing is going on for a little while,
// with the screen fully off (screen 'off'), black at its lowest level ('dark') or showing the night clock ('clock',
// public/night-clock.mjs, at its own brightness step). Nothing stops working: the wake word
// lights it for the answer, alarms and timers ring and light it, music plays on in the dark.
// A tap on the dark screen shows the time, dim, for a few seconds. "Goodnight" darkens it at once, any time;
// "good morning" (or the end of bedtime) brings the day back.
// On the PC simulator a black cover stands in for the screen going off.

const QUIET_MS = 20_000, PEEK_MS = 8000;

/** Minutes since midnight of "HH:MM". */
const minutes = (clock) => { const [h, m] = String(clock || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN; };

/** True when `now` falls between start and end (which may wrap past midnight). */
export function inBedtime(settings, now = new Date()) {
  if (!settings?.on) return false;
  const start = minutes(settings.start), end = minutes(settings.end), at = now.getHours() * 60 + now.getMinutes();
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  return start < end ? at >= start && at < end : at >= start || at < end;
}

/**
 * The page's bedtime: call tick() often (each face update and every few seconds). busy() says whether anything is
 * going on that needs the screen (listening, talking, ringing, a menu, a timer showing); screen(mode) asks the launcher
 * for 'off', 'dark' or 'on' (or shows the cover off the Spot).
 */
export function createBedtime({ settings, busy, screen, showClock, sunrise = null, night = null, log = () => {} }) {
  let dark = false, peekUntil = 0, quietSince = performance.now(), forcedUntil = 0, fallback = false;
  // The night clock: night.show() draws it and returns the backlight it wants (0 to 1); night.hide() takes it away.
  let clock = false, backlight = -1;
  function showNight() {
    const wanted = night.show();
    if (Math.abs(wanted - backlight) > .015) { backlight = wanted; screen(`night:${wanted}`); }
  }
  const want = () => Date.now() < forcedUntil || inBedtime(settings());
  function goDark() {
    if (dark) return;
    dark = true;
    if (settings()?.screen === 'clock' && night) {
      clock = true; backlight = -1; log('Bedtime · night clock');
      showNight();
      return;
    }
    const mode = fallback ? 'dark' : settings()?.screen === 'dark' ? 'dark' : 'off';
    log(`Bedtime · screen ${mode === 'off' ? 'off' : 'dark'}`);
    screen(mode);
  }
  function light(reason) {
    if (!dark) return;
    dark = false; quietSince = performance.now();
    if (clock) { clock = false; night.hide(); }
    screen('on');
    if (reason) log(`Bedtime · screen on (${reason})`);
  }
  // Sunrise: the minutes before an alarm in bedtime (settings: 10, 20 or 30, or none), the screen comes on and warms up
  // (sunrise.show(0 to 1)).
  let rising = false;
  function tick() {
    const now = performance.now();
    const until = sunrise && want() ? sunrise.next() : Infinity;
    const SUNRISE_MS = Number(settings()?.sunrise ?? 20) * 60_000;
    if (SUNRISE_MS > 0 && until <= SUNRISE_MS && !busy()) {
      if (!rising) { rising = true; log('Bedtime · sunrise before the alarm'); }
      if (dark) light('sunrise');
      quietSince = now; sunrise.show(1 - until / SUNRISE_MS);
      return;
    }
    if (rising) { rising = false; sunrise?.show(null); }
    if (busy()) { quietSince = now; if (dark) light('needed'); return; }
    if (!want()) { if (dark) light('morning'); return; }
    if (now < peekUntil) return;
    if (!dark && now - quietSince >= QUIET_MS) goDark();
    else if (clock) showNight(); // the minute, the next alarm and (Auto) the room's light
  }
  setInterval(tick, 2000);
  return {
    tick,
    get dark() { return dark; },
    get clock() { return clock; },
    /** A tap on the night clock: the face comes back until things are quiet again. */
    tapped() { if (clock) light('tap'); },
    /** The screen was woken by a tap or a button (the launcher's "resume"): during bedtime, show the time briefly. */
    touched() {
      dark = false; quietSince = performance.now();
      if (want()) { peekUntil = performance.now() + PEEK_MS; showClock(PEEK_MS); }
    },
    /** "Goodnight": dark now, until the end of bedtime (or the next one) or "good morning". */
    goodnight() {
      // Until bedtime's end time comes round (later today or tomorrow morning).
      const end = minutes(settings()?.end ?? '07:00'), until = new Date();
      until.setHours(Math.floor(end / 60), end % 60, 0, 0);
      if (until <= new Date()) until.setDate(until.getDate() + 1);
      forcedUntil = until.getTime(); peekUntil = 0; quietSince = performance.now() - QUIET_MS + 3000;
    },
    goodMorning() { forcedUntil = 0; peekUntil = 0; light('good morning'); },
    /** The launcher could not hear with the screen off: stay black at the lowest level instead. */
    fellBack() { fallback = true; log('Bedtime · the microphone needs the screen on: dark instead of off'); },
  };
}
