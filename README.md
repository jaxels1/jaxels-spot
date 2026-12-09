# jaxels for the Echo Spot

jaxels is a voice companion with expressive eyes. This repository holds the Echo Spot (1st gen, "rook") version: a
launcher for LineageOS 18.1 that runs the jaxels brain on the Spot itself, shows the eyes fullscreen, owns the hardware
buttons and updates itself from this repository's releases.

- **Install:** [jaxels-spot/INSTALL.md](jaxels-spot/INSTALL.md)
- **Releases:** each one carries `jaxels-spot.apk` and `jaxels-spot.json` (read by the Spot's updater), the TWRP flash
  zip, the uninstall zip and the third-party notices.

**Status: beta.** Every release before v1.0.0 is a beta. The current one is v0.2.0 (beta).

## Features

- **Its own assistant:** cloud AI or your own home server (Local mode), with web search. It works with or without Home Assistant. Quick requests (timers, volume, music, time) are answered with no AI at all.
- **Live eyes** that react while it listens and talks.
- **Wake words:** 12 included (Hey Computer, Computer, Alexa, Jarvis, Hey Nabu, Okay Nabu, OK Computer, Hey Friday, Hey House, Wheatley, GLaDOS, Marvin). Two can listen at once, and the second can use the other assistant (home server or cloud).
- **Routines taught by voice:** "When I say movie time, set the volume to 3 and play ocean sounds." Then say "movie time". Routines can also be listed and forgotten by voice.
- **Morning briefing:** stop an alarm or say "good morning" to hear the time, weather, today's calendar and your next alarm.
- **Sleep sounds:** 12 kinds made on the device as they play, so they never loop (rain, ocean, wind, stream, fire, crickets, fan, cabin roof, thunderstorm, white, pink and brown noise). Two can play at once. There is also a sleep timer for music ("stop the music in 30 minutes").
- **Baby monitor:** a paired phone listens to the room live. It is off until you turn it on, and the Spot shows when someone is listening.
- **Alarms and timers:** ramping alarms, snooze by voice, repeating alarms, your own sounds and a set loudness.
- **Night:** a night clock in 4 styles (sleeping eyes, deep red, tonight's moon, hands) with automatic brightness from the light sensor, and light before an alarm.
- **Screens:** swipe for the weather, a rain map, your calendar and your home by room. Also a music player with lyrics, and cameras by voice.
- **Music:** YouTube Music (home server), internet radio and podcasts by voice. Spotify Connect, AirPlay, DLNA and casting from Home Assistant.
- **Home Assistant:** the Spot shows up by itself over MQTT, with 14 entities (volume, night screen, announce, next alarm, now playing, firmware updates…). Assist and cameras work too.
- **Languages:** it hears you and answers in your language.
- **Updates:** signed releases install themselves from GitHub or from Home Assistant's update card.

## Roadmap

- Translated screens and settings
- Echo cancellation, so it hears you over its own music
- Acting as a Bluetooth speaker
- Calls (SIP) and an intercom between devices
- Photos behind the clock
- "Stop" with no wake word while something rings or plays
- Deeper Home Assistant support (to-do lists, replies on other speakers)
- v1.0.0: the first stable release

## Layout

| Path | What it is |
| --- | --- |
| `pc-simulator/` | The jaxels brain (Node.js server, `server.mjs` + `lib/`) and its page (`public/`). Runs on a PC as a simulator and on the Spot as is. |
| `jaxels-spot/launcher/` | The Android launcher (Java, no Gradle): home screen, Node service, buttons, loading lights, updater. |
| `jaxels-spot/installer/` | The TWRP installer script, the update-survival script and the first-boot `setup.ps1`. |
| `jaxels-spot/tools/` | Build tools: Node runtime, APK, boot animation, flash zips, installer test. |
| `jaxels-os-motion-preview.html` | Standalone shell preview; the boot animation is rendered from it. |

## Building a release

Needs Python 3, Node.js 24, a JDK 17+, the Android SDK (`platforms;android-30`, build-tools) and Chrome.

```sh
py -3 -I jaxels-spot/tools/node_runtime.py fetch <debs-dir>            # once: Termux Node.js for 32-bit ARM
py -3 -I jaxels-spot/tools/node_runtime.py build <debs-dir> <runtime-dir>
node jaxels-spot/tools/render_bootanimation.cjs                         # boot animation and loading frames
py -3 -I jaxels-spot/tools/build_apk.py --runtime <runtime-dir>         # signed APK + jaxels-spot.json
py -3 -I jaxels-spot/tools/make_flash_zip.py                            # TWRP flash and uninstall zips
sh jaxels-spot/tools/test_installer.sh                                  # installer against fake system trees
```

Raise `versionCode` in `jaxels-spot/version.json` for every release; the Spot ignores releases that are not newer.
Releases must be signed with the same key as the Spot's first install; the key is kept outside this repository.

## License

No license is granted: all rights reserved. The Node.js runtime and the libraries bundled in the APK keep their own
licenses; see `THIRD_PARTY_NOTICES.txt` in each release (also inside the APK's assets).
