// Alarms said in words, read here without a model: "wake me up at 6:30", "set an alarm for 7 am every weekday",
// "alarm at seven thirty on weekends". And when a repeating alarm comes round again (state.mjs takeDue).
// repeat is '' (once), 'daily', 'weekdays', 'weekends', or day numbers "1,3,5" (0 is Sunday).

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SMALL = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const MINUTES = { 'oh five': 5, 'o five': 5, fifteen: 15, thirty: 30, 'forty five': 45, 'quarter past': 15, 'half past': 30, ten: 10, twenty: 20,
  'twenty five': 25, 'thirty five': 35, forty: 40, fifty: 50, 'fifty five': 55, 'oh clock': 0, "o'clock": 0 };

/** The days a repeat covers, as day numbers. */
export function repeatDays(repeat) {
  if (!repeat) return [];
  if (repeat === 'daily') return [0, 1, 2, 3, 4, 5, 6];
  if (repeat === 'weekdays') return [1, 2, 3, 4, 5];
  if (repeat === 'weekends') return [0, 6];
  return String(repeat || '').split(',').map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
}

/** A repeat as given by a model or a person ("weekdays", "every monday and friday", "mon,wed") made tidy, or ''. */
export function tidyRepeat(value) {
  const text = String(value || '').toLowerCase().trim();
  if (!text || /^(?:none|once|no|never|off)$/.test(text)) return '';
  if (/^(?:daily|every ?day|everyday|each day|all week)$/.test(text)) return 'daily';
  if (/^(?:weekdays?|every weekday|work ?days|mon(?:day)?\s*(?:-|to|through|thru)\s*fri(?:day)?)$/.test(text)) return 'weekdays';
  if (/^(?:weekends?|every weekend|sat(?:urday)?\s*(?:and|&|,)\s*sun(?:day)?)$/.test(text)) return 'weekends';
  const days = [...new Set([...text.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b|\b([0-6])\b/g)]
    .map((match) => match[1] ? DAY_NAMES.findIndex((name) => name.startsWith(match[1])) : Number(match[2])))].sort();
  if (!days.length) return '';
  const tidy = days.join(',');
  return tidy === '1,2,3,4,5' ? 'weekdays' : tidy === '0,6' ? 'weekends' : tidy === '0,1,2,3,4,5,6' ? 'daily' : tidy;
}

/** The next time hour:minute comes on one of the repeat's days, after `after` (ms). */
export function nextDue(repeat, hour, minute, after = Date.now()) {
  const days = repeatDays(repeat), at = new Date(after);
  at.setSeconds(0, 0); at.setHours(hour, minute);
  for (let i = 0; i < 8; i++) {
    if ((!days.length || days.includes(at.getDay())) && at.getTime() > after) return at.getTime();
    at.setDate(at.getDate() + 1); at.setHours(hour, minute, 0, 0);
  }
  return NaN;
}

/** "every weekday", "on Mondays and Fridays", "every day": said as a person would. */
export function spokenRepeat(repeat) {
  if (!repeat) return '';
  if (repeat === 'daily') return 'every day';
  if (repeat === 'weekdays') return 'every weekday';
  if (repeat === 'weekends') return 'on weekends';
  const names = repeatDays(repeat).map((day) => `${DAY_NAMES[day][0].toUpperCase()}${DAY_NAMES[day].slice(1)}s`);
  return `on ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
}

// ---- reading what was said ---------------------------------------------------------------------------------------------

const NUMBER = `(?:\\d{1,2}|${Object.keys(SMALL).join('|')})`;
const AFTER = `(?:${Object.keys(MINUTES).sort((a, b) => b.length - a.length).map((m) => m.replace(/'/g, "'")).join('|')})`;
const CLOCK = `(noon|midday|midnight|(${NUMBER})(?:(?::|\\.| )(\\d{2}))?(?: (${AFTER}))?(?: ?(a\\.?m\\.?|p\\.?m\\.?|in the morning|in the evening|at night|tonight|tomorrow morning))?)`;
const REPEAT = `(every ?day|everyday|daily|each day|every weekday|weekdays|on weekdays|every weekend|weekends|on weekends|(?:every|on) (?:${DAY_NAMES.join('|')})s?(?:(?:,| and| &) (?:${DAY_NAMES.join('|')})s?)*|(?:${DAY_NAMES.join('|')})s(?:(?:,| and) (?:${DAY_NAMES.join('|')})s)*)`;
const ASK = `(?:set|make|create|add|put|give me|i need|i want|start)? ?(?:(?:me )?(?:an?|the|my) )?(?:new )?(?:alarm|wake ?up(?: call)?)`;
const PATTERNS = [
  // "set an alarm for 7 am (every weekday)", "alarm at 6:30 tomorrow", "an alarm every weekday at 7"
  new RegExp(`^${ASK}(?: (?:for|at))? ${CLOCK}(?: ${REPEAT})?$`),
  new RegExp(`^${ASK} ${REPEAT} (?:at|for) ${CLOCK}$`),
  // "wake me (up) at 7 (on weekdays)", "wake me up every day at 6"
  new RegExp(`^wake me(?: up)?(?: (?:at|by))? ${CLOCK}(?: ${REPEAT})?$`),
  new RegExp(`^wake me(?: up)? ${REPEAT} (?:at|by) ${CLOCK}$`),
];

/** Hour and minute (24-hour) of a spoken time, or null. Morning is assumed for a bare 5 to 11, as for an alarm. */
function clockOf([whole, number, digits, after, half]) {
  if (whole === 'noon' || whole === 'midday') return { hour: 12, minute: 0 };
  if (whole === 'midnight') return { hour: 0, minute: 0 };
  let hour = /^\d/.test(number) ? Number(number) : SMALL[number], minute = digits ? Number(digits) : 0;
  if (after) {
    if (/past/.test(after)) minute = MINUTES[after];
    else minute = MINUTES[after] ?? 0;
  }
  if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) return null;
  const pm = /^p|evening|night|tonight/.test(half || ''), am = /^a|morning/.test(half || '');
  if (pm && hour < 12) hour += 12;
  else if (am && hour === 12) hour = 0;
  else if (!pm && !am && hour >= 1 && hour <= 4) hour += 12; // "alarm at 3": the afternoon
  return { hour, minute, tomorrow: /tomorrow/.test(half || '') };
}

/**
 * A quick alarm from plain words (lib/quick.mjs plain), or null to leave it to the model:
 * { hour, minute, repeat, due } with due the first time it rings.
 */
export function readAlarm(said, now = Date.now()) {
  // "7 a m" (plain() takes the dots out), "half past six", "quarter to seven": into the forms read below.
  said = said.replace(/\b([ap]) m\b/g, '$1m').replace(/\b(half|quarter) past (\w+)/, '$2 $1 past')
    .replace(/\bquarter to (\w+)/, (whole, h) => { const n = /^\d/.test(h) ? Number(h) : SMALL[h]; return n ? `${n === 1 ? 12 : n - 1} forty five` : whole; });
  for (const [index, pattern] of PATTERNS.entries()) {
    const match = pattern.exec(said);
    if (!match) continue;
    // Patterns 0 and 2: clock (5 groups) then repeat; 1 and 3: repeat then clock.
    const clockFirst = index % 2 === 0;
    const parts = clockFirst ? match.slice(1, 6) : match.slice(2, 7), repeatText = clockFirst ? match[6] : match[1];
    const time = clockOf(parts);
    if (!time) return null;
    const repeat = tidyRepeat((repeatText || '').replace(/^on /, ''));
    const from = time.tomorrow ? new Date(new Date(now).setHours(23, 59, 0, 0)).getTime() : now;
    const due = nextDue(repeat, time.hour, time.minute, from);
    return Number.isFinite(due) ? { hour: time.hour, minute: time.minute, repeat, due } : null;
  }
  return null;
}

/** A local date and time for the set_alarm tool's when ("2026-12-09T07:00:00"). */
export function localStamp(ms) {
  const d = new Date(ms), two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:00`;
}

// ---- after it rings --------------------------------------------------------------------------------------------------

/** "Snooze", "snooze it", "snooze for 5 minutes", "five more minutes": the minutes, or 0 when it is not a snooze. */
export function readSnooze(said) {
  const match = /^(?:snooze(?: it| the alarm| that)?(?: for (\d{1,2}|[a-z]+) (?:more )?minutes?)?|(\d{1,2}|[a-z]+) more minutes?|(?:let me |i want to )?sleep (?:a bit|a little|some) (?:more|longer)|(?:just )?(?:a few|five|5) more minutes)$/.exec(said);
  if (!match) return 0;
  const text = match[1] || match[2];
  const named = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };
  const minutes = text ? (/^\d/.test(text) ? Number(text) : named[text]) : 9;
  return minutes >= 1 && minutes <= 60 ? minutes : 0;
}
