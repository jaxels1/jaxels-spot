# jaxels 0.1.8: bugs found and fixed (5 December 2026)

Found on the Echo Spot and in the simulator, fixed in 0.1.8. Each fix was checked on the Spot itself (installed over
USB) and/or by a silent automated check (headless Chrome, fake devices, nothing spoken, no camera or microphone).

## Fixed

### 1. Boot stopped at Android's lock screen
**Seen:** after a restart, the Spot showed Android's swipe-up lock screen before jaxels.
**Cause:** jaxels' home screen did not ask Android to skip the lock screen, and the Spot had the swipe lock turned on.
**Fix:** the home screen now shows over the lock screen and dismisses it (it has no PIN, so nothing is weakened), and
the swipe lock is turned off on the Spot.
**Checked:** lock screen turned back on, Spot restarted: jaxels came up in front, lock screen dismissed by itself.

### 2. Holding a swipe down squashed the left eye into upright slivers
**Seen:** pull the quick menu down part way and hold: the eyes collapsed into thin, upright lines, the left one folded
over itself.
**Cause:** during the drag, each eye's outline is blended point by point into the shield's arc. The left arc ran the
opposite way round from the eye (bottom-first instead of top-first), so halfway through the left eye turned inside
out. The centre line the eyes are drawn along was also lost during the drag, leaving a vertical line.
**Fix:** both arcs now run the same way as the eyes, and the drag blends the centre line too. Both eyes bend
smoothly and symmetrically into the arcs at any depth.
**Checked:** `work/verify-menu-drag.cjs` holds the swipe at 20%, 50% and 75% and requires the two eyes to stay
mirror images; it fails on the old code.

### 3. The swipe down was laggy
**Seen:** the pull-down felt sluggish on the Spot.
**Measured on the Spot:** 60 fps at rest, but during the swipe a median of 30 fps with hitches up to 67 ms.
**Causes (each measured by switching it off on the Spot):**
- a large blurred shadow drawn as the glow around the shield's background;
- blurred shadows on the shield's arcs (two blurred strokes cost the open menu a quarter of its frames);
- the eyes' own blurred glow while they turn into the arcs;
- the six menu tiles being restyled every frame while still invisible.

The Spot draws its canvas in software (Mali-T720), where canvas blur is very slow.
**Fix:** the shield glow and line glows are now drawn as two faint, wider strokes (the same look, little cost); the
eyes' glow tucks in during the first 18% of the pull; the tiles stay out of the page until they start to fade in.
**Result on the Spot:** the median swipe frame went from 33 ms to 17 ms (60 fps); average 32 ms to 23 ms.

### 4. The quick menu showed wrong levels during the first swipe
**Seen:** the first time the menu was pulled down, both sliders showed full (their icons vanished, white on white)
and the camera toggle showed the wrong state; they jumped to the real values only after letting go.
**Cause:** the controls were brought up to date only when the menu finished opening.
**Fix:** they are brought up to date the moment they start to show during the swipe.
**Checked:** `work/verify-menu-drag.cjs` (fails on the old code).

### 5. The clock was wrong after the Spot was unplugged
**Seen:** the sleep clock showed 8:46 PM, 8 November 2025, in the morning.
**Cause:** the Spot has no clock battery, so unplugged it forgets the date. Android sets it again over NTP, but the
network's router blocks NTP (every time server tried timed out, including the router itself), and after failing,
Android waits a whole day before trying again. With the date that far off, secure connections can fail too
(certificates look not yet valid), so Gemini would stop working as well.
**Fix:** a new clock check in the launcher (`Clock.java`) runs whenever the Wi-Fi comes up. It reads the time from
Google's connectivity check, and only trusts Google's real reply: a router's block page once claimed it was 1970. If
the clock is off:
- after the next flash of the jaxels zip (it now whitelists the set-time permission), jaxels sets it directly;
- until then, if a home server is set, Android's time server becomes the home server, which now runs one
  (`setup-proxmox.sh` installs chrony in the "spot" container).

**Checked on the Spot:** clock set back to November 2025, Wi-Fi cycled: the check spotted it, ignored the router's
1970 page, and changed nothing it could not trust. The clock was then set right by hand.

### 6. A reinstalled test build kept running the previous build's page
**Seen:** after installing a new build with the same version number, the Spot still served the old eyes and page.
**Cause:** the brain's files were unpacked once per version number.
**Fix:** they are unpacked once per installed APK (version number plus install time).

### 7. Danger caught in the new clock code before release
The first version of the clock check believed the router's block page and would have set the clock to 1970 once it had
the set-time permission. It now accepts only an empty 204 reply with a date between November 2026 and 20 years
later.

### 8. A burst of static in the middle of an answer (0.1.9)
**Seen:** "What's the time?" gave "Let me check the time", then loud static, then "It's 12:11 PM".
**Cause:** to stop the Spot's amplifier hissing, jaxels puts its audio output to sleep 1.5 s after the last sound. Looking
the time up took longer than that, so the output slept between the two sentences, and switching the amplifier back
on for the second one made the static. The clips themselves were clean.
**Fix:** during an answer, the output stays awake through pauses (up to 8 s of silence), then sleeps 1.5 s after the
answer is done. An answer that never finishes still lets it sleep after 8 s, so it cannot be left hissing.
**Checked:** `work/verify-audio-awake.cjs` (fails on the old code); `work/verify-spot-mode.cjs` still requires the audio
to sleep when idle.

## Found, not fixed in jaxels (outside it)

- **The router blocks the Spot.** Every plain web request from the Spot gets the router's "paused" block page, and
  secure requests time out. Until the Spot is unpaused in the router's app, Gemini cannot work on it. It also blocks
  NTP for the Spot.
- **The home server container does not exist yet.** `setup-proxmox.sh` must be run once in the Proxmox host's Shell
  (it needs the internet). Then enter the address it prints in jaxels' settings, under Connections, Home server.
- **The Spot's WebView uses a lot of CPU just drawing the eyes** (about one core at rest). Worth a later pass:
  skip redrawing when nothing moves (the open menu, a settled ring).

## Files changed

- `pc-simulator/public/shell-motion.mjs`: arcs and drag blend (2), glows (3).
- `pc-simulator/public/app.mjs`: tiles out of the page until they show (3), controls up to date during the swipe (4).
- `jaxels-spot/launcher/AndroidManifest.xml`, `HomeActivity.java`: lock screen (1); set-time permission (5).
- `jaxels-spot/launcher/java/com/jaxels/spot/Clock.java` (new), `BrainService.java`: clock check (5), unpacking (6).
- `jaxels-spot/tools/make_flash_zip.py`: whitelist the set-time permission (5).
- `jaxels-spot/home-server/setup-proxmox.sh`: time server for the Spot (5).
- `work/verify-menu-drag.cjs` (new check).
