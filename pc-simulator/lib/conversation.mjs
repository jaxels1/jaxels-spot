// What a model remembers of the conversation, kept so the home model stays fast.
// A home model on a CPU (Ollama) keeps what it last read and reads only what comes after it; anything changed near the
// start means reading it all again. Measured on the Spot, Dec 6 2026, in one long conversation with granite4:tiny-h:
// first words in 1.9–2.2 s when only the new question was read, 20.7–24.5 s on the turns where the oldest entry had
// been cut off (the old rule cut one entry on every turn past 35). So entries are only ever added at the end, and the
// conversation is cut rarely and by a lot: past HISTORY_CHARS, only the newest KEEP_CHARS stay, without the notes that
// only said how to answer a question already answered (hint: true), which would be read again for nothing. Reading the
// rest again took 19.4 s for 2,908 tokens (Dec 10 2026), and the home model is let go first (server.mjs letGoHome,
// about 55 s more), so a home conversation is cut later (HOME_CHARS: about 5,800 tokens with the instructions, of the
// 8,192 it holds), and also while nobody talks to it once past QUIET_CHARS (server.mjs keepNotesRead): a question
// rarely waits for that.
export const HISTORY_CHARS = 12000, HOME_CHARS = 22000, QUIET_CHARS = 8000, KEEP_CHARS = 4000;

const size = (item) => JSON.stringify(item).length;

/** history, or its newest part when it has grown past limit, at least the last thing asked and its answer; the part
 * starts at something you said. */
export function trimmed(history, limit = HISTORY_CHARS, keep = KEEP_CHARS) {
  let total = 0;
  for (const item of history) total += size(item);
  if (total <= limit) return history;
  const said = history.filter((item) => !item.hint);
  let start = said.length, kept = 0;
  while (start > 0 && kept + size(said[start - 1]) <= keep) kept += size(said[--start]);
  start = Math.min(start, Math.max(0, said.findLastIndex((item) => item.role === 'user' && !item.note)));
  while (start < said.length && (said[start].role !== 'user' || said[start].note)) start++;
  return said.slice(start);
}

/** The conversation without tool calls and results, for a model other than the one it was held with (their tool call
 * formats differ): what was said stays. */
export function textOnly(history) {
  return history.flatMap((item) => {
    if (item.role === 'tool' || item.hint) return [];
    if (item.role === 'assistant') return item.text ? [{ role: 'assistant', text: item.text, calls: [] }] : [];
    return item.audio ? [] : [{ role: 'user', text: item.text, ...(item.note ? { note: true } : {}) }];
  });
}

const DONE = { play: 'the music started', pause: 'the music was paused', stop: 'the music was stopped', next: 'it skipped to the next song',
  previous: 'it went back a song', resume: 'the music went on playing', lyrics: 'the lyrics were shown', cover: 'the cover was shown',
  repeat: 'the song was put on repeat', 'repeat-off': 'repeating was turned off' };

/** A quick request jaxels handled without the model (lib/quick.mjs), as a note the model reads with the conversation,
 * so "what did I just ask" and "and another one" still make sense. A note, not a reply of its own: a "Timer set"
 * reply with no tool call taught the home model to say "Alarm set" without setting one. Null when nothing happened. */
export function quickNote(said, quick, reply) {
  const answer = String(reply || '').replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();
  const done = [];
  if (quick.music && DONE[quick.music]) done.push(DONE[quick.music]);
  if (quick.tool) done.push(quick.tool === 'set_alarm' ? 'the alarm was set' : 'the timer was set');
  if (quick.snooze) done.push('the alarm was snoozed');
  if (quick.cancel) done.push('the cancelling was done');
  if (!answer && !done.length) return null;
  const what = [done.length ? done.join(' and ') : '', answer ? `the answer "${answer}" was said for you` : ''].filter(Boolean).join(', and ');
  return { role: 'user', note: true, text: `(Done for you, without a reply from you: I said "${said}" and ${what}. Not a question: no reply needed.)` };
}
