// The music player screen on the Spot's round display (index.html #player, style.css "music player"): the cover in the
// middle over a soft wash of its own colours, the song and artist, previous / play-pause / next, and the song's progress
// as a ring around the edge of the screen. It shows while music is loaded. While jaxels listens, thinks or talks, the
// player dims and the eyes pop up over it (see-through), and the lyrics move line by line instead of word by word, so
// the eyes' animation and the lyrics' never run at once; when it is done, the eyes drop away and stop drawing. Taps
// outside the buttons fall through to the eyes below (tap to talk, swipe down for quick settings).
// The eyes: onEyes('normal') no player (the usual eyes view); 'hidden' behind the player, not drawn; 'over' over it.
import { createLyricsView } from './lyrics-view.mjs';
import { createVinylView } from './vinyl-view.mjs';

const LONG_PAUSE_MS = 120_000; // paused this long, the eyes come back until the music resumes

export function createPlayerView(root, music, { api, onEyes = () => {} } = {}) {
  const $ = (selector) => root.querySelector(selector);
  const art = $('.player-art'), wash = $('.player-wash'), done = $('.player-ring .done');
  const title = $('.player-title'), artist = $('.player-artist'), toggle = $('[data-music="toggle"]');
  const mini = $('.player-mini'), lyricsButton = $('[data-lyrics]');
  const lyrics = createLyricsView($('.player-lyrics'), music, api);
  const vinyl = createVinylView(root, music);
  let lyricsOn = false;
  const context = wash.getContext('2d', { willReadFrequently: false });
  let shownId = '', wanted = 'off', visible = false, busy = false, eyes = 'normal', settle = 0;
  const setEyes = (next) => { if (next !== eyes) { eyes = next; onEyes(next); } };

  // The wash: the cover drawn into a 12 × 12 canvas and stretched to the screen. The browser's smoothing turns it into
  // a soft field of the cover's colours, with no blur filter (blur is very slow on the Spot's GPU).
  art.onload = () => { context.clearRect(0, 0, 12, 12); context.drawImage(art, 0, 0, 12, 12); root.classList.remove('no-art'); vinyl.cover(art); };
  // A cover that fails (the home server's way to the internet dropping for a moment) is asked for again, twice, a few
  // seconds apart, as long as the song is still the one shown.
  let artTries = 0, artTimer = 0;
  art.onerror = () => {
    context.clearRect(0, 0, 12, 12); root.classList.add('no-art'); vinyl.cover(null);
    if (artTries >= 2 || !shownId) return;
    const id = shownId; artTries++;
    clearTimeout(artTimer);
    artTimer = setTimeout(() => { if (shownId === id) art.src = `/api/music/art/${id}?again=${artTries}`; }, 3000 * artTries);
  };

  for (const button of root.querySelectorAll('[data-music]')) {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const action = button.dataset.music;
      music.command({ action: action === 'toggle' ? (music.paused ? 'resume' : 'pause') : action });
      vinyl.touched(); render();
    });
  }

  function showLyrics(on) {
    lyricsOn = on;
    root.classList.toggle('lyrics-mode', on); lyricsButton.setAttribute('aria-pressed', String(on));
    lyrics.show(on && visible); vinyl.lyrics(on);
  }
  lyricsButton.addEventListener('click', (event) => { event.stopPropagation(); showLyrics(!lyricsOn); });

  function progress() {
    const element = music.element, length = element && Number.isFinite(element.duration) && element.duration > 0
      ? element.duration : music.track?.seconds || 0;
    const part = length ? Math.min(1, (element?.currentTime || 0) / length) : 0;
    done.style.strokeDashoffset = String(1000 * (1 - part));
  }

  function render() {
    const track = music.track;
    if (track && track.id !== shownId) {
      shownId = track.id;
      title.textContent = track.title || 'Unknown song'; artist.textContent = track.artist || '';
      mini.textContent = [track.title, track.artist].filter(Boolean).join(' · ');
      artTries = 0; clearTimeout(artTimer);
      root.classList.add('no-art'); art.src = `/api/music/art/${track.id}`;
      progress();
    }
    toggle.setAttribute('aria-label', music.paused ? 'Play' : 'Pause');
    root.classList.toggle('paused', music.paused);
    const show = wanted !== 'off' && Boolean(track) && !(music.paused && performance.now() - music.pausedAt > LONG_PAUSE_MS);
    if (show !== visible) {
      visible = show;
      clearTimeout(settle);
      if (show) {
        root.hidden = false; requestAnimationFrame(() => root.classList.add('shown'));
        // Once the player has faded in over them (.35 s), the eyes stop drawing.
        settle = setTimeout(() => { if (visible && !busy) setEyes('hidden'); }, 400);
      } else { root.classList.remove('shown'); setEyes('normal'); }
      lyrics.show(lyricsOn && show);
    }
    const nowBusy = visible && wanted === 'busy';
    if (nowBusy !== busy) { busy = nowBusy; root.classList.toggle('dimmed', busy); lyrics.busy(busy); }
    if (visible && busy) setEyes('over');
    else if (visible && eyes === 'over') setEyes('hidden');
    lyrics.update();
    vinyl.update({ visible, busy });
  }
  root.addEventListener('transitionend', (event) => {
    if (event.target !== root || event.propertyName !== 'opacity') return;
    if (!visible) root.hidden = true;
  });
  addEventListener('resize', () => lyrics.resize());

  music.onChange = render;
  music.onProgress = progress;
  setInterval(render, 5000); // notices a long pause

  return {
    /** 'idle': the player in front; 'busy': dimmed, the eyes over it; 'off': no player (menus, or nothing loaded). */
    want(state) { wanted = state; render(); },
    get visible() { return visible; },
    /** "show lyrics" / "hide lyrics". */
    lyrics: showLyrics,
    /** The settings' player ({ style, reactive }): the default player or the vinyl. */
    style(player) { vinyl.configure(player); render(); },
    /** A tap on the screen outside the buttons: true when the vinyl took it (showing or hiding its controls). */
    tap: () => vinyl.tap(),
  };
}
