// Sleep sounds by voice (public/sleep-sounds.mjs makes them on the device as they play: no files, no internet).
//   "play rain sounds", "ocean sounds for 30 minutes", "white noise for an hour", "help me fall asleep",
//   "rain and fire sounds for two hours" (two at once), "stop the rain sounds" (or plain "stop" while they play)
// Without a time they play for an hour, then fade out over a minute. Phrases need "sounds", "noise" or "sleep", so
// "play Rain by the Beatles" is still music.

export const SLEEP_KINDS = { rain: 'Rain', ocean: 'Ocean waves', wind: 'Wind', stream: 'A stream', fire: 'A fire', crickets: 'Crickets',
  fan: 'A fan', cabin: 'Rain on a cabin roof', thunder: 'A thunderstorm', white: 'White noise', pink: 'Pink noise', brown: 'Brown noise' };
// The order matters: "rain on the roof" is the cabin, not rain; "thunderstorm" is thunder, not rain.
const KIND_WORDS = [
  ['cabin', /\b(?:cabin|rain on (?:a |the )?(?:roof|tent|tin roof)|tent)\b/],
  ['thunder', /\b(?:thunder(?:storm)?s?|storms?|lightning)\b/],
  ['rain', /\b(?:rain(?:fall)?|rainy|raindrops)\b/],
  ['ocean', /\b(?:ocean|waves?|sea|beach|surf|seaside)\b/],
  ['wind', /\b(?:wind|windy|breeze)\b/],
  ['stream', /\b(?:stream|creek|brook|river|water(?:fall)?)\b/],
  ['fire', /\b(?:fire(?:place)?|campfire|crackling)\b/],
  ['crickets', /\b(?:crickets?|night insects|summer night)\b/],
  ['fan', /\bfan\b/],
  ['brown', /\bbrown noise\b/],
  ['pink', /\bpink noise\b/],
  ['white', /\b(?:white noise|static)\b/],
];
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15,
  twenty: 20, 'twenty five': 25, thirty: 30, forty: 40, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90 };
const plain = (text) => String(text).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The kinds said, in the order said, at most two ("rain and fire"). */
function kindsIn(said) {
  const found = [];
  let rest = said;
  for (const [kind, pattern] of KIND_WORDS) {
    const match = pattern.exec(rest);
    if (!match) continue;
    found.push([match.index, kind]);
    rest = rest.slice(0, match.index) + ' '.repeat(match[0].length) + rest.slice(match.index + match[0].length);
  }
  return found.sort((a, b) => a[0] - b[0]).map(([, kind]) => kind).slice(0, 2);
}

/** How long, in minutes, from "for 30 minutes", "for an hour", "for half an hour", "for 2 hours"; null without one. */
export function sleepMinutes(said) {
  if (/\bfor half an hour\b/.test(said)) return 30;
  if (/\b(?:for an hour and a half|for 90 minutes)\b/.test(said)) return 90;
  const match = /\bfor (\d{1,3}|[a-z]+(?: [a-z]+)?) (minutes?|mins?|hours?)\b/.exec(said);
  if (!match) return null;
  const n = /^\d+$/.test(match[1]) ? Number(match[1]) : NUMBERS[match[1]] ?? NUMBERS[match[1].split(' ').at(-1)];
  if (!n) return null;
  return Math.max(1, Math.min(600, /^h/.test(match[2]) ? n * 60 : n));
}

/**
 * A sleep sounds request: { sleep: { kind, also?, minutes } } to play, { sleep: { stop: true } } to stop, or null.
 * playing: whether they play now (plain "stop" then means them).
 */
export function sleepCommand(text, playing = false) {
  const said = plain(text);
  if (/^(?:stop|pause|turn off|end|quiet|silence|enough)(?: (?:the |that |it|those |these ))?(?:(?:sleep |rain |ocean |wave |wind |fire |cricket |fan |thunder |storm |cabin |white noise |pink noise |brown noise |stream )?(?:sounds?|noise))?(?: please)?$/.test(said)) {
    if (/sounds?|noise/.test(said) || playing) return /sounds?|noise/.test(said) && !playing ? { sleep: { stop: true, none: true } } : { sleep: { stop: true } };
    return null;
  }
  const wantsSleep = /\b(?:help me (?:fall )?(?:a)?sleep|sleep sounds?|something to (?:fall a)?sleep to|i can'?t sleep)\b/.test(said);
  const sounds = /\b(?:sounds?|noise)\b/.test(said) || /\bsound of\b/.test(said);
  if (!wantsSleep && !sounds) return null;
  if (/^(?:what|why|how|who|does|is|are)$/.test(said.split(' ')[0])) return null; // a question about sounds
  const kinds = kindsIn(said);
  if (!kinds.length && wantsSleep) kinds.push('rain');
  if (!kinds.length) return null;
  // "turn on the fan" is the home's fan, not fan sounds.
  if (kinds.includes('fan') && !sounds) return null;
  return { sleep: { kind: kinds[0], ...(kinds[1] ? { also: kinds[1] } : {}), minutes: sleepMinutes(said) ?? 60 } };
}

const lower = (name) => name.replace(/^A /, 'a ').replace(/^(Rain|Ocean|Wind|Crickets|White|Pink|Brown)/, (word) => word.toLowerCase());

/** What jaxels says to a sleep request. */
export function sleepReply({ kind, also, minutes, stop, none }) {
  if (stop) return none ? 'No sleep sounds are playing.' : '[[sleepy]] Okay, fading them out.';
  const time = minutes % 60 === 0 ? `${minutes / 60 === 1 ? 'an hour' : `${minutes / 60} hours`}` : `${minutes} minutes`;
  return `[[sleepy]] ${SLEEP_KINDS[kind]}${also ? ` and ${lower(SLEEP_KINDS[also])}` : ''} for ${time}. ${minutes >= 5 ? 'They fade out at the end.' : ''}`.trim();
}

// The sleep timer: the music (and sleep sounds) stop after a while, as "stop" by voice would.
//   "sleep timer for 30 minutes", "stop the music in an hour", "turn this off in 20 minutes",
//   "cancel the sleep timer", "how long is left on the sleep timer"
const MUSIC = '(?:the )?(?:music|song|songs|radio|podcast|playing|it|this|that|everything|the sound|sound)';
/** { sleepTimer: { minutes } }, { sleepTimer: { cancel: true } }, { sleepTimer: { ask: true } } or null. */
export function sleepTimerCommand(text) {
  const said = plain(text);
  if (/^(?:cancel|stop|turn off|remove|delete|clear)(?: the| my)? sleep timer$/.test(said)) return { sleepTimer: { cancel: true } };
  if (/^(?:how (?:long|much time)(?: is)?(?: left)? (?:on|until|before) (?:the |my )?sleep timer|when (?:does|will) (?:the )?(?:music|sleep timer) (?:stop|end|go off))/.test(said)) return { sleepTimer: { ask: true } };
  const asked = /^(?:(?:set|start)(?: a| the| my)? )?sleep timer(?: for| to| of)? (.+)$/.exec(said)
    || new RegExp(`^(?:stop|turn off|end|pause|switch off) ${MUSIC} (?:in|after) (.+)$`).exec(said)
    || new RegExp(`^(?:turn|switch) ${MUSIC} off (?:in|after) (.+)$`).exec(said);
  if (!asked) return null;
  const minutes = sleepMinutes(`for ${asked[1].replace(/^(?:another|the next) /, '')}`);
  return minutes ? { sleepTimer: { minutes } } : null;
}

export function sleepTimerReply({ minutes, cancel, ask }, left = 0) {
  const time = (n) => n % 60 === 0 ? (n === 60 ? 'an hour' : `${n / 60} hours`) : n > 60 ? `${Math.floor(n / 60)} hour${n >= 120 ? 's' : ''} and ${n % 60} minutes` : `${n} minute${n === 1 ? '' : 's'}`;
  if (cancel) return left ? '[[nod]] Sleep timer off.' : 'There is no sleep timer on.';
  if (ask) return left ? `The music stops in ${time(left)}.` : 'There is no sleep timer on.';
  return `[[sleepy]] Okay, the music stops in ${time(minutes)}.`;
}
