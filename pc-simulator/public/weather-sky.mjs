// The weather screen's moving sky (glance.mjs weatherMarkup): what it is like outside, drawn live behind the
// temperature. The kinds are lib/glance.mjs sky()'s: clear, partly, cloudy, fog, rain, snow, storm, each by day or by
// night; rain is light (drizzle), normal or heavy, and the wind tilts it and speeds the clouds up.
// Cheap enough for the Spot: every soft shape is painted once into a small canvas and only moved after that, at most
// 30 frames a second, and nothing is drawn while the page is hidden. With reduced motion asked for, one still frame.
const W = 480, SKY_X = 348, SKY_Y = 68; // where the sun or moon sits: up and to the right, above the temperature
const rnd = (a, b) => a + Math.random() * (b - a);

// Sky colours, top to bottom: always ending near black, so the white temperature stays the brightest thing.
const SKIES = {
  clear: { day: ['#0e2f55', '#03080f'], night: ['#071027', '#000'] },
  partly: { day: ['#0f2a47', '#03070d'], night: ['#070e21', '#000'] },
  cloudy: { day: ['#151c25', '#020304'], night: ['#0b1016', '#000'] },
  fog: { day: ['#1b2027', '#06080a'], night: ['#0f1216', '#010101'] },
  rain: { day: ['#0e1622', '#000'], night: ['#080c14', '#000'] },
  snow: { day: ['#16233a', '#04070c'], night: ['#0c1424', '#000'] },
  storm: { day: ['#0c0f18', '#000'], night: ['#07080f', '#000'] },
};

function sprite(size, paint) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size); return canvas;
}
/** A soft round glow: the colour at the centre, gone at the edge. */
const glow = (rgb, size) => sprite(size, (g, s) => {
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  r.addColorStop(0, `rgba(${rgb},1)`); r.addColorStop(.45, `rgba(${rgb},.35)`); r.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = r; g.fillRect(0, 0, s, s);
});
/** A cloud: a few overlapping soft puffs, each cloud a little different. */
const cloud = (rgb) => sprite(256, (g, s) => {
  for (let i = 0; i < 6; i++) {
    const x = rnd(.28, .72) * s, y = rnd(.4, .6) * s, r = rnd(.17, .27) * s, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${rgb},.6)`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
});

/** Starts the sky on a canvas whose data-sky, data-day ("1"/"0"), data-strength (light/normal/heavy) and data-wind
 *  (km/h) say what to draw. Returns { stop }. */
export function startSky(canvas) {
  const g = canvas?.getContext?.('2d');
  if (!g) return { stop() {} };
  const d = canvas.dataset, kind = SKIES[d.sky] ? d.sky : 'cloudy', day = d.day !== '0';
  const strength = ['light', 'heavy'].includes(d.strength) ? d.strength : 'normal';
  const wind = Math.min(60, Math.max(0, Number(d.wind) || 0)), drift = Math.min(2.4, .6 + wind / 25);
  const wet = kind === 'rain' || kind === 'storm';

  // The still part, painted once: the sky's colour, and a soft darkening at the middle so the text always reads.
  const back = sprite(W, (b) => {
    const [top, bottom] = SKIES[kind][day ? 'day' : 'night'], fill = b.createLinearGradient(0, 0, 0, W);
    fill.addColorStop(0, top); fill.addColorStop(.85, bottom); b.fillStyle = fill; b.fillRect(0, 0, W, W);
  });
  const scrim = sprite(W, (b) => {
    const r = b.createRadialGradient(W / 2, W / 2 - 10, 20, W / 2, W / 2 - 10, 210);
    r.addColorStop(0, 'rgba(0,0,0,.34)'); r.addColorStop(1, 'rgba(0,0,0,0)'); b.fillStyle = r; b.fillRect(0, 0, W, W);
  });

  // The sun by day, the moon and stars by night, when the sky is clear enough to see them.
  const open = kind === 'clear' || kind === 'partly';
  const sun = open && day ? { halo: glow('255,196,110', 420), core: glow('255,236,196', 130) } : null;
  const moon = open && !day ? { halo: glow('170,195,255', 210), disc: sprite(40, (m, s) => {
    // Lit from the upper left, a little shade toward the lower right, like the real moon at a glance.
    const r = m.createRadialGradient(s * .36, s * .34, 1, s / 2, s / 2, s / 2); r.addColorStop(0, '#f6f8ff'); r.addColorStop(.7, '#d6dff5'); r.addColorStop(1, '#a9b6d6');
    m.fillStyle = r; m.beginPath(); m.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2); m.fill();
    m.fillStyle = 'rgba(150,165,200,.35)'; for (const [x, y, c] of [[.6, .42, .09], [.42, .66, .07], [.66, .68, .05]]) { m.beginPath(); m.arc(s * x, s * y, s * c, 0, Math.PI * 2); m.fill(); }
  }) } : null;
  const stars = open && !day ? Array.from({ length: kind === 'clear' ? 80 : 40 }, () => ({ x: rnd(10, W - 10), y: rnd(10, W * .72), r: rnd(.5, 1.5), p: rnd(0, 6.3), v: rnd(.6, 1.8) })) : [];

  // Clouds: how many, how light, how fast, by kind.
  const look = {
    partly: day ? [4, '228,234,242', .16, .24] : [4, '120,138,165', .12, .18],
    cloudy: day ? [8, '150,164,180', .15, .25] : [8, '96,110,128', .13, .2],
    rain: day ? [6, '92,104,120', .22, .32] : [6, '62,72,88', .2, .3],
    snow: [5, day ? '176,190,210' : '120,134,160', .1, .16],
    storm: [8, '58,66,84', .32, .42],
  }[kind];
  const clouds = look ? Array.from({ length: look[0] }, (_, i) => {
    const w = rnd(260, 420);
    return { img: cloud(look[1]), x: rnd(-w, W), y: wet ? rnd(-40, 170) : rnd(10, 290), w, h: w * rnd(.5, .62), a: rnd(look[2], look[3]),
      v: (kind === 'storm' ? rnd(.35, .6) : rnd(.12, .3)) * drift * (i % 3 ? 1 : .7) };
  }) : [];
  // Fog: wide, slow bands of haze, some drifting each way.
  const haze = kind === 'fog' ? Array.from({ length: 7 }, (_, i) => ({ img: glow(day ? '178,188,198' : '120,128,138', 256), x: rnd(-400, W), y: 60 + i * 52 + rnd(-14, 14),
    w: rnd(560, 760), h: rnd(110, 160), a: rnd(.1, .17), v: rnd(.08, .22) * (i % 2 ? 1 : -1) })) : [];

  // Rain: thin streaks, more and longer the heavier it is, tilted by the wind.
  const rain = { light: [55, 8, 12, 5, 7, .24], normal: [110, 12, 20, 9, 12, .3], heavy: [180, 18, 28, 12, 16, .36] }[kind === 'storm' ? 'heavy' : strength];
  const drops = wet ? Array.from({ length: rain[0] }, () => ({ x: rnd(-60, W + 60), y: rnd(-40, W), l: rnd(rain[1], rain[2]), v: rnd(rain[3], rain[4]) })) : [];
  const slant = Math.min(.45, .06 + wind / 70);
  // Snow: soft flakes, falling slowly and swaying.
  const flake = kind === 'snow' ? glow('238,245,255', 16) : null;
  const flakes = flake ? Array.from({ length: 90 }, () => ({ x: rnd(0, W), y: rnd(-20, W), s: rnd(3, 9), v: rnd(.55, 1.5), p: rnd(0, 6.3), sway: rnd(.3, 1) })) : [];
  // Thunder: now and then a soft flash, twice in quick succession (gentle: no more than one flash every few seconds).
  let nextFlash = kind === 'storm' ? performance.now() + rnd(2500, 6000) : Infinity, flashAt = -1e9;

  function draw(now, dt) {
    g.globalAlpha = 1; g.drawImage(back, 0, 0);
    const t = now / 1000;
    for (const s of stars) { g.globalAlpha = .35 + .45 * (.5 + .5 * Math.sin(t * s.v + s.p)); g.fillStyle = '#e8efff'; g.fillRect(s.x, s.y, s.r, s.r); }
    if (sun) {
      g.globalAlpha = .5 + .08 * Math.sin(t * .7); g.drawImage(sun.halo, SKY_X - 210, SKY_Y - 210);
      g.globalAlpha = .75; g.drawImage(sun.core, SKY_X - 65, SKY_Y - 65);
    }
    if (moon) {
      g.globalAlpha = .28 + .04 * Math.sin(t * .5); g.drawImage(moon.halo, SKY_X - 105, SKY_Y - 105);
      g.globalAlpha = .92; g.drawImage(moon.disc, SKY_X - 20, SKY_Y - 20);
    }
    for (const c of clouds) {
      c.x += c.v * dt; if (c.x > W + 20) { c.x = -c.w - rnd(0, 80); c.y = wet ? rnd(-40, 170) : rnd(10, 290); }
      g.globalAlpha = c.a; g.drawImage(c.img, c.x, c.y, c.w, c.h);
    }
    for (const h of haze) {
      h.x += h.v * dt; if (h.v > 0 && h.x > W) h.x = -h.w; if (h.v < 0 && h.x + h.w < 0) h.x = W;
      g.globalAlpha = h.a; g.drawImage(h.img, h.x, h.y - h.h / 2, h.w, h.h);
    }
    if (drops.length) {
      g.globalAlpha = 1; g.strokeStyle = `rgba(150,196,255,${rain[5]})`; g.lineWidth = strength === 'light' ? 1 : 1.4; g.beginPath();
      for (const p of drops) {
        p.y += p.v * dt; p.x -= p.v * slant * dt;
        if (p.y - p.l > W) { p.y = rnd(-60, -10); p.x = rnd(-20, W + 120); }
        g.moveTo(p.x, p.y); g.lineTo(p.x + p.l * slant, p.y - p.l);
      }
      g.stroke();
    }
    for (const f of flakes) {
      f.y += f.v * dt; f.x += Math.sin(t * .9 + f.p) * f.sway * dt * .6;
      if (f.y > W + 10) { f.y = -10; f.x = rnd(0, W); }
      g.globalAlpha = .55 + f.s / 20; g.drawImage(flake, f.x - f.s / 2, f.y - f.s / 2, f.s, f.s);
    }
    if (now >= nextFlash) { flashAt = now; nextFlash = now + rnd(5000, 11000); }
    const since = now - flashAt;
    if (since < 700) {
      const a = since < 90 ? since / 90 * .2 : since < 170 ? .2 - (since - 90) / 80 * .14 : since < 230 ? .06 + (since - 170) / 60 * .08 : .14 * (1 - (since - 230) / 470);
      g.globalAlpha = Math.max(0, a); g.fillStyle = '#cdd6ff'; g.fillRect(0, 0, W, W);
    }
    g.globalAlpha = 1; g.drawImage(scrim, 0, 0);
  }

  let raf = 0, last = 0, stopped = false;
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const frame = (now) => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (last && now - last < 32) return; // 30 frames a second is plenty for weather, and half the work
    const dt = last ? Math.min(3, (now - last) / (1000 / 30)) : 1; last = now;
    draw(now, dt);
  };
  if (still) draw(performance.now(), 0); else raf = requestAnimationFrame(frame);
  return { stop() { stopped = true; cancelAnimationFrame(raf); } };
}
