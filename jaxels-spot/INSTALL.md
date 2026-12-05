# Installing jaxels on an Echo Spot (1st gen, 2017, "rook")

jaxels is installed on top of LineageOS 18.1 (Android 11). After that the Spot boots straight into jaxels and
updates itself from this repository's GitHub releases, so you only do this once.

**Risk.** Unlocking can brick the Spot if it loses power or a step goes wrong. Keep it plugged in the whole time, use a
data-capable micro-USB cable, and follow the unlock thread exactly. Amazon's Alexa software is erased.

## What you need

- The Spot, its power adapter, a micro-USB data cable (the port is on the back)
- A PC with [Android platform-tools](https://developer.android.com/tools/releases/platform-tools) (adb, fastboot)
- From this repo's latest release: `jaxels-spot-flash-<version>.zip` (and keep `jaxels-spot-uninstall.zip`)

## 1. Unlock and install TWRP

Follow the unlock thread: [Unlock / Root / TWRP / Unbrick Amazon Echo Spot 2017 (rook)](https://xdaforums.com/t/unlock-root-twrp-unbrick-amazon-echo-spot-2017-rook.4754878/),
which uses R0rt1z2's [amonet](https://github.com/R0rt1z2/amonet) exploit and
[TWRP for rook](https://github.com/R0rt1z2/twrp_device_amazon_rook).

- Check the Fire OS version first (Alexa app or the Spot's settings). The thread lists which versions the exploit
  supports (when this was written: 5.5.6.9, 5.5.5.2 and 5.5.3.4). Do not let the Spot update itself before you start:
  keep it off Wi-Fi.
- The thread covers Windows drivers; it works from Windows.
- When it is done you can boot into TWRP (3.7).

## 2. Flash LineageOS 18.1

From [LineageOS 18.1 for the Amazon Echo Spot 2017](https://xdaforums.com/t/rom-unofficial-11-rook-lineageos-18-1-for-the-amazon-echo-spot-2017.4762459/)
(unofficial, by bengris32), download the latest build. In TWRP:

1. **Wipe > Format Data** (type `yes`), then **Wipe > Advanced Wipe**: Dalvik/ART cache, Cache, System.
2. **Install** the LineageOS zip.
3. **Do not reboot yet.**

## 3. Flash jaxels

Still in TWRP, **Install** `jaxels-spot-flash-<version>.zip`. It adds to LineageOS:

- the jaxels launcher as a privileged system app (it runs the jaxels brain on the Spot itself),
- the jaxels boot animation,
- the button map: **mute tap** = mic mute, **mute hold 3 s** = jaxels' power menu (sleep screen, restart, power off).
  Volume up/down change the real volume and show it in the eyes.

It backs up everything it replaces. Then **Reboot > System**. The first boot takes a few minutes; the jaxels logo and
loading lights play, then the eyes open.

Quick settings (swipe down on the eyes) work like a phone's control center: Wi-Fi, mic mute, camera privacy and
night mode toggles, sliders for brightness and volume, Settings (the QR for your phone) and Power.

## 4. First boot setup

1. On the Spot: connect to Wi-Fi. Swipe down on the eyes to open quick settings, then tap the Wi-Fi button (top left).
2. Quick settings > **Settings** shows a QR code, the Spot's address and a pairing code. Scan it with your
   phone (same Wi-Fi): the phone is paired and opens jaxels' full settings page (Gemini key and the rest). Only paired
   browsers can open it; a PC browser can pair too by opening the address and typing the code.
3. Optional, from the PC (USB debugging on: Android Settings > About > tap Build number 7 times > System > Developer
   options > USB debugging), run the checks. They make jaxels the home app if Android did not, grant the microphone
   and camera, and report the brain, Wi-Fi address and buttons:

   ```powershell
   powershell -ExecutionPolicy Bypass -File installer\setup.ps1 -Buttons
   ```

## Updates

The Spot checks the latest GitHub release every 6 hours (and soon after each boot). A newer version is downloaded,
checked (checksum, same signing key, no new permissions) and installed silently, then jaxels restarts. No reflashing.
A release that needs a new system permission says so and needs the new flash zip once.

## Uninstall

In TWRP, install `jaxels-spot-uninstall.zip`: LineageOS gets its own launcher, boot animation and power button back.
Reflashing LineageOS (step 2) also removes jaxels.

## Known limits

- Bluetooth does not work in this LineageOS build.
- If the speaker is silent, run `setup.ps1` with Rooted debugging on and report the `Ext_Speaker_Amp_Switch` value.
- Android's own Settings screens (Wi-Fi) are reachable from jaxels' quick settings; Home returns to jaxels.
