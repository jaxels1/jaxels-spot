// Requests jaxels carries out itself, without asking a model. A model takes seconds to call a tool and then needs
// a second request to say it is done, so by the end of "your timer is set for 20 seconds, anything else?" a 20 s
// timer was nearly over. A request read here for certain (a timer, cancelling one, the time, the date) is done in
// milliseconds with a short reply. Anything less clear still goes to the model.
import { string } from './state.mjs';

const UNITS = { zero: 0, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const words = (table) => Object.keys(table).join('|');
const NUM = String.raw`(?:\d+(?:\.\d+)?|(?:${words(TENS)})(?: (?:${words(UNITS)}))?|${words(TEENS)}|${words(UNITS)})`;
const UNIT = String.raw`(?:hours?|hrs?|minutes?|mins?|seconds?|secs?)`;
const PART = String.raw`${NUM}(?: and a half)? ${UNIT}(?: and a half)?`;
const DURATION = String.raw`(?:half an? (?:hour|minute)|${PART}(?:(?: and | )${PART})*)`;
const LABEL = String.raw`[a-z]+(?: [a-z]+)?`;
const TIMER = [
  new RegExp(String.raw`^(?:(?:set|start|make|put on|give me|i need|i want) )?(?:(?:me )?(?:a|an|the) )?(${DURATION}) (?:(${LABEL}) )?timer(?: for (?:the )?(${LABEL}))?$`),
  new RegExp(String.raw`^(?:(?:set|start|make|put on|give me|i need|i want) )?(?:(?:me )?(?:a|an|the) )?(?:(${LABEL}) )?timer (?:for|of|on) (${DURATION})(?: for (?:the )?(${LABEL}))?$`),
];
const CANCEL = /^(?:cancel|stop|delete|remove|clear|end|turn off)(?: (all(?: of)?(?: the| my)?|the|my|that|this))? (timer|alarm|reminder)(s?)$/;
const TIME = /^(?:what(?:'s| is) the time|what time is it|tell me the time|do you know (?:the time|what time it is))(?: now| right now)?$/;
const LIST = /^(?:(?:what|which) (timer|alarm|reminder)s? (?:do i have|have i got|are (?:there|set|running|on))(?: set| running| on)?|(?:list|show|tell me)(?: me)?(?: all)? (?:my |the )?(timer|alarm|reminder)s?|do i have (?:any |a )?(timer|alarm|reminder)s?(?: set| running| on)?|(?:are there|is there) (?:any |a )?(timer|alarm|reminder)s?(?: set| running| on)?)$/;
const LEFT = /^(?:how (?:long|much time)(?: is| has)? (?:left|remaining) (?:on|for) (?:the|my) timer|how long (?:until|till|before) (?:the|my) timer (?:goes off|is done|rings|ends)|how much (?:longer|time) (?:on|for) (?:the|my) timer|how long left on (?:the|my) timer)$/;
const DATE = /^(?:what(?:'s| is) (?:the date|today's date)|what day is (?:it|today)|what(?:'s| is) today)(?: today)?$/;
const NOT_LABELS = new Set(['a', 'an', 'the', 'me', 'my', 'new', 'quick', 'countdown', 'kitchen timer']);

// Lower case, no punctuation, no "hey jaxels, can you ... please".
export function plain(text) {
  let said = string(text, 300).toLowerCase().replace(/[’‘]/g, "'").replace(/(\d)\.(\d)/g, '$1\u0000$2')
    .replace(/[.,!?;:"]/g, ' ').replace(/\u0000/g, '.').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const lead = /^(?:hey |hi |ok |okay |um |uh |so |jaxels? |please |can you |could you |would you |will you |can i get |i'd like |go ahead and )/;
  const tail = / (?:please|for me|now|thanks|thank you|jaxels?)$/;
  for (let i = 0; i < 6 && lead.test(said); i++) said = said.replace(lead, '');
  for (let i = 0; i < 4 && tail.test(said); i++) said = said.replace(tail, '');
  return said;
}

function count(text) {
  if (/^\d/.test(text)) return Number(text);
  const [first, second] = text.split(' ');
  return (TENS[first] ?? TEENS[first] ?? UNITS[first]) + (second ? UNITS[second] : 0);
}

// "1 hour and 30 minutes" → 5400. NaN for anything it cannot read.
export function seconds(duration) {
  const half = /^half an? (hour|minute)$/.exec(duration);
  if (half) return half[1] === 'hour' ? 1800 : 30;
  let total = 0;
  for (const part of duration.matchAll(new RegExp(String.raw`(${NUM})( and a half)? (${UNIT})( and a half)?`, 'g'))) {
    const size = part[3].startsWith('h') ? 3600 : part[3].startsWith('m') ? 60 : 1;
    total += (count(part[1]) + (part[2] || part[4] ? 0.5 : 0)) * size;
  }
  return Math.round(total);
}

// 90 → "1 minute and 30 seconds".
export function spokenDuration(total) {
  const parts = [[Math.floor(total / 3600), 'hour'], [Math.floor(total % 3600 / 60), 'minute'], [total % 60, 'second']]
    .filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || '0 seconds';
}

const clock = (date) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(date);
const today = (date) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(date);

// "7:00 AM tomorrow", "3:05 PM", "9:00 AM on Tuesday".
export function spokenWhen(due, now = new Date()) {
  const at = new Date(due), days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return clock(at);
  if (days === 1) return `${clock(at)} tomorrow`;
  return days < 7 ? `${clock(at)} on ${new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(at)}` : `${clock(at)} on ${today(at)}`;
}

// Time left, said the way a person would: seconds near the end, whole minutes once it is long.
function left(ms) {
  const total = Math.max(1, Math.round(ms / 1000));
  return spokenDuration(total >= 600 ? Math.round(total / 60) * 60 : total);
}

// "You have one timer, 4 minutes and 10 seconds left." Read from the store, never from memory.
function listing(kind, alarms, now) {
  const waiting = alarms.filter((item) => item.kind === kind && !item.fired && item.due > +now).sort((a, b) => a.due - b.due);
  if (!waiting.length) return `You have no ${kind}s set.`;
  const named = (item) => item.label && item.label.toLowerCase() !== kind ? item.label : '';
  const one = (item) => {
    if (kind === 'timer') return `${named(item) ? `the ${timerName(named(item)).toLowerCase()}` : 'one'} with ${left(item.due - now)} left`;
    if (kind === 'alarm') return `${spokenWhen(item.due, now)}${named(item) ? ` (${named(item)})` : ''}`;
    return `${named(item) || 'a reminder'} at ${spokenWhen(item.due, now)}`;
  };
  if (waiting.length === 1) {
    const [item] = waiting;
    if (kind === 'timer') return `${named(item) ? `Your ${timerName(named(item)).toLowerCase()}` : 'Your timer'} has ${left(item.due - now)} left.`;
    return kind === 'alarm' ? `You have an alarm at ${one(item)}.` : `You have one reminder: ${one(item)}.`;
  }
  const items = waiting.slice(0, 5).map(one);
  return `You have ${waiting.length} ${kind}s: ${items.slice(0, -1).join(', ')} and ${items.at(-1)}.`;
}

// "pasta" → "Pasta timer"; a model's "oven timer" stays "Oven timer"; no label → "Timer".
function timerName(label) {
  const name = String(label || '').replace(/\s*timer$/i, '').trim();
  return name ? `${name[0].toUpperCase()}${name.slice(1)} timer` : 'Timer';
}

// What to do for a request, or null to ask the model. alarms is the list of timers, alarms and reminders.
export function quickCommand(text, alarms = [], now = new Date()) {
  const said = plain(text);
  if (TIME.test(said)) return { reply: `It's ${clock(now)}.` };
  if (DATE.test(said)) return { reply: `It's ${today(now)}.` };
  const list = LIST.exec(said);
  if (list) return { reply: listing(list.slice(1).find(Boolean), alarms, now) };
  if (LEFT.test(said)) return { reply: listing('timer', alarms, now) };
  for (const [index, pattern] of TIMER.entries()) {
    const match = pattern.exec(said);
    if (!match) continue;
    const [duration, ...labels] = index === 0 ? [match[1], match[2], match[3]] : [match[2], match[1], match[3]];
    const total = seconds(duration), label = labels.find((name) => name && !NOT_LABELS.has(name)) || '';
    if (!(total >= 1 && total <= 86400)) return null;
    return { tool: 'set_timer', input: { seconds: total, ...(label ? { label } : {}) },
      reply: `[[nod]] ${timerName(label)} set for ${spokenDuration(total)}.` };
  }
  const cancel = CANCEL.exec(said);
  if (cancel) {
    const [, which = '', kind, plural] = cancel;
    const waiting = alarms.filter((item) => item.kind === kind && !item.fired).sort((a, b) => b.id - a.id);
    if (!waiting.length) return { reply: `You have no ${kind}s set.` };
    const every = Boolean(plural) || which.startsWith('all');
    // Several and "the timer": which one is the model's call. "That timer" is the last one set.
    if (!every && waiting.length > 1 && !/^(that|this)$/.test(which)) return null;
    const ids = every ? waiting.map((item) => item.id) : [waiting[0].id];
    const name = kind[0].toUpperCase() + kind.slice(1);
    return { cancel: ids, reply: ids.length > 1 ? `${ids.length === 2 ? 'Both' : `All ${ids.length}`} ${kind}s cancelled.` : `${name} cancelled.` };
  }
  return null;
}

// After a model's tool call that needs no more words (a timer set, an alarm cancelled), jaxels says it is done itself
// instead of asking the model a second time. Null when the model should answer: another tool, or an error.
const ACTIONS = new Set(['set_timer', 'set_alarm', 'set_reminder', 'cancel_alarm']);
const FACE = new Set(['set_expression', 'perform_sequence', 'eye_gesture', 'os_morph']);
export function confirmation(calls, results, now = new Date()) {
  if (!calls.some((call) => ACTIONS.has(call.name)) || !calls.every((call) => ACTIONS.has(call.name) || FACE.has(call.name))) return null;
  const lines = [];
  for (const [index, call] of calls.entries()) {
    if (!ACTIONS.has(call.name)) continue;
    const result = results[index]?.result || {}, item = result.scheduled;
    if (result.error || (call.name === 'cancel_alarm' ? result.removed !== true : !item)) return null;
    if (call.name === 'cancel_alarm') lines.push('Cancelled.');
    else if (call.name === 'set_timer') lines.push(`${timerName(item.label)} set for ${spokenDuration(Math.max(1, Math.round((item.due - now) / 1000)))}.`);
    else if (call.name === 'set_alarm') lines.push(`Alarm set for ${spokenWhen(item.due, now)}.`);
    else lines.push(`I'll remind you at ${spokenWhen(item.due, now)}.`);
  }
  return lines.join(' ');
}
