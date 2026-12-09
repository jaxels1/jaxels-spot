// Video on the round screen: what is cast to the Spot as a video (lib/dlna.mjs; Home Assistant's media browser, phone
// apps, Jellyfin, Plex) plays here over the eyes, whole, with black around it. A tap pauses or plays and shows the
// title and time for a few seconds; pause, play, seek and stop come from the casting app or by voice, as for music.
// Its state is reported like music's (POST /api/music/state), so the casting app sees where it is.
const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };

export function createVideoScreen({ element, report = () => {}, volume = () => 1, onEnd = () => {}, log = () => {} }) {
  const video = document.createElement('video'), info = document.createElement('div'), title = document.createElement('div'), time = document.createElement('div');
  video.playsInline = true; video.preload = 'auto'; video.disablePictureInPicture = true;
  info.className = 'video-info'; title.className = 'video-title'; time.className = 'video-time';
  info.append(title, time); element.append(video, info);
  let track = null, paused = false, infoTimer = 0, tick = 0;

  const send = () => report({ track: track && { id: track.id, title: track.title, artist: track.artist || '' }, playing: Boolean(track) && !paused,
    position: video.currentTime || 0, length: Number.isFinite(video.duration) ? video.duration : track?.seconds || 0 });
  const showInfo = (ms = 3500) => {
    time.textContent = `${clock(video.currentTime)}${Number.isFinite(video.duration) ? ` / ${clock(video.duration)}` : ''}`;
    info.classList.add('on'); clearTimeout(infoTimer);
    if (!paused) infoTimer = setTimeout(() => info.classList.remove('on'), ms);
  };
  function close(reason) {
    if (!track) return;
    const was = track; track = null; paused = false;
    clearInterval(tick); clearTimeout(infoTimer);
    video.pause(); video.removeAttribute('src'); video.load();
    element.classList.remove('on'); setTimeout(() => { if (!track) element.hidden = true; }, 500);
    send(); log(`Video · ${reason}`); onEnd(was);
  }
  video.addEventListener('ended', () => close('ended'));
  video.addEventListener('error', () => { if (track) close(`could not play (${video.error?.code || '?'})`); });
  video.addEventListener('loadedmetadata', () => { send(); showInfo(); });
  element.addEventListener('pointerdown', (event) => { event.stopPropagation(); if (track) command({ action: paused ? 'resume' : 'pause' }); });

  async function play({ src, id, title: name = 'Video', artist = '', seconds = 0 }) {
    track = { id, title: name, artist, seconds }; paused = false;
    title.textContent = name;
    element.hidden = false; requestAnimationFrame(() => element.classList.add('on'));
    video.volume = Math.min(1, Math.max(0, volume()));
    video.src = src;
    try { await video.play(); } catch (error) { if (track?.id === id && error.name !== 'AbortError') close(`could not start (${error.name})`); return false; }
    clearInterval(tick); tick = setInterval(send, 5000);
    send(); log(`Video · ${name}`);
    return true;
  }
  function command({ action, seconds }) {
    if (!track) return false;
    if (action === 'pause') { paused = true; video.pause(); showInfo(); }
    else if (action === 'resume') { paused = false; void video.play().catch(() => {}); showInfo(1800); }
    else if (action === 'seek' && Number.isFinite(Number(seconds))) { video.currentTime = Math.max(0, Number(seconds)); showInfo(); }
    else if (action === 'stop' || action === 'next') close('stopped');
    else return false;
    send();
    return true;
  }
  return { play, command, close, setVolume: (level) => { video.volume = Math.min(1, Math.max(0, level)); },
    get showing() { return Boolean(track); }, get element() { return video; } };
}
