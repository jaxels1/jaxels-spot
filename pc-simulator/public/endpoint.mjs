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
