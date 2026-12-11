// Cutting a reply into pieces for the voice as it is written (server.mjs turn).

// A cue for the face or screen, such as [[nod]] or [[picture: koala]]: never read out.
export const CUE_PATTERN = /\[\[[^\]]{0,48}\]\]/g;

// Whether at in text is inside a [[cue]], or one still being written: a sentence never ends there ([[picture: x]]
// was cut at its colon, and "[[picture:" was spoken).
export const inCue = (text, at) => text.lastIndexOf('[[', at) > text.lastIndexOf(']]', at);

// The first words of a reply go to the voice once there are this many, at a comma or before a word that starts a new
// part of the sentence (CLAUSE_START), where people pause too. On the home server the first sentence took 1.2 to
// 1.5 s from its first word to its first sound, against 0.6 s for one of 4 words (Dec 10 2026), and 4 words take
// about 1.4 s to say: time for the model to write the next part (22 tokens a second) before they are over.
const CLAUSE_WORDS = 4;
// Not "so" (also "so strong") nor "and"/"or" (also "sauce and garlic bread"): words that start a clause.
const CLAUSE_START = /\s(?=(?:because|which|where|when|while|whereas|but|since|although|though|unless|until)[\s,])/gi;
// A long first sentence with neither ("Avoid screens and bright lights at least an hour before bedtime to help your
// body…": 3.6 s to its first sound, Dec 10 2026) breaks before a phrase once PHRASE_WORDS words are there. Not before
// "in", "on", "at", "of" or "to": they often belong to the words before ("a region in space", "going to bed").
const PHRASE_WORDS = 7;
const PHRASE_START = /\s(?=(?:before|after|during|without|through|from|for|with)\s)/gi;
// Then before "and" or "or" once AND_WORDS words are there ("Thunder is caused by the rapid expansion, and contraction
// of air…" was one piece of 14 words: 1.4 s from its first word to its first sound, Dec 10 2026).
const AND_WORDS = 5;
const AND_START = /\s(?=(?:and|or)\s)/gi;
// Never right after a word that needs the next one ("the process by, which", "Cats purr not only, when"), nor
// between numbers ("between 5, and 10").
const BINDS = /(?:^|\s)(?:a|an|the|my|your|his|her|its|our|their|this|that|these|those|some|any|each|every|no|by|in|of|to|for|with|from|at|on|into|onto|through|during|under|over|about|than|as|between|not|only|just|even|also|both|either|neither|very|so|such|too|away|apart|and|or|but|is|are|was|were|be|been|being|has|have|had|do|does|did|can|could|will|would|should|may|might|must|[\d.,%]*\d[\d.,%]*)\s*$/i;
// And before a number to be shown ([[number]]), after a word that may end a piece ("The speed of light is approximately,
// 299,792,458 metres per second": the number alone is about 10 tokens; 4.2 s to the first sound, Dec 10 2026).
const NUMBER_START = /\s?(?=\[\[number\]\])/g;
const ARTICLE = /(?:^|\s)(?:a|an|the)\s*$/i;
const wordCount = (text) => text.replace(CUE_PATTERN, ' ').split(/\s+/).filter(Boolean).length;

/** Cuts streamed text into sentences for the voice. While early() is true, a first part of CLAUSE_WORDS words or more
 * ends one too: at a comma, or before a word that starts a clause, a phrase or "and", with a comma added for the voice
 * to pause on; or before a number. */
export function sentenceQueue(deliver, early = () => false) {
  let pending = '';
  return {
    append(text) {
      pending += text;
      while (pending.length) {
        let boundary = -1;
        for (const match of pending.matchAll(/[.!?…](?:\s|$)|[;:]\s/g)) if (!inCue(pending, match.index)) { boundary = match.index + 1; break; }
        let pause = false;
        if (early()) {
          const breaks = [...pending.matchAll(/,\s/g)].map((match) => ({ at: match.index + 1, pause: false, words: CLAUSE_WORDS }))
            .concat([...pending.matchAll(CLAUSE_START)].map((match) => ({ at: match.index, pause: true, words: CLAUSE_WORDS })))
            .concat([...pending.matchAll(PHRASE_START)].map((match) => ({ at: match.index, pause: true, words: PHRASE_WORDS })))
            .concat([...pending.matchAll(AND_START)].map((match) => ({ at: match.index, pause: true, words: AND_WORDS })))
            .concat([...pending.matchAll(NUMBER_START)].map((match) => ({ at: match.index, pause: true, words: CLAUSE_WORDS, number: true }))).sort((a, b) => a.at - b.at);
          for (const cut of breaks) {
            if (boundary >= 0 && cut.at >= boundary) break;
            const before = pending.slice(0, cut.at);
            const bare = before.replace(CUE_PATTERN, ' ');
            if (inCue(pending, cut.at) || wordCount(before) < cut.words || (cut.pause && (cut.number ? ARTICLE : BINDS).test(bare))) continue;
            boundary = cut.at; pause = cut.pause; break;
          }
        }
        if (boundary < 0 && pending.length >= 145) {
          boundary = pending.lastIndexOf(' ', 125);
          if (boundary >= 0 && inCue(pending, boundary)) boundary = pending.lastIndexOf('[[', boundary);
          if (boundary <= 0) boundary = -1;
        }
        if (boundary < 0) break;
        const sentence = pending.slice(0, boundary).trim(); pending = pending.slice(boundary).trimStart();
        if (sentence) deliver(pause ? `${sentence},` : sentence);
      }
    },
    finish() { if (pending.trim()) deliver(pending.trim()); pending = ''; },
  };
}
