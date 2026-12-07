import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { bearer, endpoint, http } from './providers.mjs';

export function wav(pcm, rate = 16000) {
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// Gemini's voice used to arrive as bare 16-bit PCM. It now (December 2026) comes as a whole WAV file, with a signed C2PA
// "content credentials" chunk after the sound. Wrapped again as if it were PCM, the inner header played as a click and
// the credentials as two loud bursts of static after every sentence. This keeps only the sound: the PCM of the "data"
// chunk and the rate from "fmt ". Bare PCM passes through unchanged. Null if it is a WAV of some other kind (the caller
// then plays the file as it is).
export function geminiPcm(bytes, rate) {
  if (bytes.length < 12 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return { pcm: bytes, rate };
  let at = 12, data = null, plain = false;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.length) {
      // 1 = PCM, one channel, 16 bits
      plain = bytes.readUInt16LE(body) === 1 && bytes.readUInt16LE(body + 2) === 1 && bytes.readUInt16LE(body + 14) === 16;
      rate = bytes.readUInt32LE(body + 4);
    } else if (id === 'data') data = bytes.subarray(body, Math.min(bytes.length, body + size));
    at = body + size + (size & 1);
  }
  if (!data) throw new Error('Gemini returned a voice file with no sound in it.');
  return plain ? { pcm: data.subarray(0, data.length & ~1), rate } : null;
}

export function resample16to24(data) {
  const frames = data.length >> 1, target = Buffer.alloc(Math.floor(frames * 1.5) * 2);
  for (let i = 0; i < target.length / 2; i++) {
    const x = i * 2 / 3, a = Math.floor(x), b = Math.min(frames - 1, a + 1);
    target.writeInt16LE(Math.round(data.readInt16LE(a*2) * (1 - (x-a)) + data.readInt16LE(b*2) * (x-a)), i*2);
  }
  return target;
}

const worker = fileURLToPath(new URL('./vosk_worker.py', import.meta.url));
const bounded = (value, max) => Buffer.from(String(value || '').slice(0, max * 2), 'base64');
// A page's recording (base64 PCM16, 16 kHz) as a base64 WAV, the same bytes transcribe() hears.
export const recordingWav = (data) => wav(bounded(data, 1_500_000)).toString('base64');
const requireKey = (key) => { if (!key) throw new Error('Save an API key for this speech service.'); return key; };

export function openVosk(config, callbacks, wake = false) {
  const { python, model } = config.offline;
  if (!model) throw new Error('Enter the extracted Vosk model folder in Voice first.');
  const child = spawn(python || 'python', [worker, model, wake ? config.wakePhrase : ''], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '', stopped = false;
  const fail = (error) => { if (!stopped) { stopped = true; callbacks.error(error); child.kill(); } };
  child.on('error', (error) => fail(new Error(`Cannot start Vosk Python · ${error.message}`)));
  child.stdin.on('error', (error) => fail(error));
  child.stderr.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-500); });
  child.on('close', (code) => { if (code && !stopped) fail(new Error(`Vosk could not start or stopped · ${stderr.trim() || code}`)); });
  createInterface({ input: child.stdout }).on('line', (line) => {
    try { callbacks.message(JSON.parse(line)); } catch (error) { fail(error); }
  });
  return {
    send(data) { if (!stopped && child.stdin.writable && child.stdin.writableLength < 128_000) child.stdin.write(data); },
    end(data) { if (!stopped && child.stdin.writable) child.stdin.end(data); },
    close() { stopped = true; child.kill(); },
  };
}

export async function transcribe(config, data, signal) {
  const pcm = bounded(data, 1_500_000);
  if (pcm.length < 1200 || pcm.length % 2) throw new Error('Record a little more speech.');
  const { service, model, url, key } = config.stt;
  if (service === 'vosk') return new Promise((resolve, reject) => {
    let text = '', process;
    const dispose = () => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); process?.close(); };
    const abort = () => { dispose(); reject(new Error('Transcription cancelled.')); };
    const timeout = setTimeout(() => { dispose(); reject(new Error('Offline transcription timed out.')); }, 30_000);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      process = openVosk(config, { message(event) {
        if (event.ready) process.end(pcm);
        if (event.text) text += `${event.text} `;
        if (event.done) { dispose(); resolve(text.trim()); }
      }, error(error) { dispose(); reject(error); } });
    } catch (error) { dispose(); reject(error); }
  });
  const recording = wav(pcm);
  // Gemini hears the recording and writes down what was said. "Browser speech" lands here too when a page records
  // audio because its browser has no recognizer of its own (the Spot's WebView), as long as a Gemini key is saved.
  if (service === 'gemini' || service === 'browser') {
    const gemini = config.providers.gemini;
    const auth = key || gemini.key;
    if (!auth) throw new Error(service === 'browser'
      ? 'This browser cannot recognize speech. Save a Gemini key in Connections, or choose a speech service in Voice.'
      : 'Save a Gemini API key in Connections to use Gemini speech recognition.');
    const textModel = !/tts/i.test(gemini.model || '') && gemini.model;
    const name = (model || textModel || 'gemini-2.5-flash').replace(/^models\//, '');
    const ask = `Transcribe the speech in this recording${config.language ? ` (language: ${config.language})` : ''}. `
      + 'Reply with only the exact words spoken, without notes or quotes. If nobody speaks, reply with nothing.';
    const response = await http(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': auth }, signal,
      body: JSON.stringify({ contents: [{ parts: [{ text: ask }, { inlineData: { mimeType: 'audio/wav', data: recording.toString('base64') } }] }],
        generationConfig: { temperature: 0 } }),
    });
    const parts = (await response.json()).candidates?.[0]?.content?.parts || [];
    return parts.filter((part) => !part.thought).map((part) => part.text || '').join('').trim();
  }
  if (service === 'deepgram') {
    const query = new URLSearchParams({ model: model || 'nova-3', smart_format: 'true' });
    if (config.language) query.set('language', config.language);
    const response = await http(`https://api.deepgram.com/v1/listen?${query}`, { method: 'POST', signal,
      headers: { authorization: `Token ${requireKey(key)}`, 'content-type': 'audio/wav' }, body: recording });
    return (await response.json()).results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
  }
  const base = { openai: 'https://api.openai.com/v1', groq: 'https://api.groq.com/openai/v1', whisper_lan: url }[service];
  if (!base) throw new Error('Choose a server speech recognition service.');
  const form = new FormData();
  form.append('file', new Blob([recording], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', model || (service === 'groq' ? 'whisper-large-v3' : 'whisper-1'));
  if (config.language) form.append('language', config.language);
  // A hint of what people say to jaxels, for the home server's Whisper in English. Measured Dec 6 2026 on 15 recordings
  // (5 requests, clean and noisy): one noisy "Play Riptide" came out "Play Red Tide" instead of "Flip it tight", none
  // came out worse, and silence and noise still came out empty (10 of 10).
  if (service === 'whisper_lan' && /^en\b|^$/i.test(config.language || '')) form.append('prompt', WHISPER_HINT);
  const auth =service === 'whisper_lan' ? key : requireKey(key || (service === 'openai' ? config.providers.openai.key : ''));
  if (service !== 'whisper_lan') return (await (await http(endpoint(base, 'audio/transcriptions'), { method: 'POST', headers: bearer(auth), body: form, signal })).json()).text || '';
  // On this network a short recording is written down in about a second: one that takes LAN_STT_MS means the server or
  // the Wi-Fi is gone, and jaxels says so instead of looking like it is still listening.
  const limit = AbortSignal.timeout(LAN_STT_MS);
  try {
    return (await (await http(endpoint(base, 'audio/transcriptions'), { method: 'POST', headers: bearer(auth), body: form,
      signal: signal ? AbortSignal.any([signal, limit]) : limit })).json()).text || '';
  } catch (error) {
    if (signal?.aborted) throw error;
    // Said on the Spot's screen too (a notice), not only in Activity: otherwise it just stops listening.
    const notice = (problem) => Object.assign(problem, { notice: { title: 'Cannot hear right now', hint: 'Whisper is not answering' } });
    if (limit.aborted) throw notice(new Error(`The speech server on your network did not answer in ${LAN_STT_MS / 1000} s. Is the Spot on Wi-Fi, and is the server on?`));
    if (/fetch failed|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/i.test(`${error.message} ${error.cause?.code}`)) throw notice(error);
    throw error;
  }
}
const LAN_STT_MS = Number(process.env.JAXELS_LAN_STT_MS) || 20_000;
const WHISPER_HINT = 'Play the song Bohemian Rhapsody by Queen. Play some jazz. Skip. What time is it?';

// With no Gemini TTS model entered, jaxels asks Gemini which speech models this key can use and picks one
// (a Flash model first, then the newest name), once per key.
const ttsModels = new Map();
async function geminiTtsModel(key, signal) {
  if (ttsModels.has(key)) return ttsModels.get(key);
  const response = await http('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal });
  const names = ((await response.json()).models || [])
    .filter((m) => /tts/i.test(m.name || '') && (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .sort((a, b) => (Number(/flash/.test(b)) - Number(/flash/.test(a))) || b.localeCompare(a, 'en', { numeric: true }));
  if (!names.length) throw new Error('This Gemini key has no text-to-speech model. Choose another speech output in Voice.');
  ttsModels.set(key, names[0]);
  return names[0];
}

export async function speech(config, text, signal) {
  const { service, model, voice, url, key } = config.tts;
  if (service === 'browser' || service === 'off') return null;
  let response;
  if (service === 'elevenlabs') {
    if (!voice) throw new Error('Enter your ElevenLabs voice ID in Voice.');
    response = await http(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'xi-api-key': requireKey(key) }, signal,
      body: JSON.stringify({ text, model_id: model || 'eleven_flash_v2_5' }),
    });
  } else if (service === 'gemini') {
    const auth = requireKey(key || config.providers.gemini.key);
    const name = model ? model.replace(/^models\//, '') : await geminiTtsModel(auth, signal);
    response = await http(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': auth }, signal,
      // Only the words: some TTS models read an instruction such as "Read this aloud" out loud too.
      body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: {
        responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || 'Kore' } } },
      } }),
    });
    const part = (await response.json()).candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
    if (!part) throw new Error('Gemini returned no synthesized audio.');
    const bytes = Buffer.from(part.data, 'base64'), sound = geminiPcm(bytes, Number(part.mimeType?.match(/rate=(\d+)/)?.[1]) || 24000);
    return { mime: 'audio/wav', data: (sound ? wav(sound.pcm, sound.rate) : bytes).toString('base64') };
  } else if (service === 'piper') {
    response = await http(endpoint(url, ''), { method: 'POST', signal, headers: { 'content-type': 'application/json', ...bearer(key) }, body: JSON.stringify({ text }) });
  } else {
    const local = service === 'kokoro';
    const base = local ? url : 'https://api.openai.com/v1';
    response = await http(endpoint(base, 'audio/speech'), { method: 'POST', signal,
      headers: { 'content-type': 'application/json', ...bearer(local ? key : requireKey(key || config.providers.openai.key)) },
      body: JSON.stringify({ input: text, model: model || (local ? 'kokoro' : 'gpt-4o-mini-tts'), voice: voice || (local ? 'af_heart' : 'marin'), response_format: 'mp3' }),
    });
  }
  return { mime: response.headers.get('content-type') || 'audio/mpeg', data: Buffer.from(await response.arrayBuffer()).toString('base64') };
}
