// Spot mode: the Echo Spot launcher shows this page fullscreen on the round 480 × 480 display.
// The launcher exposes `window.JaxelsSpot` (hardware, voice, power) and sends events back as `jaxels-spot` DOM events.
// `?spot` turns on the same layout in a desktop browser for testing, without the hardware.
const bridge = window.JaxelsSpot;
export const spot = Boolean(bridge) || new URLSearchParams(location.search).has('spot');
if (spot) document.documentElement.classList.add('spot');
// Remote: a phone or PC browser on the Wi-Fi that opened the Spot's settings page. It configures jaxels but is not the
// device: it never speaks, rings or listens. The Spot itself (and the PC simulator) open jaxels on this machine.
export const remote = !spot && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if (remote) document.documentElement.classList.add('remote');
/** crypto.randomUUID exists only on secure (local or https) pages; a phone on http://<spot-ip> needs this fallback. */
export function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const handlers = new Map();
/** Registers the page's handler for one kind of launcher event: key, volume, power-menu, tts, resume. */
export function onSpot(type, handler) { handlers.set(type, handler); }
window.addEventListener('jaxels-spot', (event) => {
  const { type, ...data } = event.detail || {};
  try { handlers.get(type)?.(data); } catch (error) { console.error(error); }
});

/** Calls a launcher method when it exists. Returns undefined off the Spot. */
export function native(name, ...args) {
  try { return typeof bridge?.[name] === 'function' ? bridge[name](...args) : undefined; } catch (error) { console.error(error); return undefined; }
}

// Android WebView has no speechSynthesis. On the Spot, the page's "System voice" is the Android text-to-speech engine,
// reached through the launcher. It reports each word as it starts (onRangeStart), so word reactions stay on the voice.
if (bridge && typeof bridge.speak === 'function') {
  const live = new Map();
  let next = 0, spokenLang = '';
  const voice = { name: 'Android voice', lang: navigator.language, localService: true, default: true, voiceURI: 'android-tts' };
  class SpotUtterance {
    constructor(text = '') { this.text = String(text); this.volume = 1; this.rate = 1; this.pitch = 1; this.voice = null; this.lang = ''; }
  }
  const synthesis = {
    get speaking() { return live.size > 0; }, pending: false, paused: false, onvoiceschanged: null,
    getVoices: () => (native('ttsReady') ? [voice] : []),
    speak(utterance) {
      const id = `u${++next}`; live.set(id, utterance);
      // The Android voice speaks the reply language (SpotBridge.voiceLanguage), told only when it changes.
      if (utterance.lang && utterance.lang !== spokenLang) { spokenLang = utterance.lang; native('voiceLanguage', utterance.lang); }
      native('speak', id, utterance.text, Number(utterance.rate) || 1, Number(utterance.pitch) || 1, Number(utterance.volume ?? 1));
    },
    cancel() {
      const stopped = [...live.values()]; live.clear(); native('stopSpeaking');
      for (const utterance of stopped) utterance.onerror?.({ error: 'canceled', utterance });
    },
    pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
  };
  onSpot('tts', ({ id, event, charIndex, error }) => {
    const utterance = live.get(id);
    if (!utterance) return;
    if (event === 'start') utterance.onstart?.({ utterance });
    else if (event === 'boundary') utterance.onboundary?.({ utterance, name: 'word', charIndex: Number(charIndex) || 0 });
    else if (event === 'end') { live.delete(id); utterance.onend?.({ utterance }); }
    else if (event === 'error') { live.delete(id); utterance.onerror?.({ utterance, error: error || 'synthesis-failed' }); }
  });
  Object.defineProperty(window, 'speechSynthesis', { value: synthesis, configurable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: SpotUtterance, configurable: true });
}
