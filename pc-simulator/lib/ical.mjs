// Calendars from iCal links (settings calendars.links: the "secret address in iCal format" Google, Apple, Outlook and
// Nextcloud give), so the calendar works without Home Assistant. Each link is read at most every 10 minutes.
// Events repeating by RRULE are expanded over the range asked: daily, weekly (on BYDAY), monthly (on the day, or on
// BYDAY like 2TU) and yearly, with INTERVAL, COUNT, UNTIL and EXDATE. Times in a TZID are placed with Intl.

const TIMEOUT_MS = 10_000, KEEP_MS = 10 * 60_000, MAX_BYTES = 4 * 1024 * 1024;
const kept = new Map(); // link → { at, events }

/** A calendar link as typed made fetchable: webcal:// becomes https://. Throws for anything that is not a web address. */
export function icalUrl(typed) {
  const text = String(typed || '').trim().replace(/^webcals?:\/\//i, 'https://');
  const url = new URL(text);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('A calendar link starts with https:// or webcal://.');
  return url.href;
}

// The text's lines unfolded (a line starting with a space continues the one before), as { name, params, value }.
function lines(text) {
  return String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(Boolean).map((line) => {
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const head = line.slice(0, colon), value = line.slice(colon + 1);
    const [name, ...rest] = head.split(';');
    const params = Object.fromEntries(rest.map((p) => { const i = p.indexOf('='); return [p.slice(0, i).toUpperCase(), p.slice(i + 1).replace(/^"|"$/g, '')]; }));
    return { name: name.toUpperCase(), params, value };
  });
}
const unescape = (value) => value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

// Milliseconds since 1970 for a wall-clock time in a time zone (the zone's offset at that moment, from Intl).
function zoned(y, m, d, h, mi, s, zone) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(guess).map((p) => [p.type, Number(p.value)]));
    const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return guess - (shown - guess);
  } catch { return new Date(y, m - 1, d, h, mi, s).getTime(); }
}
/** An iCal date or date-time: { at (ms), allDay }. Z is UTC, TZID its zone, else this device's time. */
export function icalTime(value, params = {}) {
  const found = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(String(value).trim());
  if (!found) return null;
  const [, y, m, d, h, mi, s, utc] = found.map((v, i) => (i && v && i < 7 ? Number(v) : v));
  if (h === undefined || params.VALUE === 'DATE') return { at: new Date(y, m - 1, d).getTime(), allDay: true };
  if (utc) return { at: Date.UTC(y, m - 1, d, h, mi, s), allDay: false };
  if (params.TZID) return { at: zoned(y, m, d, h, mi, s, params.TZID.replace(/^\/[^/]*\//, '')), allDay: false };
  return { at: new Date(y, m - 1, d, h, mi, s).getTime(), allDay: false };
}

/** The events in a calendar's text: [{ title, start, end, allDay, where, rule, except: [ms] }]. */
export function parseIcal(text) {
  const events = [];
  let event = null;
  for (const { name, params, value } of lines(text)) {
    if (name === 'BEGIN' && value === 'VEVENT') event = { title: '', except: [] };
    else if (name === 'END' && value === 'VEVENT' && event) {
      if (event.start && event.status !== 'CANCELLED') {
        const length = event.end ? event.end.at - event.start.at : event.duration ?? (event.start.allDay ? 86_400_000 : 0);
        events.push({ title: event.title || 'Busy', start: event.start.at, end: event.start.at + Math.max(0, length), allDay: event.start.allDay,
          where: event.where || '', rule: event.rule || null, except: event.except, recurrence: event.recurrence ?? null, uid: event.uid || '' });
      }
      event = null;
    } else if (event) {
      if (name === 'SUMMARY') event.title = unescape(value).slice(0, 80);
      else if (name === 'LOCATION') event.where = unescape(value).slice(0, 60);
      else if (name === 'UID') event.uid = value;
      else if (name === 'STATUS') event.status = value.toUpperCase();
      else if (name === 'DTSTART') event.start = icalTime(value, params);
      else if (name === 'DTEND') event.end = icalTime(value, params);
      else if (name === 'DURATION') event.duration = duration(value);
      else if (name === 'RRULE') event.rule = Object.fromEntries(value.split(';').map((p) => p.split('=')).map(([k, v]) => [k.toUpperCase(), v]));
      else if (name === 'EXDATE') for (const one of value.split(',')) { const t = icalTime(one, params); if (t) event.except.push(t.at); }
      else if (name === 'RECURRENCE-ID') event.recurrence = icalTime(value, params)?.at ?? null;
    }
  }
  return events;
}
function duration(value) {
  const found = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!found) return 0;
  const [, sign, w, d, h, m, s] = found;
  return (sign === '-' ? -1 : 1) * ((+w || 0) * 604_800_000 + (+d || 0) * 86_400_000 + (+h || 0) * 3_600_000 + (+m || 0) * 60_000 + (+s || 0) * 1000);
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** One event's times inside [from, to): itself, or each repeat of its rule (at most 400 looked at). */
export function occurrences(event, from, to) {
  const length = event.end - event.start;
  if (!event.rule) return event.start < to && event.start + Math.max(length, 1) > from ? [event.start] : [];
  const rule = event.rule, every = Math.max(1, Number(rule.INTERVAL) || 1), count = Number(rule.COUNT) || Infinity;
  const until = rule.UNTIL ? icalTime(rule.UNTIL)?.at ?? Infinity : Infinity;
  const first = new Date(event.start), out = [];
  const byDay = rule.BYDAY ? rule.BYDAY.split(',').map((d) => ({ n: Number(d.slice(0, -2)) || 0, day: DAYS.indexOf(d.slice(-2)) })) : null;
  const at = (date) => date.getTime();
  let made = 0;
  const take = (time) => {
    if (time < event.start || time > until || made >= count) return false;
    made++;
    if (!event.except.includes(time) && time < to && time + Math.max(length, 1) > from) out.push(time);
    return true;
  };
  // With no COUNT, repeats before the range need not be walked: start a step or two before it.
  let step0 = 0;
  if (count === Infinity && from > event.start) {
    const gone = from - event.start - length, day = 86_400_000;
    const steps = { DAILY: gone / day, WEEKLY: gone / (7 * day), MONTHLY: gone / (30.44 * day), YEARLY: gone / (365.25 * day) }[rule.FREQ] || 0;
    step0 = Math.max(0, Math.floor(steps / every) - 2);
  }
  for (let step = step0; step < step0 + 400 && made < count; step++) {
    const base = new Date(first);
    if (rule.FREQ === 'DAILY') base.setDate(first.getDate() + step * every);
    else if (rule.FREQ === 'WEEKLY') base.setDate(first.getDate() + step * every * 7);
    else if (rule.FREQ === 'MONTHLY') { base.setDate(1); base.setMonth(first.getMonth() + step * every); }
    else if (rule.FREQ === 'YEARLY') base.setFullYear(first.getFullYear() + step * every);
    else break;
    if (at(base) - length > to && rule.FREQ !== 'MONTHLY') break;
    if (rule.FREQ === 'WEEKLY' && byDay) {
      const sunday = new Date(base); sunday.setDate(base.getDate() - base.getDay());
      for (const { day } of [...byDay].sort((a, b) => a.day - b.day)) { const one = new Date(sunday); one.setDate(sunday.getDate() + day); take(at(one)); }
    } else if (rule.FREQ === 'MONTHLY' && byDay) {
      if (at(base) > to) break;
      for (const { n, day } of byDay) {
        const days = [];
        for (let d = new Date(base); d.getMonth() === base.getMonth(); d.setDate(d.getDate() + 1)) if (d.getDay() === day) days.push(new Date(d));
        const one = n > 0 ? days[n - 1] : n < 0 ? days[days.length + n] : null;
        if (one) { one.setHours(first.getHours(), first.getMinutes(), first.getSeconds()); take(at(one)); }
      }
    } else if (rule.FREQ === 'MONTHLY') {
      if (at(base) > to) break;
      const one = new Date(base); one.setDate(first.getDate());
      if (one.getMonth() === base.getMonth()) { one.setHours(first.getHours(), first.getMinutes(), first.getSeconds()); take(at(one)); }
    } else if (!take(at(base)) && at(base) > until) break;
    if (at(base) > until) break;
  }
  return out;
}

/** The events of every link between from and to, repeats expanded and moved repeats in place: [{ title, start, end, allDay, where, calendar }]. */
export async function icalEvents(links, from, to, signal) {
  const lists = await Promise.all((links || []).slice(0, 6).map(async (link, i) => {
    try {
      let known = kept.get(link);
      if (!known || Date.now() - known.at > KEEP_MS) {
        const response = await fetch(icalUrl(link), { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
        if (!response.ok) throw new Error(`the calendar link answered ${response.status}`);
        const text = await response.text();
        if (text.length > MAX_BYTES || !/BEGIN:VCALENDAR/.test(text)) throw new Error('that link is not an iCal calendar');
        known = { at: Date.now(), events: parseIcal(text), name: /^X-WR-CALNAME:(.*)$/m.exec(text)?.[1]?.trim() || `Calendar ${i + 1}` };
        kept.set(link, known);
      }
      const moved = new Map(known.events.filter((e) => e.recurrence != null).map((e) => [`${e.uid}|${e.recurrence}`, e]));
      return known.events.filter((e) => e.recurrence == null).flatMap((event) => occurrences(event, from, to)
        .filter((start) => !moved.has(`${event.uid}|${start}`))
        .map((start) => ({ title: event.title, start, end: start + (event.end - event.start), allDay: event.allDay, where: event.where, calendar: known.name })))
        .concat([...moved.values()].filter((e) => e.start < to && e.end > from).map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, where: e.where, calendar: known.name })));
    } catch { return []; }
  }));
  return lists.flat();
}
