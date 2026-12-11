// When a spoken request is over. Each 80 ms of microphone sound (its loudness, RMS) goes through heard(); it says when
// to stop recording.
//  - Speech starts with a sound at or above the gate (settings, vad).
//  - Once someone is talking, quieter sound counts as speech too, down to half the gate: the soft middle of a phrase
//    ("of my" in "best day of my life") and the ends of words. In a noisy room that lower level stays above twice
//    the quietest sound heard so far, so the room alone never keeps it going.
//  - It ends after `pause` ms with nothing that counts as speech, or `pause` + 1500 ms after the last loud sound,
//    so steady noise between the two levels (music playing, a fan) cannot hold it open.
//  - With no speech at all it gives up after 6.1 s (or the follow-up window, `noSpeech` ms), and nothing records longer
//    than 30 s.
export const NO_SPEECH_MS = 6100, LONGEST_MS = 30000, SOFT_EXTRA_MS = 1500;

// The follow-up window listens without the wake word, so talk in the room must not start a turn. Someone speaking to
// the Spot is close: about as loud as the voice that just asked it something. Talk from across the room or a TV is
// quieter (each doubling of distance halves it). In the window, sound counts as speech only from NEAR of that voice's
// level up. NEAR is a starting point, not yet measured on the Spot.
export const NEAR = 0.4;

/** The speech level for the follow-up window: the gate, or NEAR of the voice last heard asking (its average loudness
 * while speaking), whichever is higher. */
export function nearGate(gate, voice) {
  return voice > 0 ? Math.max(gate, voice * NEAR) : gate;
}

/** The average loudness of speech in a recording, for nearGate: kept from sound at or above the gate. */
export function voiceLevel(capture, power, gate) {
  if (power < gate) return;
  capture.voiceSum = (capture.voiceSum || 0) + power;
  capture.voiceCount = (capture.voiceCount || 0) + 1;
}

/** Takes one piece of sound into the recording `capture` ({ at, pause, auto, spoke, lastSpeech }); true when done.
 * `counts` is false for sound that must not count as speech (the wake chime). */
export function heard(capture, power, now, gate, counts = true) {
  if (counts) {
    capture.floor = Math.min(capture.floor ?? Infinity, power);
    const soft = Math.min(gate, Math.max(gate * .5, capture.floor * 2));
    if (power >= gate) { capture.spoke = true; capture.lastSpeech = capture.lastLoud = now; }
    else if (capture.spoke && power >= soft) capture.lastSpeech = now;
  }
  if (now - capture.at > LONGEST_MS) return true;
  if (!capture.auto) return false;
  if (!capture.spoke) return now - capture.at > (capture.noSpeech || NO_SPEECH_MS);
  const pause = capture.pause || 720;
  return now - capture.lastSpeech > pause || now - capture.lastLoud > pause + SOFT_EXTRA_MS;
}

// After this much quiet, what was said so far goes to be written down already (POST /api/hear, server.mjs hearEarly):
// the home server's Whisper takes about 0.7 s, so its answer is back at about 1 s of quiet, before the 1.3 s wait ends.
export const EARLY_MS = 300;

// Words a request does not end on: it is still going ("play…", "set a timer for…", "what's the weather in…").
const GOES_ON = /(?:^|\s)(?:a|an|the|my|your|our|their|his|her|its|this|that|some|to|for|of|in|on|at|by|from|with|about|into|onto|and|or|but|so|because|if|than|then|play|put|set|turn|switch|call|text|show|tell|add|remind|called|named|um+|uh+|er+|erm|hmm+|like,)$/i;
// What Whisper writes for a moment with nothing said (as NOTHING_SAID in server.mjs).
const NOTHING = /^\W*(?:you|thank you|thanks|thanks for watching|bye|okay|ok|um+|uh+|hmm+|mm+)\W*$/i;

/** Whether words written down after a short quiet sound like a whole request, so listening can end there instead of
 * after the full wait. Whisper puts a full stop or question mark at the end of a finished sentence and three dots on
 * one that trails off; a request that ends on "to", "the" or "play" is still going. */
export function soundsFinished(text) {
  const words = String(text || '').trim();
  if (!words || NOTHING.test(words) || /(?:\.\.\.|…|[,;:\-–—])$/.test(words)) return false;
  const bare = words.replace(/[.?!"'”’)\]]+$/, '').trim();
  return Boolean(bare) && !GOES_ON.test(bare);
}
