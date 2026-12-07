import { builtins, expressionName, shapes } from './eye-dsl.mjs';
import { creativeExample, normalizeAnimation } from './animation-dsl.mjs';
import { base64 } from './audio.mjs';

const $ = (id) => document.getElementById(id);
const value = (id) => $(id).value;
const options = (items) => items.map(([id, label]) => new Option(label, id));
const providers = { demo: 'Local demo', openai: 'OpenAI', gemini: 'Google Gemini', anthropic: 'Anthropic', ollama: 'Ollama', custom: 'Custom' };

export function installCompanion({ state, api, note, log, audio, onExpression, stopVoice, toggleWake, toggleHandsFree, onTimer }) {
  const tabs = [...document.querySelectorAll('[role=tab]')];
  let editing = null, draft = builtins.neutral, editTimer, draftChanged = false;

  function selectTab(name, focus = false) {
    for (const tab of tabs) {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
      $(tab.getAttribute('aria-controls')).hidden = !active;
      if (active && focus) tab.focus();
    }
  }

  tabs.forEach((tab, index) => {
    tab.onclick = () => selectTab(tab.dataset.tab);
    tab.onkeydown = (event) => {
      const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next !== undefined) { event.preventDefault(); selectTab(tabs[next].dataset.tab, true); }
    };
  });

  function showConnection() {
    const name = state.settings.provider;
    $('active-provider').textContent = name === 'demo' ? 'Local demo · No key needed' :
      [providers[name], state.settings.providers[name].model || 'Select a text model', state.settings.mode === 'realtime' ? 'Realtime voice' : 'Modular voice'].join(' · ');
  }

  function showProvider(name, clear = true) {
    const p = state.settings.providers[name] || {};
    $('provider-url-row').hidden = !['ollama', 'custom'].includes(name);
    $('provider-key-row').hidden = name === 'demo'; $('model-row').hidden = name === 'demo'; $('model-choice-row').hidden = name === 'demo';
    $('api-row').hidden = name !== 'openai';
    $('realtime-row').hidden = $('voice-live-row').hidden = !['openai', 'gemini'].includes(name);
    $('clear-key').hidden = !p.hasKey;
    $('key-note').textContent = p.hasKey ? 'Key stored. Enter a replacement to change it.' : ['ollama', 'custom'].includes(name) ? 'Optional for a local endpoint.' : 'Stored on this PC.';
    $('provider-url').value = p.url || ''; $('provider-key').value = ''; $('model').value = p.model || '';
    $('openai-api').value = p.api || 'responses'; $('realtime-model').value = p.realtimeModel || ''; $('realtime-voice').value = p.voice || '';
    if (clear) {
      $('model-list').replaceChildren();
      $('model-options').replaceChildren(new Option('Test and load models', ''));
      note('', false, 'connection-result');
    }
  }

  function showSpeechFields() {
    const stt = value('stt-service'), tts = value('tts-service');
    $('stt-model-row').hidden = ['browser', 'vosk'].includes(stt);
    $('stt-key-row').hidden = ['browser', 'vosk'].includes(stt);
    $('stt-url-row').hidden = stt !== 'whisper_lan';
    $('tts-model-row').hidden = ['browser', 'off', 'piper'].includes(tts);
    $('tts-key-row').hidden = ['browser', 'off'].includes(tts);
    $('tts-url-row').hidden = !['piper', 'kokoro'].includes(tts);
    $('tts-voice-row').hidden = ['browser', 'off', 'piper'].includes(tts);
  }

  async function save(input) {
    const { settings } = await api('settings', input);
    state.settings = settings;
    stopVoice(); showConnection();
  }

  async function saveConnection(clearKey = false) {
    const name = value('provider'), mode = value('mode');
    if (mode === 'realtime' && !['openai', 'gemini'].includes(name)) throw new Error('Choose OpenAI or Gemini for native realtime audio, or change the pipeline to Modular.');
    const p = { model: value('model'), url: value('provider-url'), key: value('provider-key'), api: value('openai-api'),
      realtimeModel: value('realtime-model'), voice: value('realtime-voice'), clearKey };
    await save({ provider: name, mode, ...(name === 'demo' ? {} : { providers: { [name]: p } }) });
    showProvider(name, false);
  }

  function action(button, handler, target = 'feedback') {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await handler(); } catch (error) { note(error.message, true, target); }
      finally { button.disabled = false; }
    });
  }

  function form(id, handler, target = 'feedback') {
    $(id).addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = event.submitter || $(id).querySelector('button[type=submit]');
      if (button?.disabled) return;
      if (button) button.disabled = true;
      try { await handler(); } catch (error) { note(error.message, true, target); }
      finally { if (button) button.disabled = false; }
    });
  }

  $('provider').onchange = () => showProvider(value('provider'));
  $('model-options').onchange = () => { if (value('model-options')) $('model').value = value('model-options'); };
  form('connections-form', async () => { await saveConnection(); note('Connection saved.', false, 'connection-result'); }, 'connection-result');
  action($('test-connection'), async () => {
    note('Checking connection…', false, 'connection-result');
    await saveConnection();
    const { models } = await api(`models?provider=${encodeURIComponent(value('provider'))}`);
    const sorted = [...new Set(models)].filter(Boolean).sort();
    $('model-list').replaceChildren(...sorted.map((item) => new Option(item, item)));
    $('model-options').replaceChildren(new Option('Choose a text model', ''), ...sorted.map((item) => new Option(item, item)));
    if (value('model') && sorted.includes(value('model'))) $('model-options').value = value('model');
    if (!value('model') && sorted.length) { $('model').value = sorted[0]; $('model-options').value = sorted[0]; await saveConnection(); }
    note(sorted.length ? `Connected · ${sorted.length} ${sorted.length === 1 ? 'model' : 'models'}` : 'Connected. Install or enter a model to use it.', false, 'connection-result');
  }, 'connection-result');
  action($('clear-key'), async () => { await saveConnection(true); note('Stored key removed.', false, 'connection-result'); }, 'connection-result');

  // The home server: one address; the models have defaults, so most people only enter the address.
  const saveHomeServer = () => save({ homeServer: { use: value('home-server-use'), url: value('home-server-url'), voice: value('home-server-voice'),
    chatModel: value('home-server-chat'), speechModel: value('home-server-speech') } });
  form('home-server-form', async () => { await saveHomeServer(); note('Home server saved.', false, 'home-server-result'); }, 'home-server-result');
  // The Auto / Local / Cloud switch takes effect as soon as it changes, like a switch.
  $('home-server-use').addEventListener('change', async () => {
    try {
      await save({ homeServer: { use: value('home-server-use') } });
      const said = { auto: 'Auto: the cloud thinks, the home server speaks and is the backup.', local: 'Local: every turn uses the home server.', cloud: 'Cloud: the home server is not used.' };
      note(said[value('home-server-use')], false, 'home-server-result');
    } catch (error) { note(error.message, true, 'home-server-result'); }
  });
  // Auto / Home / Relay takes effect at once; what is in use shows below it (showInternet, also on every change).
  $('internet-use').addEventListener('change', async () => {
    // 'Checking' first: what is used then arrives from the brain (showInternet), possibly before save() returns.
    try { note('Checking the internet…', false, 'internet-result'); await save({ internet: { use: value('internet-use') } }); }
    catch (error) { note(error.message, true, 'internet-result'); }
  });
  $('internet-form').addEventListener('submit', (event) => event.preventDefault());
  action($('check-home-server'), async () => {
    note('Checking the home server…', false, 'home-server-result');
    await saveHomeServer();
    const { parts } = await api('home-server/check');
    const label = { chat: 'Thinking', stt: 'Hearing', tts: 'Voice', search: 'Search', music: 'Music' };
    // Search and music are optional: without search, jaxels searches through Gemini; without music, it plays none.
    const optional = { search: 'not set up (optional; Gemini searches instead)', music: 'not set up (optional; add-music.sh adds it)' };
    const lines = Object.entries(parts).map(([part, status]) => `${label[part]}: ${status.ok ? 'ready' : optional[part] || status.problem}`);
    note(lines.join(' · '), !Object.entries(parts).every(([part, status]) => status.ok || optional[part]), 'home-server-result');
  }, 'home-server-result');

  $('stt-service').onchange = $('tts-service').onchange = showSpeechFields;
  form('voice-form', async () => {
    await save({ personality: value('personality'), wakePhrase: value('wake-phrase'), language: value('language'), vad: Number(value('vad')),
      popGate: $('pop-gate').checked, wakeNeedsHey: $('wake-needs-hey').checked, followUp: Math.min(15, Math.max(0, Math.round(Number(value('follow-up')) || 0))),
      stt: { service: value('stt-service'), model: value('stt-model'), key: value('stt-key'), url: value('stt-url') },
      tts: { service: value('tts-service'), model: value('tts-model'), key: value('tts-key'), url: value('tts-url'), voice: value('tts-voice') },
      offline: { model: value('vosk-model'), python: value('vosk-python') },
    });
    $('stt-key').value = $('tts-key').value = '';
    note('Voice settings saved.', false, 'voice-result');
  }, 'voice-result');
  action($('wake'), toggleWake, 'voice-result');
  // The music player's look is saved as soon as it is picked; the Spot's screen changes at once (app.mjs, 'settings').
  function showPlayerSetting() { $('player-reactive').disabled = value('player-style') !== 'vinyl'; }
  $('player-style').onchange = $('player-reactive').onchange = async () => {
    showPlayerSetting();
    try {
      const { settings } = await api('settings', { player: { style: value('player-style'), reactive: $('player-reactive').checked } });
      state.settings = settings;
      note(settings.player.style === 'vinyl' ? `Vinyl player${settings.player.reactive ? ', reactive' : ''}.` : 'Default player.', false, 'player-result');
    } catch (error) { note(error.message, true, 'player-result'); }
  };
  action($('handsfree'), toggleHandsFree, 'voice-result');
  action($('speaker-test'), async () => { await audio.tone('test'); note('Played a test tone.', false, 'voice-result'); }, 'voice-result');
  action($('refresh-devices'), async () => {
    if (!navigator.mediaDevices?.enumerateDevices) throw new Error('Device selection is unavailable in this browser.');
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((track) => track.stop());
    const devices = await navigator.mediaDevices.enumerateDevices();
    for (const [id, kind, fallback, selected] of [['microphone', 'audioinput', 'Microphone', audio.microphone], ['speaker', 'audiooutput', 'Speaker', audio.speaker]]) {
      const matches = devices.filter((device) => device.kind === kind && !['', 'default'].includes(device.deviceId));
      $(id).replaceChildren(new Option('System default', ''), ...options(matches.map((device, index) => [device.deviceId, device.label || `${fallback} ${index + 1}`])));
      if (matches.some((device) => device.deviceId === selected)) $(id).value = selected;
    }
    note('Device list updated.', false, 'voice-result');
  }, 'voice-result');
  $('microphone').onchange = () => { stopVoice(); audio.microphone = value('microphone'); localStorage.setItem('jaxels-mic', audio.microphone); };
  $('speaker').onchange = () => { void audio.setSpeaker(value('speaker')); localStorage.setItem('jaxels-speaker', audio.speaker); };
  $('alarm-sound').onchange = async () => {
    const file = $('alarm-sound').files[0];
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Choose an alarm sound under 2 MB.');
      const mime = file.type || ({ mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' }[file.name.split('.').at(-1)?.toLowerCase()] || '');
      const { saved } = await api('alarm-sound', { mime, data: base64(new Uint8Array(await file.arrayBuffer())) });
      state.hasAlarmSound = saved; $('alarm-sound-options').hidden = !saved;
      note('Custom alarm sound saved.', false, 'voice-result');
    } catch (error) { note(error.message, true, 'voice-result'); }
    finally { $('alarm-sound').value = ''; }
  };
  action($('remove-alarm-sound'), async () => {
    await api('alarm-sound', { remove: true }); state.hasAlarmSound = false;
    $('alarm-sound-options').hidden = true; note('Default alarm tone selected.', false, 'voice-result');
  }, 'voice-result');

  function refreshLibrary(selection) {
    const previous = selection || value('expression-list') || 'neutral';
    $('expression-list').replaceChildren(...options(Object.keys(state.expressions).map((name) => [name, name.replaceAll('_', ' ')])));
    $('expression-list').value = Object.hasOwn(state.expressions, previous) ? previous : 'neutral';
  }

  function updateControls() {
    $('eye-controls').disabled = Boolean(draft.keyframes);
    const pose = draft.keyframes ? draft.keyframes[0].expression : draft;
    for (const side of ['left', 'right']) {
      const eye = pose[`${side}Eye`];
      for (const name of ['shape', 'color', 'height']) $(`${side}-${name}`).value = eye[name];
    }
  }

  function compactPose(spec) {
    return Object.fromEntries(['leftEye', 'rightEye'].map((side) => [side, Object.fromEntries(Object.entries(spec[side]).filter(([key, entry]) =>
      ['shape', 'color', 'rig'].includes(key) || !Object.is(entry, builtins.neutral[side][key])))]));
  }

  function compact(spec) {
    const eyes = spec.keyframes ? { keyframes: spec.keyframes.map(({ durationMs, expression }) =>
      ({ durationMs, expression: compactPose(expression) })) } : compactPose(spec);
    return { ...eyes, ...(spec.durationMs ? { durationMs: spec.durationMs } : {}), ...(spec.loop ? { loop: true } : {}),
      ...(spec.effects?.length ? { effects: spec.effects } : {}) };
  }

  function seeExpression(name, spec, saved = false) {
    clearTimeout(editTimer);
    draft = normalizeAnimation(spec); editing = name || null; draftChanged = false;
    if (name && saved) state.expressions[name] = draft;
    refreshLibrary(name); $('expression-name').value = name && !Object.hasOwn(builtins, name) ? name : '';
    $('expression-json').value = JSON.stringify(compact(draft), null, 2); updateControls();
    note(saved ? `Saved as ${name}.` : '', false, 'studio-result');
  }

  function receiveExpression(name, spec, saved) {
    if (!draftChanged) { seeExpression(name, spec, saved); return; }
    if (name && saved) { state.expressions[name] = spec; refreshLibrary(); }
  }

  $('expression-name').addEventListener('input', () => { draftChanged = true; });
  for (const side of ['left', 'right']) {
    $(`${side}-shape`).replaceChildren(...options(shapes.map((shape) => [shape, shape.replaceAll('_', ' ')])));
    for (const key of ['shape', 'color', 'height']) $(`${side}-${key}`).addEventListener('input', () => {
      if (draft.keyframes) return;
      const next = structuredClone(draft), eye = next[`${side}Eye`];
      eye[key] = key === 'height' ? Number(value(`${side}-${key}`)) : value(`${side}-${key}`);
      if (eye.shape === 'bezier_path' && !eye.path) eye.path = [['M', -.7, .7], ['Q', -.6, -.65, 0, -.7], ['Q', .7, -.6, .7, .7], ['Z']];
      draftChanged = true; draft = normalizeAnimation(next); $('expression-json').value = JSON.stringify(compact(draft), null, 2); onExpression(draft);
    });
  }
  $('expression-list').onchange = () => {
    const name = value('expression-list'); if (!state.expressions[name]) return;
    onExpression(state.expressions[name], undefined, { name }); seeExpression(name, state.expressions[name]);
  };
  const fromText = () => { clearTimeout(editTimer); draft = normalizeAnimation(JSON.parse(value('expression-json'))); updateControls(); onExpression(draft); note('Previewing on the face.', false, 'studio-result'); };
  $('expression-json').oninput = () => { draftChanged = true; clearTimeout(editTimer); editTimer = setTimeout(() => { try { fromText(); } catch (error) { note(error.message, true, 'studio-result'); } }, 220); };
  action($('preview-expression'), fromText, 'studio-result');
  action($('test-animation'), () => {
    if (!draftChanged) seeExpression(null, creativeExample);
    note('Playing a composed animation. Watch the face return to idle.', false, 'studio-result');
    onExpression(creativeExample, undefined, { onReturn: () => note('Animation finished. The face returned to its current idle or system state.', false, 'studio-result') });
  }, 'studio-result');

  const creativeToggle = $('allow-ai-custom-animations');
  function showAnimationSetting() {
    creativeToggle.checked = state.settings.allow_ai_custom_animations;
    $('suggestion').textContent = creativeToggle.checked ? 'Invent moon and star eyes' : 'Show happy eyes';
    $('animation-setting-state').textContent = creativeToggle.checked ? 'AI creative animations enabled' : 'Built-in presets only';
  }
  creativeToggle.addEventListener('change', async () => {
    creativeToggle.disabled = true;
    try { await save({ allow_ai_custom_animations: creativeToggle.checked }); }
    catch (error) { note(error.message, true, 'studio-result'); }
    finally { showAnimationSetting(); creativeToggle.disabled = false; }
  });
  action($('save-expression'), async () => {
    const result = await api('expression', { name: expressionName(value('expression-name')), spec: JSON.parse(value('expression-json')) });
    onExpression(result.spec); seeExpression(result.name, result.spec, true);
  }, 'studio-result');
  action($('remove-expression'), async () => {
    if (!editing || Object.hasOwn(builtins, editing)) throw new Error('Select a saved expression to remove.');
    await api('expression', { remove: true, name: editing }); delete state.expressions[editing];
    onExpression(builtins.neutral); seeExpression('neutral', builtins.neutral); note('Expression removed.', false, 'studio-result');
  }, 'studio-result');

  function records(id, items, label, remove, choose) {
    const entries = items.map((item) => {
      const li = document.createElement('li'), text = document.createElement(choose ? 'button' : 'span'), button = document.createElement('button');
      text.textContent = label(item);
      if (choose) { text.type = 'button'; text.className = 'text-button'; text.onclick = () => choose(item); }
      button.type = 'button'; button.className = 'secondary'; button.textContent = 'Remove'; button.setAttribute('aria-label', `Remove ${item.label || item.name}`);
      action(button, async () => { await remove(item); await refreshRecords(); }); li.append(text, button); return li;
    });
    if (!entries.length) { const row = document.createElement('li'); row.className = 'subtle'; row.textContent = id === 'timers' ? 'No scheduled items.' : 'No saved facts.'; entries.push(row); }
    $(id).replaceChildren(...entries);
  }

  function showRecords() {
    records('timers', state.alarms,
      (item) => `${item.label} · ${item.fired ? 'Done' : new Date(item.due).toLocaleString()}`,
      (item) => api('alarm', { remove: true, id: item.id }));
    records('memory', state.memory, (item) => `${item.name} · ${item.value}`, (item) => api('memory', { remove: true, name: item.name }),
      (item) => { $('memory-name').value = item.name; $('memory-value').value = item.value; $('memory-value').focus(); });
  }

  async function refreshRecords() {
    try { const data = await api('state'); state.alarms = data.alarms; state.memory = data.memory; showRecords(); onTimer(state.alarms); }
    catch (error) { log(error.message); }
  }
  form('timer-form', async () => {
    await api('alarm', { kind: 'timer', seconds: Number(value('timer-seconds')), label: value('timer-label') });
    $('timer-form').reset(); await refreshRecords();
  });
  form('memory-form', async () => {
    await api('memory', { name: value('memory-name'), value: value('memory-value') }); $('memory-form').reset(); await refreshRecords();
  });
  const searchService = $('search-service');
  $('integrations-json').addEventListener('input', () => {
    try {
      const service = JSON.parse(value('integrations-json')).search?.service;
      if (Array.from(searchService.options).some((item) => item.value === service)) searchService.value = service;
    } catch { /* Let the user finish editing. */ }
  });
  searchService.addEventListener('change', () => {
    try {
      const draft = JSON.parse(value('integrations-json'));
      draft.search = { ...draft.search, service: searchService.value };
      $('integrations-json').value = JSON.stringify(draft, null, 2);
      note('', false, 'integrations-result');
    } catch {
      searchService.value = state.settings.search.service;
      note('Finish editing the advanced settings before changing the search provider.', true, 'integrations-result');
    }
  });
  form('integrations-form', async () => {
    const { search, home, webhooks } = JSON.parse(value('integrations-json'));
    await save({ search, home, webhooks }); fillIntegrations(); note('Integrations saved.', false, 'integrations-result');
  }, 'integrations-result');
  $('clear-activity').onclick = () => $('activity-log').replaceChildren();

  function fillIntegrations() {
    const { search, home, webhooks } = state.settings;
    searchService.value = search.service;
    $('integrations-json').value = JSON.stringify({ search, home, webhooks }, null, 2);
  }

  async function load() {
    Object.assign(state, await api('state'));
    const c = state.settings;
    showInternet(state.internet);
    $('provider').value = c.provider; $('mode').value = c.mode; showProvider(c.provider); showConnection();
    const values = { 'stt-service': c.stt.service, 'stt-model': c.stt.model, 'stt-url': c.stt.url, 'tts-service': c.tts.service,
      'tts-model': c.tts.model, 'tts-url': c.tts.url, 'tts-voice': c.tts.voice, personality: c.personality, 'wake-phrase': c.wakePhrase,
      language: c.language, vad: c.vad, 'vosk-model': c.offline.model, 'vosk-python': c.offline.python,
      'home-server-use': c.homeServer.use, 'home-server-url': c.homeServer.url, 'home-server-voice': c.homeServer.voice, 'home-server-chat': c.homeServer.chatModel,
      'home-server-speech': c.homeServer.speechModel, 'internet-use': c.internet.use };
    for (const [id, setting] of Object.entries(values)) $(id).value = setting;
    $('pop-gate').checked = c.popGate; $('wake-needs-hey').checked = c.wakeNeedsHey; $('follow-up').value = c.followUp;
    $('player-style').value = c.player.style; $('player-reactive').checked = c.player.reactive; showPlayerSetting();
    showAnimationSetting(); creativeToggle.disabled = false;
    $('alarm-sound-options').hidden = !state.hasAlarmSound;
    audio.microphone = localStorage.getItem('jaxels-mic') || ''; audio.speaker = localStorage.getItem('jaxels-speaker') || '';
    showSpeechFields(); fillIntegrations(); seeExpression('neutral', builtins.neutral); showRecords(); onTimer(state.alarms);
  }

  /** What the Internet setting is doing now ({ use, route, home, relay } from lib/internet.mjs). */
  function showInternet(now) {
    if (!now) return;
    const missing = 'The relay does not answer: is the Spot plugged into the computer by USB, with relay.mjs running there?';
    const [text, bad] = now.route === 'relay'
      ? (now.relay === false ? ['Using the relay, but it does not answer: is the Spot plugged into the computer by USB, with relay.mjs running there?', true] : ['Using the relay: the internet comes through the computer on USB.', false])
      : now.use === 'auto' && now.home === false ? [`The home network has no internet. ${missing}`, true]
      : ['Using the home network.', false];
    note(text, bad, 'internet-result');
  }

  return { load, selectTab, receiveExpression, refreshRecords, showInternet };
}
