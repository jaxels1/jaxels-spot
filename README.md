# jaxels for the Echo Spot

jaxels is a voice companion with expressive eyes. This repository holds the Echo Spot (1st gen, "rook") version: a
launcher for LineageOS 18.1 that runs the jaxels brain on the Spot itself, shows the eyes fullscreen, owns the hardware
buttons and updates itself from this repository's releases.

- **Install:** [jaxels-spot/INSTALL.md](jaxels-spot/INSTALL.md)
- **Releases:** each one carries `jaxels-spot.apk` and `jaxels-spot.json` (read by the Spot's updater), the TWRP flash
  zip, the uninstall zip and the third-party notices.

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
