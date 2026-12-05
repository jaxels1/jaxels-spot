// The home server: an always-on machine on the same network that runs Ollama (thinking), Speaches (hearing with
// Whisper, speaking with Piper) and Kokoro (another voice), all on their standard ports. jaxels uses the cloud services
// you chose to think and hear while they work, and switches to the home server on its own when the internet is down,
// or when a cloud service fails or runs out of quota. It tries the cloud again a minute later (15 minutes after a quota
// error). The home server always speaks: its Piper voice answers in about half a second, a cloud voice takes seconds
// and is metered. The switch (settings, home server; on the Spot also the quick menu) can also say Local: always the
// home server; or Cloud: never.
import { lookup } from 'node:dns/promises';

export const HOME_PORTS = { chat: 11434, stt: 8000, tts: 8880 };
// A home voice is either a Piper voice served by Speaches (its model id, such as speaches-ai/piper-en_US-ryan-medium)
// or a Kokoro voice name (such as am_michael).
const PIPER = /^(?:[\w.-]+\/)?piper-[a-z]{2}_[A-Z]{2}-([\w]+)-(?:x_low|low|medium|high)$/;

/** How the home server speaks with this voice: the service URL, model and speaker to ask for. */
export function homeVoice(base, voice) {
  const piper = PIPER.exec(voice || '');
  if (piper) return { service: 'kokoro', model: voice.includes('/') ? voice : `speaches-ai/${voice}`, voice: piper[1], url: `${base}:${HOME_PORTS.stt}/v1`, key: '' };
  return { service: 'kokoro', model: 'kokoro', voice, url: `${base}:${HOME_PORTS.tts}/v1`, key: '' };
}
const CLOUD_HOST = 'generativelanguage.googleapis.com';
const CLOUD_CHAT = new Set(['gemini', 'openai', 'anthropic']);
const CLOUD_STT = new Set(['gemini', 'browser', 'openai', 'deepgram', 'groq']);
const CLOUD_TTS = new Set(['gemini', 'openai', 'elevenlabs']);

const resting = { chat: 0, stt: 0, tts: 0 };
let reach = { at: 0, ok: true };

/** The home server's address as http://host, or '' when none is set. */
export function homeBase(config) {
  const raw = String(config.homeServer?.url || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    return `${url.protocol}//${url.hostname}`;
  } catch { return ''; }
}

/** The home server's address when jaxels may use it: '' when none is set or the switch says Cloud. */
export function homeOn(config) {
  return config.homeServer?.use === 'cloud' ? '' : homeBase(config);
}

/** config with the chosen parts (chat, stt, tts) served by the home server instead. */
export function withHome(config, parts) {
  const base = homeBase(config), home = config.homeServer;
  if (!base) return config;
  const next = { ...config, providers: { ...config.providers } };
  if (parts.chat) {
    next.provider = 'ollama';
    next.providers.ollama = { ...config.providers.ollama, url: `${base}:${HOME_PORTS.chat}`, key: '', model: home.chatModel };
    if (next.mode === 'realtime') next.mode = 'modular';
  }
  if (parts.stt) next.stt = { service: 'whisper_lan', model: home.speechModel, url: `${base}:${HOME_PORTS.stt}/v1`, key: '' };
  if (parts.tts) next.tts = homeVoice(base, home.voice);
  next.atHome = { chat: Boolean(parts.chat || config.atHome?.chat), stt: Boolean(parts.stt || config.atHome?.stt), tts: Boolean(parts.tts || config.atHome?.tts) };
  return next;
}

/** True when an error means the cloud is unreachable, overloaded or out of quota (not a mistake in the request). */
export function cloudTrouble(error) {
  const text = `${error?.message || ''} ${error?.cause?.code || ''} ${error?.cause?.message || ''}`;
  return /Provider HTTP (408|429|5\d\d)\b|quota|rate.?limit|fetch failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|timed? ?out|TimeoutError|network/i.test(text);
}

/** Rest a cloud part after it failed: 15 minutes after a quota error, otherwise one minute. */
export function rest(part, error) {
  const quota = /\b429\b|quota|rate.?limit/i.test(error?.message || '');
  resting[part] = Date.now() + (quota ? 15 : 1) * 60_000;
  if (!quota && /fetch failed|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|timed? ?out|TimeoutError/i.test(`${error?.message} ${error?.cause?.code}`)) reach = { at: Date.now(), ok: false };
}

/** Whether the internet looks reachable: a name lookup for Google's API host, answered within 2.5 s, cached for 30 s. */
export async function cloudReachable(resolve = lookup) {
  if (Date.now() - reach.at < 30_000) return reach.ok;
  let ok;
  try {
    await Promise.race([resolve(CLOUD_HOST), new Promise((_, reject) => setTimeout(() => reject(new Error('lookup timed out')), 2500))]);
    ok = true;
  } catch { ok = false; }
  reach = { at: Date.now(), ok };
  return ok;
}

/** Which cloud parts of this config go to the home server for this turn (null when there is no home server). */
export async function homeParts(config, voiceService = config.tts.service) {
  if (!homeOn(config)) return null;
  const cloud = { chat: CLOUD_CHAT.has(config.provider), stt: CLOUD_STT.has(config.stt.service), tts: CLOUD_TTS.has(voiceService) };
  if (!cloud.chat && !cloud.stt && !cloud.tts) return null;
  // Local: every cloud part goes home, whether or not the cloud works.
  if (config.homeServer.use === 'local') return cloud;
  // Auto: the voice is the home server's anyway (much quicker than a cloud voice, and not metered).
  const online = await cloudReachable();
  const now = Date.now(), parts = {};
  for (const part of ['chat', 'stt']) parts[part] = cloud[part] && (!online || now < resting[part]);
  parts.tts = cloud.tts;
  return parts;
}

/** Asks each home service whether it is up and has its model; a short plain answer per part for the settings page. */
export async function checkHome(config) {
  const base = homeBase(config), home = config.homeServer;
  if (!base) throw new Error('Enter the home server address first.');
  const ask = async (path, port) => {
    const response = await fetch(`${base}:${port}${path}`, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    if (!response.ok) throw new Error(`answered HTTP ${response.status}`);
    return response.json().catch(() => ({}));
  };
  const why = (error) => /timed? ?out|TimeoutError/i.test(`${error.name} ${error.message}`) ? 'no answer (is it running, and is the port open?)'
    : /ECONNREFUSED/.test(`${error.cause?.code} ${error.message}`) ? 'not running on this port' : error.message;
  const check = async (part, run) => { try { return [part, await run()]; } catch (error) { return [part, { ok: false, problem: why(error) }]; } };
  return Object.fromEntries(await Promise.all([
    check('chat', async () => {
      const models = (await ask('/api/tags', HOME_PORTS.chat)).models?.map((model) => model.name) || [];
      const want = home.chatModel.includes(':') ? home.chatModel : `${home.chatModel}:latest`;
      return models.includes(want) ? { ok: true } : { ok: false, problem: `model ${home.chatModel} is not downloaded` };
    }),
    check('stt', async () => {
      const models = (await ask('/v1/models', HOME_PORTS.stt)).data?.map((model) => model.id) || [];
      return models.includes(home.speechModel) ? { ok: true } : { ok: false, problem: `model ${home.speechModel} is not downloaded` };
    }),
    check('tts', async () => {
      const voice = homeVoice(base, home.voice);
      if (voice.model === 'kokoro') { await ask('/health', HOME_PORTS.tts); return { ok: true }; }
      const models = (await ask('/v1/models', HOME_PORTS.stt)).data?.map((model) => model.id) || [];
      return models.includes(voice.model) ? { ok: true } : { ok: false, problem: `voice ${voice.model} is not downloaded` };
    }),
  ]));
}

/** For tests: forget what failed. */
export function resetHomeState() { resting.chat = resting.stt = resting.tts = 0; reach = { at: 0, ok: true }; }
