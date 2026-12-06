import { resample16to24 } from './media.mjs';
import { animationPrompt, hesitationPrompt, lengthPrompt, searchPrompt, spokenTime, timePrompt } from './tools.mjs';
import { googleTools, parseArguments, realtimeTools } from './providers.mjs';

export async function openRealtime(config, tools, execute, emit, handsFree = false) {
  const provider = config.provider;
  if (!['gemini', 'openai'].includes(provider)) throw new Error('Realtime voice uses Gemini or OpenAI.');
  const settings = config.providers[provider];
  if (!settings.key || !settings.realtimeModel) throw new Error('Save an API key and a realtime model in Connections.');
  const google = provider === 'gemini';
  const address = google
    ? 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
    : 'wss://api.openai.com/v1/realtime';
  const url = new URL(address);
  if (google) url.searchParams.set('key', settings.key); else url.searchParams.set('model', settings.realtimeModel);
  const ws = google ? new WebSocket(url) : new WebSocket(url, { headers: { Authorization: `Bearer ${settings.key}` } });
  const send = (data) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
  let receivedBytes = 0, ready = false, closed = false, active = false, currentItem = '', serial = 0;
  let suppressOutput = false, toolRun = new AbortController();
  const cancelTools = () => { toolRun.abort(); toolRun = new AbortController(); };
  const instructions = `${config.personality}\n${hesitationPrompt} Use tools for real actions. ${animationPrompt(config)} ${searchPrompt} ${timePrompt} ${lengthPrompt} Local date and time when this session began: ${spokenTime()}. Do not assume a tool has succeeded before receiving its result.`;

  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => failed(new Error('Realtime handshake timed out. Check the key and model.')), 14000);
    const failed = (error) => {
      clearTimeout(deadline);
      if (closed) return;
      closed = true; cancelTools();
      ws.close();
      if (!ready) reject(error); else emit('error', { message: error.message });
    };
    const adapter = {
      push(data) {
        if (closed || data.length % 2) return;
        receivedBytes += data.length;
        if (google) send({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: data.toString('base64') } } });
        else send({ type: 'input_audio_buffer.append', audio: resample16to24(data).toString('base64') });
      },
      commit() {
        if (google && receivedBytes) send({ realtimeInput: { audioStreamEnd: true } });
        if (!google && !handsFree && receivedBytes >= 3200) {
          send({ type: 'input_audio_buffer.commit' });
          send({ type: 'response.create' });
        } else if (!google && !handsFree) send({ type: 'input_audio_buffer.clear' });
        receivedBytes = 0;
      },
      interrupt(playedMs = 0) {
        serial++; cancelTools();
        if (active) suppressOutput = true;
        if (!google && active) send({ type: 'response.cancel' });
        if (!google && currentItem) {
          send({ type: 'conversation.item.truncate', item_id: currentItem, content_index: 0, audio_end_ms: Math.max(0, Math.floor(playedMs)) });
          currentItem = '';
        }
      },
      close() { closed = true; serial++; cancelTools(); clearTimeout(deadline); ws.close(); },
      get closed() { return closed; },
    };
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (google) send({ setup: {
        model: `models/${settings.realtimeModel.replace(/^models\//, '')}`,
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.voice || 'Kore' } } } },
        systemInstruction: { parts: [{ text: instructions }] }, tools: googleTools(tools), inputAudioTranscription: {}, outputAudioTranscription: {},
      } });
      else send({ type: 'session.update', session: {
        type: 'realtime', instructions, output_modalities: ['audio'], tools: realtimeTools(tools),
        audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, turn_detection: handsFree ? { type: 'server_vad', create_response: true, interrupt_response: true } : null },
          output: { format: { type: 'audio/pcm', rate: 24000 }, voice: settings.voice || 'marin' } },
      } });
    };
    ws.onerror = () => failed(new Error(`${provider} realtime connection failed. Check the model, key, and network.`));
    ws.onclose = (event) => { if (!closed) failed(new Error(`${provider} realtime closed (${event.code})${event.reason ? ` · ${event.reason.slice(0, 160)}` : ''}.`)); };
    ws.onmessage = async ({ data }) => {
      try {
        const msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString());
        if (msg.setupComplete || msg.type === 'session.updated') {
          if (!ready) { ready = true; clearTimeout(deadline); resolve(adapter); }
          return;
        }
        if (msg.error) {
          const message = msg.error.message || 'Realtime error.';
          const benign = /cancel_not_active|already.*response|truncate/i.test(`${msg.error.code} ${message}`);
          if (!ready) failed(new Error(message)); else if (!benign) emit('error', { message });
        }
        if (google) {
          const content = msg.serverContent;
          if (content?.interrupted) { serial++; cancelTools(); suppressOutput = false; active = false; emit('interrupt', {}); }
          if (content?.inputTranscription?.text) emit('transcript', { text: content.inputTranscription.text, side: 'user', partial: true });
          if (!active && !suppressOutput && (content?.modelTurn || content?.outputTranscription || msg.toolCall?.functionCalls)) {
            active = true; emit('state', { state: 'thinking' });
          }
          if (!suppressOutput && content?.outputTranscription?.text) emit('delta', { text: content.outputTranscription.text });
          for (const part of content?.modelTurn?.parts || []) if (part.inlineData?.data) {
            active = true;
            const rate = Number(part.inlineData.mimeType?.match(/rate=(\d+)/)?.[1]) || 24000;
            if (!suppressOutput) emit('pcm', { data: part.inlineData.data, rate });
          }
          if (content?.turnComplete) { active = false; suppressOutput = false; emit('done', { realtime: true }); }
          if (msg.goAway) emit('log', { text: 'Gemini requested a new session soon.' });
          if (msg.toolCall?.functionCalls) {
            const turn = serial;
            const functionResponses = await Promise.all(msg.toolCall.functionCalls.map(async (call) => ({ id: call.id,
              name: call.name, response: await execute(call.name, parseArguments(call.args), toolRun.signal) })));
            if (turn === serial) send({ toolResponse: { functionResponses } });
          }
          return;
        }
        if (msg.type === 'input_audio_buffer.speech_started') emit('interrupt', { requestTruncate: true });
        if (msg.type === 'response.created') { active = true; suppressOutput = false; emit('state', { state: 'thinking' }); }
        if (msg.type === 'response.output_audio.delta') { currentItem = msg.item_id; if (!suppressOutput) emit('pcm', { data: msg.delta, rate: 24000 }); }
        if (!suppressOutput && ['response.output_audio_transcript.delta', 'response.output_text.delta'].includes(msg.type)) emit('delta', { text: msg.delta });
        if (msg.type === 'response.done') {
          active = false;
          const calls = (msg.response?.output || []).filter((item) => item.type === 'function_call');
          if (calls.length && msg.response?.status === 'completed') {
            const turn = serial;
            const results = await Promise.all(calls.map(async (call) => ({ type: 'function_call_output', call_id: call.call_id,
              output: JSON.stringify(await execute(call.name, parseArguments(call.arguments), toolRun.signal)) })));
            if (turn !== serial) return;
            for (const item of results) send({ type: 'conversation.item.create', item });
            send({ type: 'response.create' });
          } else emit('done', { realtime: true });
        }
      } catch (error) { emit('error', { message: String(error.message).slice(0, 260) }); }
    };
  });
}
