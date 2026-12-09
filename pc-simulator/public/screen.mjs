// What jaxels shows on its round screen while it talks, when the model asks for it with a cue (see screenPrompt in
// lib/tools.mjs): [[list]] before a sentence that names things, [[picture: red panda]], [[number]] before a number that
// matters, [[choose: the band | the song]]. Recipes and how-tos come as steps from the show_steps tool instead
// (server.mjs), one at a time until "next". The eyes shrink and move up out of the way, and come back after.
// Each part appears as its words are heard: the page's voice reports each word (app.mjs, voicedSentence).

/** The inside of a [[...]] screen cue: { kind: 'list' | 'number' | 'picture' | 'choose', arg }, or null. */
export function parseScreenCue(inner) {
  const text = String(inner || '').trim();
  const match = /^(list|number|picture|image|photo|choose|choice|options|camera)\s*(?::\s*(.*))?$/i.exec(text);
  if (!match) return null;
  const kind = { image: 'picture', photo: 'picture', choice: 'choose', options: 'choose' }[match[1].toLowerCase()] || match[1].toLowerCase();
  const arg = (match[2] || '').trim();
  if (kind === 'picture') return arg ? { kind, arg: arg.slice(0, 60) } : null;
  // A Home Assistant camera (lib/home-assistant.mjs): its entity, such as camera.front_door.
  if (kind === 'camera') return /^camera\.[a-z0-9_]{1,80}$/.test(arg) ? { kind, arg } : null;
  if (kind === 'choose') {
    const options = arg.split(/\s*[|/]\s*|\s+or\s+/i).map((option) => option.replace(/^["']|["'.?!]$/g, '').trim()).filter(Boolean).slice(0, 3);
    return options.length >= 2 ? { kind, arg: options } : null;
  }
  return { kind, arg: '' };
}

// For a clear ask, a hint to the home model with that one question (server.mjs, next to its search hint): given the
// rules alone, granite4:tiny-h showed something for about half of such asks (Dec 7 2026, on the Spot). Everything
// else is left to the model.
const HINTS = [
  [/\bhow (?:do|can|should|would) (?:i|you|we) (?:[a-z]+ )?(?:make|cook|bake|boil|fry|brew|prepare|grill|roast|change|fix|tie|clean|build|plant|install|set up|replace)\b|\brecipe\b|\bsteps? (?:to|for)\b|\bstep by step\b/i,
    ' It is steps to follow: call show_steps with them.', 'steps'],
  [/^(?:can you |could you |please )?show me\b(?! (?:the |my )?(?:weather|forecast|time|timers?|alarms?|reminders?|news|lyrics|volume|steps)\b)|\bwhat (?:does|do|did) .{1,40} look like\b|\b(?:picture|photo|image) of\b/i,
    ' Answer in words, no tool needed: begin with [[picture: its name in two words]], then describe it in one sentence.', 'picture'],
  // Measured on the home model: telling it to "write [[number]]" or "[[list]]" made it call calculate or web_search;
  // an example sentence alone did not.
  [/\bhow (?:tall|high|far|big|deep|long|old|heavy|fast|many|much)\b|\bwhat(?:'s| is) the (?:population|distance|height|speed|weight|temperature|depth|length)\b/i,
    ' Say it like this: "The Nile is [[number]] 6,650 kilometres long."', 'number'],
  [/^(?:list|name)\b|\blist (?:out |off )?(?:the|all|some|every|of|me)\b|\bwhat are (?:the|all the|some)\b|\b(?:what|which) (?:[a-z]+ ){0,2}[a-z]+s (?:are|have|has|can|do|make|live)\b|\b(?:types|kinds) of\b/i,
    ' Say it like this: "The noble gases are [[list]] helium, neon, argon and krypton."', 'list'],
];
// What comes before the ask itself: the wake word when it was heard with it, and "can you", "please".
const ASKING = /^[^a-z]*(?:(?:hey|hi|ok|okay)[^a-z]+)?(?:computer\b[^a-z]*)?(?:(?:(?:can|could|would|will) you|please)[^a-z]+)*/i;
const hintFor = (text) => { const said = String(text || '').replace(ASKING, ''); return HINTS.find(([pattern]) => pattern.test(said)); };
/** The hint for a question, or '' when none fits. */
export function screenHint(text) { return hintFor(text)?.[1] || ''; }
/** What a question clearly asks to see: 'steps', 'picture', 'number', 'list', or ''. */
export function screenAsk(text) { return hintFor(text)?.[2] || ''; }

// Asked to show something, the home model called a tool instead in most tries (play_music "koala song", world_time
// for the Eiffel Tower; Dec 7 2026), with any wording of the hint. So for a clear ask the brain shows the picture
// itself and the model only describes it.
const PICTURE_ASKS = [
  /^show me (?:an? |the |some )?(?:(?:picture|photo|image|pic)s? of )?(?:an? |the |some )?(.+)$/i,
  /\bwhat (?:does|do|did) (?:an? |the |some )?(.+?) look like\b/i,
  /\b(?:picture|photo|image|pic)s? of (?:an? |the |some )?(.+)$/i,
];
const NOT_PICTURES = /^(?:(?:the |my |your )?(?:weather|forecast|time|timers?|alarms?|reminders?|news|lyrics|volume|steps|settings|how|what|where|when|why|who|it|that|this|them|me|you|something|anything|more)\b)/i;
/** The thing a question clearly asks to be shown ("Can you show me a koala?" -> "koala"), or ''. */
export function pictureAsked(text) {
  const said = String(text || '').replace(ASKING, '').trim().replace(/[\s.?!]+$/, '');
  for (const pattern of PICTURE_ASKS) {
    const thing = pattern.exec(said)?.[1]?.replace(/^(?:a |an |the |some )/i, '').replace(/\s+(?:please|for me|now|again)$/i, '').trim();
    if (!thing) continue;
    if (NOT_PICTURES.test(thing) || thing.split(/\s+/).length > 4 || /[^\p{L}\p{N}' -]/u.test(thing)) return '';
    return thing;
  }
  return '';
}

// What comes before the list in the same sentence ("The panda family includes", "There are three:").
const LEAD = /^(.*?\b(?:includes?|including|are|is|has|have|like|such as|there's|there are|namely|for example))\s+/i;
const ITEM_JOIN = /,\s*(?:and\s+|or\s+)?|;\s*|\s+(?:and|or)\s+/gi;

/** The things named in a sentence, from where a [[list]] cue stands: [{ at, text }], at being each one's place in
 * text, so it appears as it is said. Fewer than two things: none. */
export function listItems(text) {
  let start = 0, body = String(text || '');
  const colon = body.indexOf(':');
  if (colon >= 0 && colon < body.length - 2) start = colon + 1;
  else {
    const firstComma = body.indexOf(',');
    const lead = LEAD.exec(body);
    if (lead && (firstComma < 0 || lead[1].length < firstComma)) start = lead[0].length;
  }
  const end = body.search(/[.!?](?:\s|$)/);
  body = body.slice(0, end >= 0 ? end : body.length);
  const items = [];
  let from = start;
  const add = (to) => {
    const raw = body.slice(from, to), lead = raw.length - raw.trimStart().length;
    let item = raw.trim().replace(/^(?:and|or|also|plus)\s+/i, ''), at = from + lead + (raw.trim().length - item.length);
    const article = /^(?:the|a|an)\s+/i.exec(item);
    if (article) item = item.slice(article[0].length);
    // The sentence going on after the last thing ("... and papayas are high in vitamin C").
    item = item.replace(/\s+(?:are|is|were|was|have|has|can|contain|contains|make|makes)\b.*$/i, '').replace(/[\s,;:]+$/, '').replace(/\s+(?:and|or)$/i, '');
    // A word between commas that is not a thing ("and, unofficially, the stuffed panda").
    if (/^(?:and|or|also|plus|then|finally|lastly|[a-z]+ly)$/i.test(item)) return;
    if (item && item.split(/\s+/).length <= 6) items.push({ at, text: item[0].toUpperCase() + item.slice(1) });
  };
  for (const join of body.slice(start).matchAll(ITEM_JOIN)) { const to = start + join.index; add(to); from = to + join[0].length; }
  add(body.length);
  // "You could try pasta, tacos or a stir fry": the first thing is only as long as the shortest other one.
  const first = items[0], words = first?.text.split(/\s+/) || [];
  if (items.length >= 2 && /^(?:you|we|i|it|they|there|this|that|these|those|some|my|your|our)$/i.test(words[0])) {
    const keep = Math.min(...items.slice(1).map((item) => item.text.split(/\s+/).length)), cut = words.slice(-keep).join(' ');
    first.at += first.text.length - cut.length; first.text = cut[0].toUpperCase() + cut.slice(1);
  }
  return items.length >= 2 ? items.slice(0, 8) : [];
}

/** The number a [[number]] cue points to, in text from the cue: { at, value, label } or null. label is up to three
 * words after it ("metres tall"). */
export function numberIn(text) {
  const match = /(-?\d[\d,]*(?:\.\d+)?)(\s?(?:%|°\s?[CF]?|percent\b))?/.exec(String(text || ''));
  if (!match) return null;
  const rest = text.slice(match.index + match[0].length);
  const label = (/^\s+((?:(?!(?:and|which|that|so|but|when|in|on|at|of|the|to|for|with|from|by|or|it|is|was)\b)[\p{L}'’-]+\s?){1,3})/u.exec(rest)?.[1] || '').trim();
  return { at: match.index, value: match[1], unit: (match[2] || '').trim(), label };
}

const HOLD_MS = 8000; // how long a list, picture or number stays after the answer ends
const CAMERA_MS = 60_000; // how long a camera shows

/** The screen layer over the eyes (in the .bezel, beside the eyes' iframe). */
export class Screen {
  /** look(gesture) moves the eyes (a shell gesture); picture(query) resolves to an image address or ''; choose(text)
   * asks with a tapped choice. */
  constructor(bezel, { look = () => {}, picture = async () => '', choose = () => {} } = {}) {
    Object.assign(this, { bezel, look, picture, choose });
    this.layer = document.createElement('div');
    this.layer.className = 'screen-card';
    this.layer.setAttribute('aria-live', 'polite');
    bezel.append(this.layer);
    this.kind = ''; this.timer = 0; this.pictures = new Map();
  }
  get showing() { return Boolean(this.kind); }

  /** Starts finding a picture as soon as its cue is known, so it is ready when its words are said. */
  prefetch(query) {
    const key = query.toLowerCase();
    // The image itself loads now too (the page keeps it), so it shows the moment its words are said.
    if (!this.pictures.has(key)) this.pictures.set(key, this.picture(query).then((src) => { if (src) new Image().src = src; return src; }).catch(() => ''));
    if (this.pictures.size > 20) this.pictures.delete(this.pictures.keys().next().value);
    return this.pictures.get(key);
  }

  open(kind) {
    clearTimeout(this.timer);
    if (this.kind !== kind) {
      this.layer.replaceChildren();
      this.layer.dataset.kind = kind;
    }
    this.kind = kind;
    this.layer.style.fontSize = `${(this.layer.clientWidth || this.bezel.clientWidth || 480) / 30}px`;
    this.bezel.classList.add('screen-on');
    this.layer.classList.add('on');
  }

  /** One event from a sentence as its words are heard (app.mjs). */
  handle(event) {
    if (event.kind === 'item') {
      if (this.kind !== 'list') this.open('list');
      const row = document.createElement('div');
      row.className = 'screen-item'; row.textContent = event.text;
      this.layer.append(row);
      this.layer.classList.toggle('many', this.layer.children.length > 5);
      requestAnimationFrame(() => requestAnimationFrame(() => row.classList.add('on')));
      if (this.layer.children.length === 1) this.look({ gesture: 'look', y: -.55, strength: .5, duration_ms: 700, source: 'auto' });
    } else if (event.kind === 'number') {
      this.open('number');
      this.layer.replaceChildren();
      const big = document.createElement('div'), label = document.createElement('div');
      big.className = 'screen-number'; label.className = 'screen-label';
      label.textContent = event.label;
      this.layer.append(big, label);
      this.count(big, event.value, event.unit);
      this.look({ gesture: 'widen', strength: .5, duration_ms: 600, source: 'auto' });
    } else if (event.kind === 'picture') {
      const turn = this.turn;
      void this.prefetch(event.arg).then((src) => {
        if (!src || this.turn !== turn) return;
        this.open('picture');
        this.layer.replaceChildren();
        const image = new Image();
        image.className = 'screen-picture'; image.alt = event.arg; image.decoding = 'async';
        image.onload = () => { image.classList.add('on'); this.look({ gesture: 'look', y: -.5, strength: .45, duration_ms: 800, source: 'auto' }); };
        image.onerror = () => this.clear();
        image.src = src;
        this.layer.append(image);
      });
    } else if (event.kind === 'camera') {
      // A Home Assistant camera, its picture fetched again about once a second, for a minute or until tapped.
      this.open('camera');
      this.layer.replaceChildren();
      const image = new Image(), began = performance.now(), turn = this.turn;
      image.className = 'screen-picture screen-camera'; image.alt = 'Camera'; image.decoding = 'async';
      let first = true;
      const next = () => {
        if (this.kind !== 'camera' || this.turn !== turn || performance.now() - began > CAMERA_MS) { if (this.kind === 'camera' && this.turn === turn) this.clear(); return; }
        image.src = `/api/home/camera/${event.arg}?t=${Date.now()}`;
      };
      image.onload = () => {
        if (first) { first = false; image.classList.add('on'); this.look({ gesture: 'look', y: -.5, strength: .45, duration_ms: 800, source: 'auto' }); }
        this.cameraTimer = setTimeout(next, 900);
      };
      image.onerror = () => { if (first) this.clear(); else this.cameraTimer = setTimeout(next, 2000); };
      image.onclick = (click) => { click.stopPropagation(); this.clear(); };
      this.layer.append(image);
      next();
    } else if (event.kind === 'choose') {
      this.open('choose');
      this.layer.replaceChildren();
      const row = document.createElement('div');
      row.className = 'screen-choices';
      for (const option of event.arg) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = option;
        button.onclick = (click) => { click.stopPropagation(); this.clear(); this.choose(option); };
        row.append(button);
      }
      this.layer.append(row);
    }
  }

  /** Steps from show_steps (server.mjs): { title, steps, index } or { done: true }. */
  steps(data) {
    if (data.done || !Array.isArray(data.steps)) { if (this.kind === 'steps') this.clear(); return; }
    this.open('steps');
    const index = Math.max(0, Math.min(data.steps.length - 1, Number(data.index) || 0));
    const count = document.createElement('div'), text = document.createElement('div'), hint = document.createElement('div');
    count.className = 'screen-label'; text.className = 'screen-step'; hint.className = 'screen-hint';
    count.textContent = `${data.title ? `${data.title} · ` : ''}Step ${index + 1} of ${data.steps.length}`;
    text.textContent = data.steps[index];
    hint.textContent = index + 1 < data.steps.length ? 'say "next"' : 'last step';
    this.layer.replaceChildren(count, text, hint);
  }

  /** A new turn: what an earlier answer showed goes, except steps, which stay until they are done. */
  newTurn(id) {
    this.turn = id;
    if (this.kind && this.kind !== 'steps') this.clear();
  }

  /** The answer has been said: a list, picture or number stays a little longer to read. Choices stay for the reply. */
  replyDone() {
    if (!this.kind || this.kind === 'steps') return;
    clearTimeout(this.timer);
    // A camera stays up for its minute (or until tapped).
    if (this.kind === 'camera') return;
    this.timer = setTimeout(() => this.clear(), this.kind === 'choose' ? 20000 : HOLD_MS);
  }

  clear() {
    clearTimeout(this.timer); clearTimeout(this.cameraTimer);
    if (!this.kind) return;
    this.kind = '';
    this.layer.classList.remove('on', 'many');
    this.bezel.classList.remove('screen-on');
    setTimeout(() => { if (!this.kind) this.layer.replaceChildren(); }, 500);
  }

  count(element, value, unit) {
    const digits = value.replace(/,/g, ''), target = Number(digits), decimals = (digits.split('.')[1] || '').length;
    const show = (n) => { element.textContent = `${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${unit}`; };
    // Years and small numbers are shown as they are; bigger ones count up for about a second.
    if (!Number.isFinite(target) || (decimals === 0 && /^(1[5-9]|20)\d\d$/.test(digits)) || Math.abs(target) < 20) { element.textContent = `${value}${unit}`; return; }
    const began = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - began) / 900), eased = 1 - (1 - p) ** 3;
      show(target * eased);
      if (p < 1 && element.isConnected) requestAnimationFrame(step); else element.textContent = `${value}${unit}`;
    };
    requestAnimationFrame(step);
  }
}
