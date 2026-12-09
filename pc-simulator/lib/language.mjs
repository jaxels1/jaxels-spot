// The language jaxels hears and answers in (settings `language`, a code like en, de, pt-BR). Speech-to-text already
// takes it (lib/media.mjs); this tells the assistant to answer in it and gives it to Home Assistant's Assist and the
// search. The cloud voices (Gemini, OpenAI, ElevenLabs) speak what they are given; the Spot's Android voice is told
// the language (SpotBridge.voiceLanguage). Quick commands (timers, alarms, music, volume) are still matched in English.

/** The base code: 'de' for 'de-DE' or 'DE'; 'en' when unset or not a language code. */
export function languageCode(config) {
  const code = String(config?.language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : 'en';
}

/** The language's name in English (German for de), or '' for an unknown code. */
export function languageName(code) {
  try { const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code); return name && name !== code ? name : ''; } catch { return ''; }
}

/** For the assistant's instructions: '' in English, else to answer in that language. */
export function replyLanguage(config) {
  const code = languageCode(config), name = languageName(code);
  return code === 'en' || !name ? '' : ` Answer in ${name}, the language of this home, even when a question or a tool result is in English.`;
}
