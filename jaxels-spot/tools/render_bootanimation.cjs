// Renders the Echo Spot's boot animation from the eyes' own shell (the standalone preview), with a virtual clock so every
// frame lands exactly on the 30 fps grid. Nothing is played aloud. Writes:
//   <out>/part0/  the logo and the loading lights settling in (played once)
//   <out>/part1/  one trip of the loading lights (27 frames = 0.9 s; Android loops it until boot completes, and the
//                 launcher keeps looping the same frames until the page takes over)
//   <out>/desc.txt
// Usage: node tools/render_bootanimation.cjs [out-dir]   (PLAYWRIGHT=<path to playwright> if it is not installed globally)
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = path.resolve(__dirname, '..');
const PREVIEW = path.resolve(ROOT, '..', 'jaxels-os-motion-preview.html');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'build', 'bootanimation'));
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 30, SIZE = 480, LOOP = 27, SETTLE_LOOPS = 2;

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined, headless: true, args: ['--mute-audio'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      // Virtual time: the shell only moves when the renderer says so.
      let now = 0, queue = [];
      performance.now = () => now;
      window.requestAnimationFrame = (callback) => { queue.push(callback); return queue.length; };
      window.cancelAnimationFrame = () => {};
      window.__frameAt = (time) => { now = time; const run = queue; queue = []; run.forEach((callback) => callback(now)); };
      window.__capture = () => {
        const dial = document.getElementById('dial'), out = document.createElement('canvas');
        out.width = out.height = 480;
        const ctx = out.getContext('2d');
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 480, 480); ctx.drawImage(dial, 0, 0, 480, 480);
        return { mode: dial.dataset.mode || '', png: out.toDataURL('image/png').split(',')[1], pixels: Array.from(ctx.getImageData(0, 0, 480, 480).data.filter((_, i) => i % 4 !== 3)) };
      };
    });
    await page.goto(pathToFileURL(PREVIEW).href);
    const frame = 1000 / FPS;
    let t = 0;
    for (let i = 0; i < 45; i++) await page.evaluate((time) => window.__frameAt(time), t += frame); // let the preview settle
    if (await page.evaluate(() => document.getElementById('dial').width) !== SIZE) throw Error('the shell canvas is not 480 px');
    await page.click('[data-action="boot"]');
    // A cold boot starts from a black screen, so the logo draws itself from nothing instead of out of the resting eyes
    // (which is how the quick menu's "replay boot" looks).
    await page.evaluate(() => { const forms = pose(performance.now()); materials.forEach((material, i) => material.snap(forms[i])); });
    const start = t, shots = [];
    let loadingAt = -1;
    for (let k = 0; loadingAt < 0 || k < loadingAt + LOOP * (SETTLE_LOOPS + 1) + 1; k++) {
      await page.evaluate((time) => window.__frameAt(time), start + k * frame);
      const shot = await page.evaluate(() => window.__capture());
      if (loadingAt < 0 && shot.mode === 'loading') loadingAt = k;
      shots.push(shot);
      if (k > 400) throw Error('the shell never reached the loading lights');
    }
    const loopStart = loadingAt + LOOP * SETTLE_LOOPS;
    // The loop must close on itself: the frame after its last must equal its first.
    const a = shots[loopStart].pixels, b = shots[loopStart + LOOP].pixels;
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    if (worst > 2) throw Error(`the loading loop does not close (max channel difference ${worst})`);

    fs.rmSync(OUT, { recursive: true, force: true });
    const write = (dir, list) => {
      fs.mkdirSync(path.join(OUT, dir), { recursive: true });
      list.forEach((shot, i) => fs.writeFileSync(path.join(OUT, dir, `${String(i).padStart(4, '0')}.png`), Buffer.from(shot.png, 'base64')));
    };
    write('part0', shots.slice(0, loopStart));
    write('part1', shots.slice(loopStart, loopStart + LOOP));
    // "c": part0 always plays to the end, even if Android finishes booting first; part1 loops until it does.
    fs.writeFileSync(path.join(OUT, 'desc.txt'), `${SIZE} ${SIZE} ${FPS}\nc 1 0 part0\np 0 0 part1\n`);
    console.log(`boot animation: ${loopStart} intro frames (loading from frame ${loadingAt}), ${LOOP} loop frames, loop seam ${worst} → ${OUT}`);
    if (errors.length) { console.error('page errors', errors); process.exitCode = 1; }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
