// An alarm or a timer going off: it rings until it is stopped (Stop on the screen, the wake word, or ten minutes),
// an alarm starting soft and growing to full over half a minute. An alarm can be snoozed (Snooze on the screen, or
// "snooze" said after the wake word: server.mjs). Your own sound for alarms or timers, if one was saved (soundFor gives
// its address), loops instead of the tone. loudFor(kind) is how loud it rings: 0 at the speaker's volume, else that
// percent; loud(percent) sets the speaker for the ringing and loud(null) puts it back as it was.
import { locale } from './i18n.mjs';
const RING_MS = 10 * 60_000, RAMP_MS = 30_000, GAP_MS = 1700;

export function createRinger({ audio, panel, soundFor = () => null, loudFor = () => 0, loud = () => {}, snooze, onChange = () => {}, onStop = () => {}, log = () => {} }) {
  let ringing = null; // { alarm, began, timer, player, loud }
  const label = panel.querySelector('.ring-label'), time = panel.querySelector('.ring-time');
  const snoozeButton = panel.querySelector('.ring-snooze'), stopButton = panel.querySelector('.ring-stop');

  const level = () => {
    if (!ringing) return 0;
    if (ringing.alarm.kind !== 'alarm') return 1;
    return Math.min(1, .3 + .7 * (performance.now() - ringing.began) / RAMP_MS);
  };
  function beat() {
    if (!ringing) return;
    if (performance.now() - ringing.began > RING_MS) { stop('ten minutes'); return; }
    if (ringing.player) ringing.player.volume = Math.min(1, audio.volume * level());
    else void audio.tone(ringing.alarm.kind === 'alarm' ? 'alarm' : 'timer-ring', level()).catch(() => {});
    ringing.timer = setTimeout(beat, ringing.player ? 1000 : GAP_MS);
  }
  function ring(alarm) {
    stop();
    ringing = { alarm, began: performance.now(), timer: 0, player: null, loud: loudFor(alarm.kind) };
    if (ringing.loud) loud(ringing.loud);
    label.textContent = alarm.kind === 'timer' ? (alarm.label && alarm.label !== 'timer' ? `${alarm.label} timer` : 'Timer') : alarm.label && alarm.label !== 'alarm' ? alarm.label : 'Alarm';
    time.textContent = new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(new Date());
    snoozeButton.hidden = alarm.kind !== 'alarm';
    panel.hidden = false; panel.dataset.kind = alarm.kind;
    const source = soundFor(alarm.kind);
    if (source) {
      const player = new Audio(source);
      player.loop = true; player.volume = Math.min(1, audio.volume * level());
      ringing.player = player;
      void player.play().catch(() => { if (ringing?.player === player) ringing.player = null; });
    }
    log(`${alarm.kind} ringing · ${alarm.label}`);
    onChange();
    beat();
  }
  function stop(reason = '') {
    if (!ringing) return;
    const was = ringing; ringing = null;
    clearTimeout(was.timer);
    if (was.player) { was.player.pause(); was.player.removeAttribute('src'); was.player.load(); }
    if (was.loud) loud(null);
    panel.hidden = true;
    if (reason) log(`${was.alarm.kind} stopped · ${reason}`);
    onChange();
    onStop(was.alarm, reason);
    return was.alarm;
  }
  snoozeButton.onclick = (event) => { event.stopPropagation(); const alarm = stop('snoozed'); if (alarm) snooze(alarm); };
  stopButton.onclick = (event) => { event.stopPropagation(); stop('stopped'); };
  return { ring, stop, get ringing() { return Boolean(ringing); }, get alarm() { return ringing?.alarm || null; } };
}
