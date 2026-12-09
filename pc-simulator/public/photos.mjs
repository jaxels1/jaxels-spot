// The photo frame on the round screen (lib/photos.mjs keeps the photos): when the Spot has sat idle for the minutes in
// Settings, or when asked ("show my photos"), photos fade one into the next in a shuffled order, each filling the
// circle, with the time and date over them. A tap, a word or anything happening brings the eyes back.
import { locale } from './i18n.mjs';

const FADE_MS = 1400;

export function createPhotoFrame({ element, fetchJson, settings = () => ({}), onTap = () => {}, log = () => {} }) {
  const [back, front] = [document.createElement('img'), document.createElement('img')];
  const time = document.createElement('div'), date = document.createElement('div'), clock = document.createElement('div');
  back.alt = front.alt = ''; clock.className = 'photo-clock'; time.className = 'photo-time'; date.className = 'photo-date';
  clock.append(time, date); element.append(back, front, clock);
  let showing = false, order = [], at = 0, timer = 0, tick = 0, top = front, asked = 0;

  const shuffle = (list) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
  function showTime() {
    const now = new Date();
    time.textContent = now.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    date.textContent = now.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
    clock.hidden = settings().clock === false;
  }
  function next() {
    if (!showing || !order.length) return;
    const id = order[at % order.length]; at++;
    if (at % order.length === 0) shuffle(order);
    const under = top === front ? back : front;
    under.onload = () => {
      if (!showing) return;
      under.classList.add('shown'); top.classList.remove('shown'); top = under;
    };
    under.onerror = () => { if (showing) timer = setTimeout(next, 500); };
    under.src = `/api/photos/${id}`;
    timer = setTimeout(next, Math.max(5, Number(settings().every) || 20) * 1000);
  }
  async function show() {
    if (showing) return true;
    const ask = ++asked;
    let list = [];
    try { list = (await fetchJson('photos')).photos || []; } catch (error) { log(`Photos · ${error.message}`); }
    if (ask !== asked || !list.length) return false;
    order = shuffle(list); at = 0; showing = true;
    element.hidden = false; requestAnimationFrame(() => element.classList.add('on'));
    showTime(); tick = setInterval(showTime, 10_000);
    next();
    log(`Photos · ${list.length}`);
    return true;
  }
  function hide() {
    asked++;
    if (!showing) return;
    showing = false; clearTimeout(timer); clearInterval(tick);
    element.classList.remove('on');
    setTimeout(() => { if (!showing) { element.hidden = true; back.classList.remove('shown'); front.classList.remove('shown'); back.removeAttribute('src'); front.removeAttribute('src'); } }, FADE_MS);
  }
  element.addEventListener('pointerdown', (event) => { event.stopPropagation(); hide(); onTap(); });
  return { show, hide, get showing() { return showing; } };
}
