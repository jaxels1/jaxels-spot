// Live facial performance while jaxels talks.
// 1. The model may place invisible cues such as [[curious]], [[sad 0.4]] or [[wink]] before the words they go with.
//    cueFilter strips them from the stream (so they are never shown or spoken) and reports them in order.
// 2. TextPerformer plays the reply at speaking pace and gives it natural body language (see the class below).
import { gestureNames } from './agent-eyes.mjs';
import { moodNames } from './eye-dsl.mjs';

const OPEN = '[[', CLOSE = ']]', MAX_CUE = 48;
const aliases = {
  'look left': ['look', { x: -1 }], 'look right': ['look', { x: 1 }], 'look up': ['look', { y: 1 }], 'look down': ['look', { y: -1 }],
  'look away': ['look', { x: .8, y: .35 }], 'roll eyes': ['roll_eyes', {}], 'eye roll': ['roll_eyes', {}], wink: ['wink_right', {}],
  smile: ['laugh', { strength: .6 }], giggle: ['laugh', { strength: .8 }], 'tilt left': ['tilt', { x: -1 }], 'tilt right': ['tilt', { x: 1 }],
};

// Parses the inside of a [[...]] cue. Returns { expression, intensity } or { gesture, ... }, or null when unknown.
export function parseCue(inner, known = moodNames) {
  const text = String(inner).trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!text || text.length > MAX_CUE) return null;
  if (aliases[text]) { const [gesture, extra] = aliases[text]; return { gesture, ...extra }; }
  const match = text.match(/^([a-z][a-z ]*?)\s*(-?\d*\.?\d+)?$/);
  if (!match) return null;
  const name = match[1].trim().replace(/ /g, '_'), amount = match[2] === undefined ? undefined : Number(match[2]);
  if (known.includes(name)) return { expression: name, ...(Number.isFinite(amount) ? { intensity: amount } : {}) };
  if (gestureNames.includes(name)) return { gesture: name, ...(Number.isFinite(amount) ? { strength: amount } : {}) };
  return null;
}

// Streaming filter. onText receives clean text; onCue receives the raw cue text in stream order.
export function cueFilter(onText, onCue) {
  let held = '', last = '', dropSpace = false;
  const flushText = (text) => {
    // Drop one space a cue leaves behind, so "word [[wink]] next" reads "word next".
    if (dropSpace && text) { if (/\s/.test(last) || !last) text = text.replace(/^ /, ''); dropSpace = false; }
    if (text) { onText(text); last = text.at(-1); }
  };
  return {
    push(chunk) {
      let text = held + String(chunk ?? '');
      held = '';
      for (;;) {
        const open = text.indexOf(OPEN);
        if (open < 0) {
          // Keep a lone trailing '[' in case the next chunk completes '[['.
          if (text.endsWith('[')) { held = '['; text = text.slice(0, -1); }
          flushText(text); return;
        }
        flushText(text.slice(0, open));
        const close = text.indexOf(CLOSE, open + 2);
        if (close < 0) {
          if (text.length - open > MAX_CUE + 4) { flushText(text.slice(open, open + 2)); text = text.slice(open + 2); continue; }
          held = text.slice(open); return;
        }
        onCue(text.slice(open + 2, close));
        text = text.slice(close + 2);
        dropSpace = true;
      }
    },
    finish() { const rest = held; held = ''; flushText(rest); },
  };
}

const LAUGH = /^(?:ha(?:ha)+|hah|heh(?:eh)*|hehe+|lol|lmao|haha+)$/;
const YES = new Set(['yes', 'yeah', 'yep', 'yup', 'sure', 'absolutely', 'exactly', 'definitely', 'indeed', 'correct', 'right']);
const NO = new Set(['no', 'nope', 'nah', 'never']);
const WOW = new Set(['wow', 'whoa', 'woah', 'amazing', 'awesome', 'incredible', 'fantastic', 'brilliant', 'wonderful', 'love', 'perfect']);
const SAD = new Set(['sorry', 'unfortunately', 'sadly', 'oops', 'afraid', 'apologies', 'regret']);
const FILLER = new Set(['hmm', 'hmmm', 'hm', 'um', 'umm', 'uhm', 'uh', 'er', 'erm', 'ehm']);
const SURPRISE = new Set(['what', 'wait', 'really', 'seriously', 'huh', 'oh']);
const CHECK = new Set(['check', 'see', 'look', 'find', 'pull', 'grab', 'fetch', 'search']);
// Hedges and self-corrections ("or well, mostly rest") get a small knowing nod.
const HEDGE = new Set(['mostly', 'mainly', 'basically', 'kinda', 'pretty', 'technically', 'partly', 'almost', 'usually', 'generally', 'roughly', 'sorta']);
const INTENSIFIER = new Set(['very', 'really', 'so', 'super', 'totally', 'completely', 'extremely', 'way', 'such']);
const SMALL = new Set(['the', 'and', 'but', 'with', 'that', 'this', 'there', 'their', 'about', 'because', 'which', 'would', 'could', 'should', 'through', 'without']);
// Character moves are memorable; repeating one within a couple of seconds reads as a tic, so it is skipped instead.
const EXPRESSIVE = new Set(['laugh', 'droop', 'widen', 'tilt', 'eager', 'ponder', 'shake', 'hop', 'wink_left', 'wink_right', 'roll_eyes', 'squint']);

// What the user says gets a reaction of its own the moment it is sent, before any reply: an eyebrow flash for a
// greeting, a nod for thanks, a soft droop for bad news, a little hop for good news, a tilt for a question.
// Most messages get none, so the reaction means something when it comes. Its own name at the start ("jaxels, ...")
// gets the greeting's flash too: you called?
const GREETING = /^(?:hey|hi|hello|hiya|howdy|yo|heya|sup|good (?:morning|afternoon|evening)|morning|jaxels|axel)\b/;
const THANKS = /\b(?:thanks|thank you|thank u|thx|ty|cheers|appreciate it)\b/;
const LOW = new Set(['sad', 'tired', 'exhausted', 'sick', 'ill', 'stressed', 'upset', 'lonely', 'depressed', 'anxious', 'worried', 'hurt',
  'crying', 'awful', 'terrible', 'horrible', 'miserable', 'scared', 'died', 'lost', 'broke', 'failed', 'rough']);
const HIGH = new Set(['got', 'won', 'passed', 'yay', 'finally', 'excited', 'amazing', 'awesome', 'great', 'love', 'guess', 'promoted', 'engaged']);
export function firstImpression(text, random = Math.random) {
  const said = String(text ?? '').trim().toLowerCase();
  if (!said || said.length > 400) return null;
  const words = said.match(/[\p{L}']+/gu) || [];
  const side = random() < .5 ? -1 : 1;
  if (GREETING.test(said)) return { gesture: 'raise', strength: .95 };
  if (THANKS.test(said)) return { gesture: 'nod', strength: .55, duration_ms: 640 };
  if (words.some((word) => LOW.has(word)) && !said.endsWith('?')) return { gesture: 'droop', strength: .5, duration_ms: 1100 };
  if (said.includes('!') && words.some((word) => HIGH.has(word))) return { gesture: 'hop', strength: .7 };
  if (said.endsWith('?')) return { gesture: 'tilt', x: side, strength: .5, duration_ms: 900 };
  return null;
}

// Speaking pace, matching speech-motion.mjs so text replies and voiced replies feel alike.
const wordMs = (word) => Math.min(420, 105 + [...word].length * 20);

// The performer acts like a speaker rather than a keyword trigger. Most of the time the face is calm.
// Motion comes where people move: a glance away when a thought starts, an eyebrow flash or small nod on the stressed
// word, a nod to land a statement, a tilt for a question, and a real reaction only when the words carry one.
export class TextPerformer {
  // on.gesture(g) plays an automatic reaction; on.cue(event) applies a model cue; on.active(bool) reports talking.
  constructor(on, { now = () => performance.now(), random = Math.random, schedule = (f, ms) => setTimeout(f, ms), cancel = (timer) => clearTimeout(timer) } = {}) {
    Object.assign(this, { on, now, random, schedule, cancel });
    this.reset();
  }
  reset() {
    this.cancel?.(this.timer);
    // Each reply gets its own energy, so one answer is lively and the next more composed.
    Object.assign(this, { queue: [], partial: '', timer: null, playing: false, lastReaction: -Infinity, lastBeat: -Infinity,
      lastGlance: -Infinity, lastEmotion: -Infinity, used: new Map(), words: 0, sentenceWords: 0, previous: ['', ''],
      finished: false, cued: false, energy: .72 + .28 * this.random() });
  }
  // Runs fn in stream order, after the words before it have played, then waits holdMs before the next item.
  after(fn, holdMs = 0) { this.flushPartial(); this.queue.push({ run: fn, ms: holdMs }); this.play(); }
  // True once anything has been said or cued in this reply.
  get started() { return this.words > 0 || this.cued; }
  get busy() { return this.timer !== null || this.playing || this.queue.length > 0 || Boolean(this.partial); }

  push(text) {
    const value = this.partial + String(text ?? '');
    // Hold back a word that may continue in the next chunk.
    const cut = value.search(/[\p{L}\p{N}'’]+$/u);
    this.partial = cut >= 0 ? value.slice(cut) : '';
    this.enqueue(cut >= 0 ? value.slice(0, cut) : value);
    this.play();
  }
  // Plays text right away with no reading pace, for words the voice is speaking now.
  pushNow(text) { this.flushPartial(); this.enqueue(String(text ?? ''), true); this.play(); }
  cue(event) { this.cued = true; this.flushPartial(); this.queue.push({ cue: event, ms: 0 }); this.play(); }
  finish() { this.flushPartial(); this.finished = true; this.play(); }
  flushPartial() { if (this.partial) { this.enqueue(this.partial); this.partial = ''; } }

  enqueue(text, now = false) {
    for (const [token] of text.matchAll(/\.{3}|…|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[?!.,;:—]/gu)) {
      if (/^[\p{L}\p{N}]/u.test(token)) this.queue.push({ word: token, ms: now ? 0 : wordMs(token) });
      else this.queue.push({ mark: token === '…' ? '...' : token, ms: now ? 0 : /[,;:—]/.test(token) ? 105 : token === '...' ? 320 : 170 });
    }
  }

  play() {
    if (this.timer !== null) return;
    if (!this.queue.length) {
      if (this.playing && (this.finished || !this.partial)) { this.playing = false; this.on.active?.(false); }
      return;
    }
    // When text arrives far faster than it can be performed, skip ahead to stay near the words on screen.
    // Cues and staged steps still run, in order.
    while (this.queue.length > 60) { const skipped = this.queue.shift(); if (skipped.run) skipped.run(); else if (skipped.cue) this.on.cue?.(skipped.cue); }
    const item = this.queue.shift();
    if (!this.playing && !item.run) { this.playing = true; this.on.active?.(true); }
    this.react(item);
    this.timer = this.schedule(() => { this.timer = null; this.play(); }, item.ms);
  }

  gesture(gesture, extra = {}, cooldown = 260) {
    const at = this.now();
    if (at - this.lastReaction < cooldown) return false;
    if (EXPRESSIVE.has(gesture) && at - (this.used.get(gesture) ?? -Infinity) < 2400) return false;
    // Eyebrow flashes in quick succession read as a twitch, so they keep a little distance from each other.
    if (gesture === 'raise' && at - (this.used.get('raise') ?? -Infinity) < 1200) return false;
    this.lastReaction = at; this.used.set(gesture, at);
    // Every reaction varies a little in strength and timing, scaled by this reply's energy.
    const strength = Math.min(1.5, (extra.strength ?? 1) * this.energy * (.86 + .28 * this.random()));
    const out = { gesture, source: 'auto', ...extra, strength };
    if (extra.duration_ms) out.duration_ms = Math.round(extra.duration_ms * (.9 + .2 * this.random()));
    this.on.gesture?.(out);
    return true;
  }
  glance(x, y, ms, strength = .7) {
    if (!this.gesture('look', { x, y, duration_ms: ms, strength })) return false;
    this.lastGlance = this.now(); return true;
  }

  react(item) {
    if (item.run) { item.run(); return; }
    const at = this.now();
    if (item.cue) {
      // A model cue owns its moment. Feelings need time to read, so one that lands too soon after the last is dropped.
      if (item.cue.type === 'expression' || item.cue.spec) {
        if (at - this.lastEmotion < 1300) return;
        this.lastEmotion = at;
      }
      // A cued move counts as used, so the automatic reaction to the same words does not repeat it.
      if (item.cue.gesture) this.used.set(item.cue.gesture, at);
      this.lastReaction = at + 250; this.on.cue?.(item.cue); return;
    }
    const side = () => (this.random() < .5 ? -1 : 1);
    if (item.mark) {
      const mark = item.mark;
      if (mark === '?') this.gesture('tilt', { x: side(), strength: .75, duration_ms: 1000 }, 200);
      else if (mark === '!') this.gesture('raise', { strength: .95 }, 200);
      else if (mark === '...') this.glance(.4 * side(), .3, 820, .75);
      else if (mark === '.' && this.sentenceWords > 2) {
        // A statement lands with a small nod most of the time, otherwise a blink.
        const roll = this.random();
        if (roll < .55) this.gesture('dip', { strength: .75, duration_ms: 520 }, 200); else if (roll < .8) this.gesture('blink', {}, 200);
      }
      if ('.?!'.includes(mark)) this.sentenceWords = 0;
      return;
    }
    this.words++; this.sentenceWords++;
    const raw = item.word, word = raw.toLowerCase().replace(/’/g, "'"), [before, last] = this.previous;
    this.previous = [last, word];
    if (FILLER.has(word)) {
      // A filler at the start is real thinking: squished eyes that hunt. Later it is just a glance up.
      if (this.words <= 3) this.gesture('ponder', { x: side(), strength: .8, duration_ms: 950 }, 150);
      else this.glance(.35 * side(), .45, 650, .7);
      return;
    }
    if (CHECK.has(word) && last === 'me' && before === 'let') { this.gesture('eager', { strength: .85 }, 150); return; }
    if (LAUGH.test(word)) { this.gesture('laugh', { strength: .85 }, 150); return; }
    if (SAD.has(word)) { this.gesture('droop', { strength: .75 }, 150); return; }
    if (WOW.has(word)) { this.gesture('raise', { strength: 1 }, 150); return; }
    if (SURPRISE.has(word) && this.sentenceWords <= 2) { this.gesture('widen', { strength: .8, duration_ms: 560 }, 150); return; }
    if (YES.has(word) && (this.sentenceWords <= 3 || word !== 'right')) { this.gesture('nod', { strength: .7, duration_ms: 680 }, 150); return; }
    if (NO.has(word) && this.sentenceWords <= 3) { this.gesture('shake', { strength: .5 }, 150); return; }
    if (HEDGE.has(word)) { this.gesture('dip', { strength: .7, duration_ms: 680 }, 150); return; }
    if ((word === 'well' && ['or', 'oh', 'ah'].includes(last)) || (word === 'mean' && last === 'i') || (word === 'actually' && this.sentenceWords > 2)) {
      // A change of thought: a quick look aside.
      this.glance(.4 * side(), .2, 480, .75); return;
    }
    // A thought starting: speakers often look away for a moment, then come back to the listener.
    if (this.sentenceWords === 1 && at - this.lastGlance > 1500 && this.random() < .5 * this.energy) {
      this.glance((.3 + .2 * this.random()) * side(), .15 + .2 * this.random(), 700 + 300 * this.random(), .75); return;
    }
    // The stressed word gets an eyebrow flash or a small nod.
    const stressed = (raw.length >= 7 && !SMALL.has(word)) || /^\d/.test(raw) || /^[A-Z]{2,}$/.test(raw)
      || (/^[A-Z]/.test(raw) && this.sentenceWords > 1 && word !== 'i') || INTENSIFIER.has(last);
    if (stressed && at - this.lastBeat > 750) {
      // An eyebrow flash or a small nod; a flash too soon after the last one becomes the nod.
      const flash = this.random() < .55 && at - (this.used.get('raise') ?? -Infinity) >= 1200;
      if (this.gesture(flash ? 'raise' : 'dip', { strength: .6, ...(flash ? {} : { duration_ms: 460 }) }, 220)) this.lastBeat = at;
      return;
    }
    // Never frozen: after a long stretch with nothing, a small natural movement.
    if (at - this.lastReaction > 2100) {
      if (this.random() < .5) this.glance(.3 * side(), .1, 600, .6); else this.gesture('dip', { strength: .5, duration_ms: 480 });
    }
  }
}
