const punctuation = /^[?!.,;:…—。！？、]$/;
const wordParts = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[?!.,;:…—。！？、]/gu;
const weight = (word) => Math.min(420, 105 + [...word].length * 20);

export function speechMarks(text) {
  const frames = [];
  let duration = 0;
  for (const token of String(text || '').slice(0, 1800).matchAll(wordParts)) {
    const [word] = token;
    if (punctuation.test(word)) {
      if (!frames.length) continue;
      duration += /[,;:—、]/.test(word) ? 105 : 170;
    } else {
      const length = weight(word);
      frames.push({ at: duration, length, offset: token.index });
      duration += length;
    }
  }
  return { frames, duration };
}

// The character offset of the word being spoken at elapsed ms, for syncing reactions to the voice.
export function offsetAt(marks, elapsed) {
  let offset = 0;
  for (const mark of marks.frames) { if (mark.at > elapsed) break; offset = mark.offset; }
  return offset;
}

export function motionAt(marks, elapsed) {
  const frames = marks.frames;
  const index = frames.findIndex((mark, i) => i === frames.length-1 || frames[i+1].at > elapsed);
  if (index < 0 || elapsed < 0) return { level: 0 };
  const mark = frames[index], phase = (elapsed-mark.at)/mark.length;
  // Leave a short gap between syllable peaks. Silences arrive from the clock, not a fixed idle wobble.
  const level = phase >= 0 && phase < 1 ? (.32 + .45*Math.min(1,mark.length/285))*Math.sin(Math.PI*phase)**.68 : 0;
  return { level };
}
