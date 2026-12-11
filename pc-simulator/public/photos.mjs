// The photo frame on the round screen (lib/photos.mjs keeps the photos): when the Spot has sat idle for the minutes in
// Settings, or when asked ("show my photos"), photos fade one into the next in a shuffled order, each filling the
// circle, with the time and date over them. A tap, a word or anything happening brings the eyes back.
// Press and hold a photo for "Hide this photo" (and "Hide this folder" for Home Assistant's). On this day: about once
// an hour, photos taken on today's date in earlier years come first, as a collage and then one by one ("9 years ago").
import { locale, tr } from './i18n.mjs';

const FADE_MS = 1400, HOLD_MS = 650, HOUR = 60 * 60_000;
let memoriesAt = 0; // when the last "On this day" ran (kept while the frame comes and goes)

export function createPhotoFrame({ element, fetchJson, post = async () => ({}), settings = () => ({}), onTap = () => {}, log = () => {} }) {
  const make = (tag, name) => { const node = document.createElement(tag); if (name) node.className = name; return node; };
  const [back, front] = [make('img'), make('img')];
  const time = make('div', 'photo-time'), date = make('div', 'photo-date'), clock = make('div', 'photo-clock');
  const caption = make('div', 'photo-memory'), collage = make('div', 'photo-collage'), menu = make('div', 'photo-menu');
  back.alt = front.alt = ''; caption.setAttribute('translate', 'no'); menu.hidden = true;
  clock.append(time, date); element.append(back, front, collage, caption, clock, menu);
  let showing = false, order = [], memories = [], plan = [], at = 0, timer = 0, tick = 0, top = front, asked = 0, current = '', hold = 0, held = false;

  const shuffle = (list) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
  const yearsAgo = (years) => { try { return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-years, 'year'); } catch { return `${years} years ago`; } };
  const every = () => Math.max(5, Number(settings().every) || 20) * 1000;
  function showTime() {
    const now = new Date();
    time.textContent = now.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    date.textContent = now.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
    clock.hidden = settings().clock === false;
  }
  // On this day: a collage of up to four, then each (at most eight) with how many years ago.
  function planMemories() {
    if (!memories.length || settings().memories === false || Date.now() - memoriesAt < HOUR) return;
    memoriesAt = Date.now();
    const picked = memories.length > 8 ? shuffle(memories.slice()).slice(0, 8).sort((a, b) => b.years - a.years) : memories.slice();
    if (picked.length > 1) plan.push({ collage: picked.slice(0, 4) });
    for (const memory of picked) plan.push({ id: memory.id, years: memory.years });
  }
  function showCollage(items) {
    const year = new Date().getFullYear();
    collage.replaceChildren(...items.map(({ id }) => { const img = make('img'); img.alt = ''; img.src = `/api/photos/${id}`; return img; }));
    const label = make('div', 'photo-collage-label'), title = make('div', 'photo-collage-title'), years = make('div', 'photo-collage-years');
    title.textContent = tr('On this day'); years.textContent = [...new Set(items.map((item) => year - item.years))].sort().join(' · ');
    label.append(title, years); collage.append(label);
    collage.dataset.count = String(items.length);
    current = ''; caption.classList.remove('shown');
    requestAnimationFrame(() => { collage.classList.add('shown'); element.classList.add('collage-up'); });
  }
  function next() {
    clearTimeout(timer);
    if (!showing || !order.length) return;
    if (!plan.length) planMemories();
    const step = plan.shift();
    if (step?.collage) { showCollage(step.collage); timer = setTimeout(next, every()); return; }
    let id = step?.id;
    if (!id) { id = order[at % order.length]; at++; if (at % order.length === 0) shuffle(order); }
    const under = top === front ? back : front;
    under.onload = () => {
      if (!showing) return;
      under.classList.add('shown'); top.classList.remove('shown'); top = under; current = id;
      collage.classList.remove('shown'); element.classList.remove('collage-up');
      caption.textContent = step?.years ? yearsAgo(step.years) : '';
      caption.classList.toggle('shown', Boolean(step?.years));
    };
    under.onerror = () => { if (showing) timer = setTimeout(next, 500); };
    under.src = `/api/photos/${id}`;
    timer = setTimeout(next, every());
  }
  async function load() {
    const list = await fetchJson('photos');
    return { photos: list.photos || [], memories: (list.memories || []).filter((memory) => (list.photos || []).includes(memory.id)) };
  }
  async function show() {
    if (showing) return true;
    const ask = ++asked;
    let list = { photos: [], memories: [] };
    try { list = await load(); } catch (error) { log(`Photos · ${error.message}`); }
    if (ask !== asked || !list.photos.length) return false;
    order = shuffle(list.photos); memories = list.memories; plan = []; at = 0; showing = true;
    element.hidden = false; requestAnimationFrame(() => element.classList.add('on'));
    showTime(); tick = setInterval(showTime, 10_000);
    next();
    log(`Photos · ${list.photos.length}${memories.length ? ` · ${memories.length} on this day` : ''}`);
    return true;
  }
  function hide() {
    asked++;
    if (!showing) return;
    showing = false; clearTimeout(timer); clearInterval(tick); closeMenu(false);
    element.classList.remove('on');
    setTimeout(() => {
      if (showing) return;
      element.hidden = true;
      for (const img of [back, front]) { img.classList.remove('shown'); img.removeAttribute('src'); }
      collage.classList.remove('shown'); collage.replaceChildren(); caption.classList.remove('shown'); element.classList.remove('collage-up'); current = '';
    }, FADE_MS);
  }

  // Press and hold: hide this photo (or its Home Assistant folder). The slideshow waits while the menu is up.
  function openMenu() {
    if (!showing || !current) return;
    held = true; clearTimeout(timer);
    const photo = current, buttons = [['Hide this photo', false]];
    if (photo.startsWith('h-')) buttons.push(['Hide this folder', true]);
    menu.replaceChildren(...buttons.map(([words, folder]) => {
      const button = make('button', 'photo-menu-button'); button.type = 'button'; button.textContent = tr(words);
      button.addEventListener('click', async (event) => {
        event.stopPropagation(); closeMenu(false);
        try {
          await post('photos', { hide: photo, folder });
          const list = await load();
          order = order.filter((id) => list.photos.includes(id)); memories = list.memories; plan = plan.filter((step) => step.collage || list.photos.includes(step.id));
          for (const id of list.photos) if (!order.includes(id)) order.push(id);
          log(`Photos · hid ${folder ? 'a folder' : 'a photo'}`);
        } catch (error) { log(`Photos · ${error.message}`); }
        if (!order.length) { hide(); onTap(); } else next();
      });
      return button;
    }), Object.assign(make('button', 'photo-menu-cancel'), { type: 'button', textContent: tr('Cancel') }));
    menu.hidden = false; element.classList.add('menu-up'); requestAnimationFrame(() => menu.classList.add('shown'));
  }
  function closeMenu(resume = true) {
    if (menu.hidden) return;
    menu.classList.remove('shown'); menu.hidden = true; menu.replaceChildren(); element.classList.remove('menu-up');
    if (resume && showing) timer = setTimeout(next, every());
  }
  element.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    if (!menu.hidden) return;
    held = false; clearTimeout(hold); hold = setTimeout(openMenu, HOLD_MS);
  });
  element.addEventListener('pointerup', (event) => {
    event.stopPropagation(); clearTimeout(hold);
    if (!menu.hidden) { if (!event.target.closest?.('.photo-menu button') && !held) closeMenu(); held = false; return; }
    if (held) { held = false; return; }
    hide(); onTap();
  });
  element.addEventListener('pointercancel', () => { clearTimeout(hold); });
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  menu.addEventListener('click', (event) => { event.stopPropagation(); if (event.target === menu || event.target.classList.contains('photo-menu-cancel')) closeMenu(); });
  return { show, hide, get showing() { return showing; } };
}
