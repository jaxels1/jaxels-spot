// Routines taught by voice: no app, no menus.
//   "when I say movie time, dim the lights, turn down the volume and play some jazz"
//   "movie time"                       runs the steps, in order, each the way it would run said alone
//   "what routines do you know"        lists them;  "forget movie time" / "delete the movie time routine"
// Steps are what jaxels already does without the AI (volume, timers, music, sleep sounds, glance screens, the night
// screen, Home Assistant) plus "say ...". A step it could not do alone is refused when taught, not when run.
// Kept in settings as routines: [{ phrase, steps }] (at most 24, 8 steps each).

export const plainWords = (text) => String(text).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const phraseOf = (text) => plainWords(text).replace(/^(?:hey |ok |okay )?(?:it'?s |its )?/, '').replace(/(?: please| now| jaxels)+$/, '').trim();

// "and" joins two steps only before a word that starts one, so "rock and roll" stays one step.
const VERBS = 'turn|switch|play|set|start|stop|show|open|close|lock|unlock|dim|brighten|say|tell|pause|resume|put|make|lower|raise|cancel|skip|good|remind|announce|volume|mute|unmute|wake|go';
const SPLIT = new RegExp(`\\s*,\\s*(?:and\\s+)?(?:then\\s+)?|\\s+and then\\s+|\\s+then\\s+|\\s+and\\s+(?=(?:${VERBS})\\b)`);

/** Steps from "dim the lights, turn down the volume and play some jazz". */
export function splitSteps(text) {
  return String(text).split(SPLIT).map((step) => step.trim().replace(/^(?:please |and |then )+/i, '').replace(/[.!]+$/, '')).filter(Boolean).slice(0, 8);
}

/**
 * What a routine request is: { teach: { phrase, steps } }, { forget: phrase }, { list: true }, { run: routine }, or null.
 * routines: the ones kept now.
 */
export function routineCommand(text, routines = []) {
  const raw = String(text).trim().replace(/[.!?]+$/, '');
  const teach = /^(?:(?:hey |ok |okay )?jaxels,? )?(?:when(?:ever)?|if) i say[,:]?\s*["“']?(.{2,60}?)["”']?\s*[,:]\s*(?:you should |please |then |can you )?(.{3,})$/i.exec(raw)
    || /^(?:make|create|add|set up) a routine (?:called|named) ["“']?(.{2,60}?)["”']?\s*(?:that|which|to|:|,)\s*(?:will )?(.{3,})$/i.exec(raw);
  if (teach) {
    const phrase = phraseOf(teach[1]), steps = splitSteps(teach[2]);
    if (phrase.split(' ').length > 6 || !steps.length) return null;
    return { teach: { phrase, steps } };
  }
  const said = plainWords(raw);
  const forget = /^(?:forget|delete|remove|stop doing)(?: the| my)? (?:routine (?:called |named )?)?(.+?)(?: routine)?$/.exec(said);
  if (forget && routines.some((r) => r.phrase === phraseOf(forget[1]))) return { forget: phraseOf(forget[1]) };
  if (/^(?:what|which) routines? (?:do you know|have i (?:taught|made|set up)|are there|do i have)|^(?:list|tell me|read me)(?: all)? (?:my |the )?routines$|^my routines$/.test(said)) return { list: true };
  const routine = routines.find((r) => r.phrase === phraseOf(raw));
  return routine ? { run: routine } : null;
}

/** "say good night" as a step: the words to say, or null. */
export function sayStep(step) {
  const match = /^(?:say|tell (?:me|us|everyone))\s+["“']?(.+?)["”']?$/i.exec(String(step).trim());
  return match ? match[1].slice(0, 200) : null;
}

const listed = (items) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The routines kept after teaching one (it replaces one with the same phrase; at most 24). */
export function withRoutine(routines, routine) {
  return [...routines.filter((r) => r.phrase !== routine.phrase), routine].slice(-24);
}

export function taughtReply({ phrase, steps }, unknown = []) {
  if (unknown.length) return `[[tilt]] I can't do ${listed(unknown.map((step) => `"${step}"`))} by myself, so I didn't save it. Routines can set the volume, timers and alarms, play music or sleep sounds, show the weather or your calendar, control your home and say things.`;
  return `[[nod]] Got it. When you say "${phrase}", I'll ${listed(steps.map((step) => step.replace(/\bmy\b/gi, 'your').replace(/\bme\b/gi, 'you')))}.`;
}

export function listReply(routines) {
  if (!routines.length) return 'You haven\'t taught me any routines yet. Try: "When I say movie time, turn down the volume and play some jazz."';
  return `${routines.length === 1 ? 'One routine' : `${routines.length} routines`}: ${listed(routines.map((r) => `"${r.phrase}"`))}.`;
}
