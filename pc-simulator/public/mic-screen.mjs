// Microphone mode's screen (app.mjs): while the Spot is the computer's microphone, the eyes give way to a microphone,
// crossed out and red while muted. It covers the display like the music player; taps go through to the page.
const CAPTIONS = { waiting: 'Connecting…', connecting: 'Connecting…', ending: 'Turning off…' };

export function createMicScreen(root) {
  const icon = root.querySelector('use'), caption = root.querySelector('.mic-caption'), hint = root.querySelector('.mic-hint');
  let leaving = 0, shownState = '';
  const size = () => root.style.setProperty('--u', `${(root.offsetWidth || 480) / 480}px`);
  function reveal() {
    clearTimeout(leaving);
    if (root.hidden) { root.hidden = false; size(); requestAnimationFrame(() => root.classList.add('shown')); }
  }
  return {
    /** phase: waiting, connecting, on or ending. */
    show({ phase, muted }) {
      const key = `${phase}:${muted}`;
      reveal();
      if (key === shownState) return;
      shownState = key;
      root.dataset.phase = phase;
      root.classList.toggle('muted', Boolean(muted));
      icon.setAttribute('href', muted ? '#i-mic-off' : '#i-mic');
      caption.textContent = CAPTIONS[phase] || (muted ? 'Muted' : 'PC microphone');
      hint.textContent = phase === 'on' ? (muted ? 'Press mute to unmute · tap to end' : 'Tap to end') : '';
    },
    /** A last word (why it ended), shown for a moment before the eyes come back. */
    flash(text, ms = 4000) {
      reveal();
      shownState = '';
      root.dataset.phase = 'ended';
      root.classList.remove('muted');
      icon.setAttribute('href', '#i-mic-off');
      caption.textContent = text; hint.textContent = '';
      leaving = setTimeout(() => this.hide(), ms);
    },
    hide() {
      clearTimeout(leaving);
      shownState = '';
      if (root.hidden) return;
      root.classList.remove('shown');
      leaving = setTimeout(() => { root.hidden = true; }, 300);
    },
    get open() { return !root.hidden; },
  };
}
