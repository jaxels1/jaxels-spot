// The call screen on the round screen (lib/sip.mjs makes the calls): who it is, then Answer and Decline while it rings,
// Mute and Hang up while talking, with the time. The far side's voice plays through the page (audio.sendPcm), so the eyes
// move with it; the microphone goes to the call (setMic) only while talking.
import { tr } from './i18n.mjs';

const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function createCallScreen({ element, post, setMic = () => {}, ring = () => {}, onChange = () => {}, log = () => {} }) {
  element.innerHTML = '<div class="call-who"></div><div class="call-state"></div><div class="call-buttons"></div>';
  const who = element.querySelector('.call-who'), status = element.querySelector('.call-state'), buttons = element.querySelector('.call-buttons');
  let current = null, tick = 0, ringer = 0, endedTimer = 0;
  const button = (label, kind, action) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `call-${kind}`; b.textContent = tr(label);
    b.addEventListener('pointerdown', (event) => { event.stopPropagation(); action(); });
    return b;
  };
  function draw() {
    if (!current) return;
    const talking = current.state === 'talking';
    status.textContent = talking ? `${clock(Date.now() - current.since)}${current.muted ? ` · ${tr('Muted')}` : ''}`
      : current.state === 'ringing' ? tr(current.dropIn ? 'Dropping in' : 'Calling you') : tr(current.help ? 'Calling for help' : 'Calling');
  }
  function show(state) {
    const call = state.call;
    clearInterval(tick); clearInterval(ringer); clearTimeout(endedTimer);
    if (!call) {
      setMic(false);
      if (current) {
        status.textContent = tr(state.ended === 'busy' ? 'Busy' : state.ended === 'no answer' || state.ended === 'missed' ? 'No answer' : 'Call ended');
        buttons.replaceChildren();
        endedTimer = setTimeout(() => { element.classList.remove('on'); setTimeout(() => { if (!current) element.hidden = true; }, 400); onChange(false); }, 1600);
      }
      current = null;
      return;
    }
    const fresh = !current || current.id !== call.id;
    current = call;
    if (fresh) { element.hidden = false; requestAnimationFrame(() => element.classList.add('on')); onChange(true); log(`Call · ${call.who}`); }
    who.textContent = call.who; who.setAttribute('translate', 'no');
    buttons.replaceChildren(...(call.state === 'ringing' && call.direction === 'in'
      ? [button('Decline', 'end', () => void post('calls', { action: 'hangup' })), button('Answer', 'answer', () => void post('calls', { action: 'answer' }))]
      : call.state === 'talking'
        ? [button(call.muted ? 'Unmute' : 'Mute', 'mute', () => void post('calls', { action: 'mute', on: !call.muted })), button('Hang up', 'end', () => void post('calls', { action: 'hangup' }))]
        : [button('Cancel', 'end', () => void post('calls', { action: 'hangup' }))]));
    setMic(call.state === 'talking');
    if (call.state === 'ringing' && call.direction === 'in') { ring(call.dropIn); if (!call.dropIn) ringer = setInterval(() => ring(false), 3000); }
    draw(); tick = setInterval(draw, 1000);
  }
  return { show, get showing() { return Boolean(current); } };
}
