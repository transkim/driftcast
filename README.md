# Driftcast

Show your Android phone's or Windows PC's screen and sound on a TV, a laptop or another phone, over the same Wi-Fi.

| Route | On the sender | On the other screen |
| --- | --- | --- |
| Phone to TV | Driftcast app | Driftcast app on Android TV / Google TV (opens straight into Receive) |
| Phone to laptop | Driftcast app | **Driftcast** for Windows, **Receive** tab |
| Phone to phone | Driftcast app | Driftcast app, tap **Receive here** |
| Windows PC to TV | **Driftcast** for Windows, **Cast this PC** tab | Driftcast app on Android TV / Google TV |
| PC to PC / PC to phone | **Cast this PC** tab | Driftcast on the other PC, or **Receive here** on a phone |

## Cast a Windows PC to a TV

1. Open Driftcast on the TV (it waits on **Receive**, and stays ready in the background after that).
2. On the PC, open **Driftcast** and choose **Cast this PC**.
3. Pick what to show (a whole screen or one window), then click the TV's name. If the TV isn't listed, type the address shown on the TV.
4. Press **Allow** on the TV. Minimize Driftcast on the PC; casting keeps going.

Options: **Sharp 1080p** or **Smooth 720p**, and **Sound plays on** the TV (the PC goes quiet), both, or this PC only (picture only).
The PC encodes with its own H.264 encoder (graphics card when it has one) at 30 fps.

TVs without Driftcast: Windows can mirror to Miracast TVs by itself (**Windows + K**), and Chrome or Edge can cast to Chromecast / Google TV from their **Cast…** menu.

## How to use

1. On the screen you want to watch on, open Driftcast (on Windows, the **Receive** tab). It shows its name, for example "Living room TV".
2. On your phone, open Driftcast and tap **Cast my screen**.
3. Tap the screen's name and accept Android's "start recording or casting" prompt.
4. On the TV or laptop, press **Allow** (or **Always allow** to skip this next time).

Stop from the phone's notification, the phone app, or the Stop button on the receiver (TV remote: press OK to show it, or Back).

## Getting the apps

Every push builds both apps on GitHub Actions. Open the latest green run under **Actions** and download:

- `Driftcast-Android-apk`: one APK for phones, tablets and Android TV. On a TV, install it with a USB stick and a file manager, or with "Send files to TV" / `adb install`.
- `Driftcast-Windows-installer`: run it once. It adds a Windows Firewall rule so phones can reach the laptop and the laptop can find TVs.
- `Driftcast-Windows-portable`: the same app as a zip, no install. Windows asks once to allow it through the firewall: say yes.

## Good to know

- A TV stays ready in the background once Driftcast has been opened on it (and again after a restart). When a phone casts, the TV wakes up and shows the Allow prompt by itself. Turn this off from the "Driftcast is ready to receive" notification.

- **Sound plays on**: pick **TV / laptop** (the phone goes quiet), **Both**, or **This phone** (only the picture is sent, handy with earphones). You can switch while casting. Receivers also have a **Mute** button.
- Sound needs Android 10 or later on the sending phone. Apps that block screen recording (Netflix-style DRM, some banking apps) show black or are silent by design.
- Both devices must be on the same Wi-Fi, and the router must let devices see each other (guest networks often block this). If the phone can't find a screen, use **Enter an address instead** with the address shown on the receiver.
- Quality: **Smooth 720p** (about 5 Mbit/s) or **Sharp 1080p** (about 8 Mbit/s), both up to 60 fps.

## How it works

- Receivers broadcast a small JSON beacon on UDP 47901 every second. The phone lists what it hears.
- The phone connects on TCP 47900, says hello, and the receiver answers Allow or Deny.
- Video: Android `MediaProjection` into the phone's hardware H.264 encoder (`MediaCodec`). Rotating the phone rebuilds the encoder at the new size.
- Sound: Android 10 `AudioPlaybackCapture`, sent as 48 kHz stereo PCM.
- Android receivers decode with `MediaCodec` onto a `SurfaceView` and play sound with `AudioTrack`. The Windows receiver (Electron) decodes with WebCodecs and plays with Web Audio.
- Windows sender: `getDisplayMedia` (screen or window, plus Windows loopback sound) into a WebCodecs H.264 encoder (Constrained Baseline, Annex B), sound through an AudioWorklet as 48 kHz stereo PCM. Same protocol as the phone, with `"kind":"pc"` in the hello.
- Packets: 1 byte type, 4 byte length, 8 byte timestamp, data. See `android/app/src/main/java/app/driftcast/Proto.java` and `windows/src/protocol.js`.

## Project layout

```
android/   Android app (Java, no extra libraries): sender, receiver, TV launcher entry
windows/   Windows app (Electron): Receive + Cast this PC
  tools/fake-phone.js   pretends to be a phone and streams a test pattern + tone
  tools/fake-tv.js      pretends to be a TV, checks the PC's stream and saves it as .h264
  tools/e2e.js          launches the app, casts a fake phone to it, saves screenshots
  tools/e2e-cast.js     casts the PC to the fake TV
  tools/e2e-pc2pc.js    one copy of the app casts to another
branding/  logo source
```

Develop the Windows app with `cd windows && npm install && npm start`. Test without a phone: `node tools/fake-phone.js 10` while the receiver is open.

![Allow prompt](docs/receiver-allow.png)
![Watching](docs/receiver-watching.png)
