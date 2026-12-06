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

### 8. Two bursts of static after every sentence (0.1.10)
**Seen:** "What's the time?" gave "Let me check the time", static, "It's 12:11 PM", static. Right after each
sentence, two bursts.
**Cause:** a change on Gemini's side. Its voice used to arrive as bare audio samples, which jaxels wraps in a WAV file.
It now arrives as a complete WAV file with a signed C2PA "content credentials" block (Google's tag marking the audio as
AI-made) after the sound. jaxels wrapped that whole file again as if it were sound, so the Spot played Gemini's header
(a click) and the 7.7 KB credentials block (two loud bursts, split by a run of zeros inside it). Found by keeping a
copy of a real clip on the Spot and reading its last second: silence after the last word, then 0.17 s at full scale
that decoded as text: C2PA, Google LLC, a certificate.
**Fix:** jaxels recognises a WAV reply and keeps only its sound (the "data" chunk) and its rate. Bare audio passes
through as before.
**Checked:** the real clip from the Spot comes out clean; `work/verify-voice-batch.mjs` now has a fake Gemini that
answers the new way and requires nothing but the sound to reach the page (fails on the old code).
**Note:** 0.1.9 guessed wrong, keeping the speaker awake through pauses in an answer. That fixed nothing (the static
was in the audio) and could hiss for up to 8 s, so 0.1.10 undoes it.

### 9. The home server's answers took a minute, and read out the time and formatting marks
**Seen:** with the home server answering, every question took about a minute. With the faster `granite4:tiny-h`,
answers ended with "(Local date and time: ...)" and contained `**` marks.
**Cause:** the time was part of the instructions, so they changed every turn and a CPU model re-read all of them
(about 2,000 words with the tool list). Moving the time into the question fixed the speed, but small models copied it
into their answers. They also write markdown even when told not to.
**Fix:** for the home server, the time now comes as a short note of its own just before each question. The
instructions and earlier turns stay exactly the same from turn to turn, so only the new part is read. Markdown marks
are taken out of home answers before they are shown or spoken. The home model is now `granite4:tiny-h`, a mixture of
experts that uses about 1B of its 7B weights per word.
**Result on the home server:** qwen3:8b took about 3.5 s to start answering (15 s for a timer). granite4:tiny-h takes
0.6 to 2.7 s (2.4 s for a timer, set correctly). The first answer after a restart still takes about 50 s. Granite
sometimes gets simple sums wrong.
**Checked:** `work/verify-home-switch.mjs` requires each turn to resend the previous one unchanged, the time as its
own note, and no `**` reaching the page or Kokoro.

### 10. Answers were slow, on Auto and on Local (0.1.11)
**Seen:** answers took many seconds to start; a fun fact about the moon took 16 s on Local.
**Measured on the Spot** (typed questions, time to the first spoken sentence):
- both brains searched the web for general knowledge ("the capital of France", the moon), adding 5 to 12 s;
- the home voice (Kokoro) took about 3 s per sentence, even for four words;
- the home hearing model took 2.2 s for a short request;
- on Auto, Gemini's voice was out of quota, so every answer waited for a failed request and then Kokoro.

**Fix:**
- the instructions now say to answer from knowledge and search only for things that change (news, prices, scores,
  schedules). Home models ignore that, so on Local each question also carries a short "no search needed" note
  unless it mentions something current;
- the home server's voice is Piper (through Speaches, `speaches-ai/piper-en_US-ryan-medium`, about 0.4 s a sentence),
  and on Auto the home server always speaks. Kokoro voice names still work;
- the home hearing model is `Systran/faster-whisper-base.en` (1.1 s);
- the time is given as it is said ("Saturday, December 5, 2026 at 2:35 PM PST"), not as raw clock text, which the
  home model used to read out.

**Result on the Spot:** Local 1.3 to 2.7 s (was 5 to 16 s); Auto 1.1 to 1.6 s (was 3 to 11 s).
**Checked:** `work/verify-home-switch.mjs` (Piper speaks on Auto and Local, a Kokoro name uses Kokoro, Cloud never
goes home); `work/verify-google-search.cjs` checks the new search rule.

### 11. The time came with the wrong time zone (0.1.12)
**Seen:** "What's the time in New York?" gave the right time but "PST": "it's 5:40 PST in New York". Asked for the
local time, jaxels added "Pacific Standard Time".
**Cause:** the clock jaxels gives the model ended in "PST", and models repeat what they are given, even next to another
place's time. Other places' times were worked out by the model itself, and the home model got some wrong (Tokyo was
two hours off).
**Fix:**
- the clock now has no zone at all ("Saturday, December 5, 2026 at 2:41 PM"). Even a bare UTC offset made the home
  model say "Pacific Time, UTC-8", so it is gone too; alarm dates are read as local times instead (a zone the model
  adds to one is ignored, so it cannot move the alarm by hours);
- a new tool, `world_time`, gives the exact time in another place (a time zone name or a city such as "Tokyo"), with
  the weekday and whether it is a day ahead or behind. Its answer holds no zone names, which models read out;
- the instructions say to give the local time with no zone, and to use `world_time` for any other place;
- the live-voice (realtime) mode got the same clock, instead of the raw "GMT-0800 (Pacific Standard Time)".

**Result with the home model:** "It's 2:47 PM right now." New York 5:47 PM, Tokyo 7:47 AM Sunday, London 10:47 PM,
Sydney 9:47 AM Sunday: all right, none with a zone.
**Checked:** `work/verify-time.mjs` (new): no zone in the clock, the right times for other places, alarm dates read as
local.

### 12. A 20 second timer was nearly over before jaxels finished saying it was set (0.1.12)
**Seen:** "Set a 20 second timer": by the end of jaxels' reply, the 20 seconds had passed.
**Cause:** every timer went through the model: about 2 s to decide on the tool call, a second request after it to
say it was done, then a long reply ("Your timer is set for 20 seconds. It will go off soon! Is there anything else
you'd like to set?"), on top of hearing the request.
**Fix:**
- **Quick commands** (`lib/quick.mjs`): clear requests are done by jaxels itself as soon as the words are known, with
  no model: setting a timer ("set a 20 second timer", "pasta timer for 10 minutes", "half an hour", "a minute and a
  half", with "hey jaxels, can you... please" around it), cancelling timers, alarms or reminders, listing them, time
  left on a timer, the time and the date. The reply is short ("Timer set for 20 seconds.", with a nod). When Gemini is
  already answering the recording, that answer is dropped. Anything less clear goes to the model as before;
- **no second request after a model's timer or alarm**: jaxels says "Alarm set for 7:00 AM tomorrow." itself;
- the model hears of a quick change as a short note in the user's voice. Written as its own reply instead, it taught
  the home model to say "Alarm set" without setting one (caught in testing);
- found while testing: the home model sometimes sent an alarm's date together with a wrong number of seconds, and
  the seconds won (an alarm for 6:30 PM went off at 9:21 PM). The date now wins. Asked for its timers, it listed
  cancelled ones: the list it gets now holds only what is still waiting, with the time left as said.

**Result with the home model (typed, so without hearing):** a timer, the time, listing and cancelling: under 10 ms
(was about 2 s plus the second request). An alarm through the model: 2.5 to 3 s, one request.
**Checked:** `work/verify-quick-commands.mjs` (new, fake Gemini): the spoken timer is set from the transcript and
Gemini's start dropped, typed quick commands never reach the model, a model's timer gets one request, quick changes
reach the model only as notes.

### 13. "What is eBay?" took up to 48 s and came back as a paragraph (0.1.13)
**Seen:** questions like "what is eBay" took long, and the answer was a whole paragraph.
**Measured (home model):** "What is eBay?" searched the web first: 47.6 s, then a paragraph. "What is a black hole?"
searched too (70 s with the slower turn after). Without a search, answers started in under a second but ran to a
paragraph ("How do airplanes fly?", 7 s to finish). On the Spot a search went through Gemini's Google Search (about
10 s), and its whole answer was read out.
**Fix:**
- a search for something that does not change is turned down without running: the model gets "no search needed"
  back at once and answers from its own knowledge, with nothing said while it waits. A question about something
  current (news, prices, scores, "latest", "look it up"...) still searches;
- answers are asked to be one or two short sentences, unless you ask for more detail, a list, steps or a story. The
  home model also gets this with each question, as it ignores rules in its instructions;
- a Google Search answer is asked to be short, and only its first two sentences are read out (all of it is shown);
- **searching on the home server**: it can now run SearXNG (port 8888; `setup-proxmox.sh` sets it up). On Auto and
  Local, jaxels searches there (0.38 to 0.44 s measured), with no key and nothing metered; the model sums up the top
  results.
  Without it, or if it fails (then for 5 minutes, or 30 when it is not set up), Gemini's Google Search is used as before. "Check home server" lists
  Search as optional;
- weather: a place is looked up once, and a forecast is reused for 10 minutes.

**Result with the home model:** "What is eBay?" 2.0 s, one sentence (was 47.6 s). A black hole 2.8 s, Lincoln
2.9 s, airplanes 2.3 s; a story still gets a few sentences.
**Checked:** `work/verify-home-search.mjs` (new, fakes): a current question searches on SearXNG and never asks Gemini,
"what is eBay" never searches and says nothing while waiting, the short-answer hint (not for a story), and without
SearXNG Google Search answers with two sentences read out and the next search skips the home server.

### 14. A search on the Spot spun for 30 s and found no answer (0.1.13)
**Seen:** "Who won the NorCal CCS football championships?" spun for about 10 s, said "let me look that up", spun for
20 s more, then said only that the Central Coast Section has many champions.
**Found:** the home model re-read all of its instructions (2,451 tokens) whenever its one saved conversation had been
replaced (here by a test of mine running at the same time), and the search results were then read the same slow way.
**Fix:**
- the home model gets shorter instructions: no face-animation tools, short rules for its face cues, a short search
  rule (2,451 → 1,214 tokens). Reading them once takes 9.9 s on the home server;
- search results reach the model as the site name and a short snippet, not long web addresses;
- an answer from the home model stops after 600 tokens, so a runaway answer cannot hold a turn up;
- if the results do not answer the question, the model says in one sentence that it could not find it.

**Result on the Spot:** "Let me look that up" at 2.3 s, the answer (the winner and the score) at 8.2 s. The first
question after an update or restart: 12.7 s.

### 15. The home server froze (5 December)
**Seen:** after search was added, nothing on the home server answered, not even its Proxmox page; it had to be
switched off.
**Found:** the jaxels container was allowed 12 GB and 2 GB of swap on a 16 GB machine that also runs another container
(8 GB allowed). Ollama could keep up to three models in memory, and Kokoro took 1.7 GB. When the memory filled, the
host swapped to its hard disk and stopped answering.
**Fix:** `home-server/fix-memory.sh` (run once in the Proxmox host's Shell): Ollama keeps one model and answers one
question at a time, Kokoro is stopped, the container is limited to 7 GB with 512 MB of swap, gets first call on the
CPU and starts first. `setup-proxmox.sh` and `compose.yaml` now do the same for a new container (Kokoro only when
asked for).
**Measured:** the jaxels container 5,647 MB in use → 4,613 MB; free on the host 6.1 GB → 7.1 GB; swap unused. The model
takes 4.5 GB in memory and 34.9 s to load from the hard disk.

## Found, not fixed in jaxels (outside it)

- **The router blocks the Spot.** Every plain web request from the Spot gets the router's "paused" block page, and
  secure requests time out. Until the Spot is unpaused in the router's app, Gemini cannot work on it. It also blocks
  NTP for the Spot.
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
- `pc-simulator/lib/quick.mjs` (new): quick commands and confirmations (12).
- `pc-simulator/lib/tools.mjs`: world_time, the clock, alarm dates as local times (11); alarm date over seconds, the timer list (12).
- `pc-simulator/server.mjs`, `pc-simulator/lib/realtime.mjs`: the clock and time rule (11); quick commands in the turn (12).
- `work/verify-time.mjs`, `work/verify-quick-commands.mjs` (new checks).
- `pc-simulator/server.mjs`, `pc-simulator/lib/tools.mjs`: needless searches turned down, short answers, search notes
  (13); shorter instructions for the home model (14).
- `pc-simulator/lib/home-server.mjs`, `lib/state.mjs`, `public/index.html`, `public/companion.mjs`: home search (13).
- `pc-simulator/lib/providers.mjs`: short Google Search answers (13), the 600-token cap (14).
- `jaxels-spot/home-server/`: SearXNG in `setup-proxmox.sh` and `compose.yaml`, `add-search.sh` (new) (13); memory
  limits and `fix-memory.sh` (new) (15).
- `jaxels-spot/SPEED.md` (new): every speed measure, with measured times before and after.
- `work/verify-home-search.mjs` (new check).
