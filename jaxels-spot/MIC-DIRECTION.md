# Looking at the person talking: design

Status: design, Dec 6 2026. Nothing here is built yet.

## What it should do

When someone says "computer", the eyes turn toward them. While they keep talking, the eyes keep following them. When jaxels
hears nothing and stops listening, the eyes go back to their normal idle movement.

Only left and right. The mics sit flat on the top of the Spot, so they say very little about up and down.

## What was measured (Dec 6 2026)

- **Android's mic is mono only.** The Spot's audio driver (`audio.primary_amazon.mt8163.so`) turns every stereo request into
  mono: its log says `checkOpenStreamChannels(), wrong channels 0xc, use 0x10 instead`. Asking for stereo from the app
  (three mic sources) or from the WebView gave identical left and right channels.
- **No camera.** Android sees 0 cameras on this LineageOS build. The kernel has the MediaTek camera drivers, but the camera
  software on top of them is missing.
- **The raw mics are separate.** ALSA card 0, device 22 (`TLV320AIC3101 Capture`) gives 6 channels, S24_3LE, 16 to 48 kHz.
  Channels 0 to 3 are 4 separate mics, and channels 4 and 5 are silent. This was read as root with a small tinyalsa tool.
- **They tell direction.** The Spot was turned to 3 positions while the user talked, recorded at 16 kHz. Each position gave
  its own steady timing pattern between the mics (best match 0.7 to 0.9, wobble about ±0.15 samples). Between the two
  quarter turns, the mic 1 / mic 3 pair went from +1.0 to −0.9 samples.
- **Only one reader at a time.** The audio driver holds device 22 whenever anything records (the wake word does all the
  time). While it does, opening the device fails with "Resource busy". The `TDM_Debug_Record` device (pcm12) gives I/O
  errors.
- **Permissions.** `/dev/snd/*` belongs to `system:audio` (mode 0660). jaxels cannot open it as an app.
- **SELinux is Permissive** on this build, so a new system service needs no SELinux policy.

## Design

### Overview

```
4 mics ──> device 22 ──> jaxels-mics (helper, root, started by init)
                              │  mono voice stream (16 kHz) + direction
                              ▼
                   one local socket, jaxels only
                              ▼
            launcher (MicFeed.java) ─┬─> WakeWord (instead of AudioRecord)
                                     ├─> page: listening audio (instead of getUserMedia)
                                     ├─> PcMic, microphone mode (instead of AudioRecord)
                                     └─> page: direction -> eyes
```

Device 22 has only one reader: the helper. Everything jaxels hears comes from the helper. If the helper isn't there (not
flashed, crashed, or an older install), jaxels uses Android's mic exactly as today.

### 1. The helper: `jaxels-mics`

- **What it is:** a small C program built with Zig for 32-bit ARM, using tinyalsa (BSD licence) to read the mics. It ships
  inside the APK as `lib/armeabi-v7a/libjaxelsmics.so`, so app updates from GitHub update it too. Only the start script
  needs the flash.
- **When it reads the mics:** it opens device 22 only while jaxels is connected, and closes it the moment jaxels
  disconnects. That leaves Android's mic free whenever jaxels isn't using the helper: crashes, updates and the fallback all
  keep working.
- **Who can connect:** it listens on the abstract local socket `@jaxels-mics` and accepts only the jaxels app. It checks
  the peer's uid (SO_PEERCRED) against `com.jaxels.spot` in `/data/system/packages.list`. Nothing else on the Spot can
  listen to the mics through it.
- **What it reads:** 4 mics at 48 kHz, S24_3LE. 48 kHz times the arrival differences 3 times finer than 16 kHz: one sample
  is about 7 mm of sound instead of about 21 mm.
- **What it sends, as framed messages:**
  - `A`: voice audio, 16 kHz mono 16-bit, 20 ms per message. This is the mix jaxels uses for the wake word, listening and
    microphone mode: the 4 mics added together, with gain to match the level of Android's mic today (measured, see step 2
    of the plan).
  - `D`: direction every 100 ms. It contains the angle (−180 to 180°, 0 = straight in front of the screen), how sure it is
    (0 to 1), the voice level, and whether the frame is speech. For speech it also gives the angle over the last
    1.5 s, so the direction of the wake word itself is known at the moment it is detected.
- **How it finds the direction:** SRP-PHAT over the 6 mic pairs. For each 32 ms block it whitens the cross-spectra of the
  pairs, then for each angle on a 5° grid adds up the matches at the delays that angle would cause. The best angle wins.
  Only blocks louder than the noise floor count. Those delays come from the mic positions, found by the calibration in
  step 3 of the plan. This is a standard method, written from scratch here; no code is copied.
- **Starting it:** an init service added by the TWRP installer.

  ```
  # /system/etc/init/jaxels-mics.rc
  service jaxels_mics /system/bin/sh /system/etc/jaxels/mics.sh
      class main
      user root
      group audio
      seclabel u:r:su:s0
      disabled
  on property:sys.boot_completed=1
      start jaxels_mics
  ```

  `mics.sh` finds `lib/arm/libjaxelsmics.so` inside the installed `com.jaxels.spot` folder under `/data/app/`, checks that
  the file belongs to the system, and runs it. When an app update replaces that folder, the old helper sees its file gone,
  exits, and init starts it again from the new path.
- **Uninstall:** the uninstall zip removes the `.rc` file and the script, so the Spot is back to stock.

### 2. Launcher: `MicFeed.java`

- Connects to `@jaxels-mics`. If it can't connect, `available()` is false and nothing changes from today.
- One reader thread passes the audio out to whoever asked for it:
  - `WakeWord`: reads 16 kHz mono from MicFeed instead of opening an `AudioRecord`. Detector input stays the same.
  - `PcMic` (microphone mode): uses MicFeed audio when available.
  - The page, while it listens: 20 ms chunks are sent as `jaxels-spot` events, the same channel the page already gets
    events on, with base64 Int16 data.
- Direction goes to the page as `{type:'voice-direction', angle, sure, speech, recent}`. It is sent only while the page
  has asked for it (from the wake word until listening ends), at most 10 a second.
- New bridge calls: `micFeed()` (whether the helper is on), `micFeedListen(on)` (start or stop audio to the page), and
  `voiceDirection(on)`.

### 3. Page

- **Listening audio (`audio.mjs`):** when `JaxelsSpot.micFeed()` is true, `startMic()` takes chunks from the `jaxels-spot`
  events instead of `getUserMedia`. They go to `onChunk` in the same 1280-sample Int16 shape the worklet makes now, so
  endpoint detection, `onMic` and the follow-up window don't change.
- **Eyes (`shell-motion.mjs`):** a new attention kind, `voice`, beside the existing `typing`, `pointer` and `question`.
  - **When the wake word fires:** start `voice` attention, using the helper's angle for the wake word if it was sure
    enough.
  - **Angle to gaze:** gaze x = sin(angle) × 26, the existing side range, so 90° looks fully to that side. Behind the Spot
    (|angle| > 120°) uses the nearer side at full reach. y stays near 0, plus the usual small fixation jitter so it doesn't
    look frozen.
  - **While talking:** follow new angles only from speech frames that are sure enough, eased with the existing motion
    smoothing (no jumps). Small changes under 10° are ignored so the eyes don't twitch.
  - **Silence:** hold the last direction.
  - **Listening ends** (capture finished, nothing heard, or the follow-up window closes): end `voice` attention. The eyes
    ease back into normal idle fixations, as `pointer` attention does when it ends.
  - **Uncertain direction:** if the angle is never sure enough, the eyes look straight out, as today.
- **PC simulator:** no change. There is no helper, so `micFeed()` doesn't exist and everything stays as it is.

### 4. What we lose, and how it is handled

- **The WebView's echo cancellation, noise suppression and auto-gain** (`getUserMedia` uses all three today) don't apply to
  helper audio.
  - Music is already turned down to 10% while jaxels listens, and jaxels doesn't speak while it listens.
  - The helper applies a fixed gain matched to today's level. It can steer the 4 mics toward the talker (delay-and-sum) once
    the direction is known, which lifts the voice over room noise.
  - Channels 4 and 5 may be the speaker's echo reference once routed. That needs a look at the mixer controls (tinymix).
    If it works, real echo cancellation becomes possible later.
  - Measured before and after: wake word hits and misses, and Whisper transcripts on the same test phrases.
- **Android's mic for other apps** while jaxels is running. On the Spot only jaxels records, so nothing else is affected.

## Plan

1. **Prototype without flashing.** Turn on Rooted debugging (ask first), run the helper by hand, and turn the wake word off
   during the tests. Check that device 22 opens at 48 kHz and that the helper's direction output and audio come through.
2. **Level match** (mic recording, ask first). Record the same speech through Android's mic and through the helper mix,
   then set the helper gain from the measured difference.
3. **Calibration** (mic recording, ask first). The user turns the Spot through 8 positions, 45° apart, talking at each.
   Fit the 4 mic positions to the measured delays (least squares). The positions go into the helper as constants, and
   the test then checks that each position's angle comes back right.
4. **Launcher and page.** MicFeed, the WakeWord, PcMic and page changes, and the `voice` attention. PC checks with a fake
   helper socket: audio chunks reach `onChunk`, and direction moves the gaze only while listening and lets it go after.
   On the Spot, the helper is run by hand.
5. **Installer.** Add `jaxels-mics.rc` and `mics.sh` to the TWRP zip and the uninstall zip, and extend
   `tools/test_installer.sh`. The user flashes it in TWRP; nothing else on the system changes.
6. **Measure on the Spot:** wake word hits and misses, Whisper on test phrases, the helper's CPU use, the delay between
   speech and the eyes moving, and the direction error at the 8 calibration positions. Then turn Rooted debugging off.

## Open questions

- **Raw access can silence the speaker.** After the Dec 6 raw tests (device 22 reads plus a failed open of pcm12
  `TDM_Debug_Record`), the Spot made no sound at all until it was restarted. Android was still sending sound to the speaker,
  so the amplifier path was stuck. Don't open pcm12. In step 1, check that sound still plays after the helper opens and
  closes device 22.
- Whether the driver behaves well when device 22 is busy and something calls `AudioRecord` anyway (it should fail cleanly;
  checked in step 1).
- Whether 48 kHz works on device 22 with 4 channels read as 6 (the driver lists 16 to 48 kHz, 6 channels).
- Whether channels 4 and 5 can carry the speaker reference.
- How the eyes should react to a voice from behind the Spot. The proposal: look as far to that side as they go.
