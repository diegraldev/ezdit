# Recorder setup: system audio and the floating HUD

The recorder (`src/recorder`) is intentionally honest about what the browser can capture. This page
covers the two platform limits that need setup: desktop audio and tiled compositors.

## System audio

`getDisplayMedia` returns audio only where the OS and browser agree to it:

| Browser / platform       | Tab audio | Full-screen audio | Window audio |
| ------------------------ | --------- | ----------------- | ------------ |
| Chromium, Windows        | yes       | yes               | yes          |
| Chromium, ChromeOS       | yes       | yes               | yes          |
| Chromium, Linux          | yes       | no                | no           |
| Chromium, macOS          | yes       | no                | no           |
| Firefox / Safari desktop | no        | no                | no           |

The picker may return a video-only stream even when the request asks for audio. ezdit always checks
the returned tracks and never assumes sound was captured.

### What ezdit does

1. Asks `getDisplayMedia` for audio with speech processing disabled (`echoCancellation`,
   `noiseSuppression` and `autoGainControl` off) and `systemAudio: "include"`.
2. Reads `videoTrack.getSettings().displaySurface`. If the pick is a tab and no audio arrived, it
   asks for **Share tab audio**.
3. If a screen or window returned no audio, it looks for a monitor/loopback input
   (`Monitor of …`, `*.monitor`, BlackHole, Stereo Mix, VB-Cable, …):
   - a source picked in **Recording → System audio source** wins;
   - otherwise the first loopback input is used automatically and the switch is reported;
   - otherwise recording continues without system audio and the exact platform limit is shown
     before the countdown and in the take warnings.
4. A system-audio track that ends during the take produces a warning without stopping the video.

The HUD shows a small `!` marker when system audio is missing or stopped.

### Linux loopback (PulseAudio / PipeWire)

Most desktops already expose a monitor source. Check:

```bash
pactl list short sources | grep monitor
```

If Chrome does not list it, create a dedicated loopback input once:

```bash
pactl load-module module-remap-source \
  master="$(pactl get-default-sink).monitor" \
  source_name=ezdit_system \
  source_properties=device.description=ezdit-system
```

Reload ezdit, keep **System audio** on, and pick **ezdit-system** under **System audio source**.
Grant microphone permission once if the device list is still empty. On PipeWire the same command
works through the PulseAudio compatibility layer; `pw-loopback` is an alternative if `pactl` is not
installed.

Chromium also has an experimental PulseAudio loopback path
(`chrome://flags/#pulseaudio-loopback-for-screen-share`, or
`--enable-features=PulseaudioLoopbackForScreenShare`). ezdit does not depend on it; the loopback
input above works without flags and also covers Firefox.

### macOS loopback

Install [BlackHole](https://existential.audio/blackhole/) (or Loopback), create a Multi-Output
Device in **Audio MIDI Setup** that includes your speakers and BlackHole, then pick **BlackHole** as
the **System audio source**. Chrome cannot read screen audio without a virtual device.

### Windows

No setup: share an entire screen and tick **Share system audio** in the picker. Sharing a window
uses the `windowAudio: "system"` path on Chrome 141+.

## Floating HUD on tiling compositors

The HUD is a Document PiP window requested at 300×44 (288×40 collapsed, 64×64 dot). It is moved to
the bottom-right and measured after opening. niri and Hyprland may ignore the size and tile it; in
that case ezdit closes the PiP and renders the same HUD as an in-page overlay, then records its
position in `telemetry.hudRects` so the editor can mask it. A recorder warning says when this
fallback happens.

To keep the PiP as a real floating HUD, add a window rule for the `ezdit recorder` window.

### niri (`~/.config/niri/config.kdl`)

```kdl
window-rule {
    match title="ezdit recorder"
    open-floating true
}
```

If your niri build also tiles floating windows by default, add the size/position explicitly:

```kdl
window-rule {
    match title="ezdit recorder"
    open-floating true
    default-column-width { fixed 300; }
    default-window-height { fixed 52; }
    default-floating-position x=24 y=24 relative-to="bottom-right"
}
```

### Hyprland (`~/.config/hypr/hyprland.conf`)

```ini
windowrulev2 = float, title:^(ezdit recorder)$
windowrulev2 = size 300 52, title:^(ezdit recorder)$
windowrulev2 = move 100%-324 100%-76, title:^(ezdit recorder)$
windowrulev2 = pin, title:^(ezdit recorder)$
```

Chromium's Wayland app id is usually `google-chrome` or `chromium`; if the title rule does not
match, combine it with `class:^(google-chrome)$`.

### Capture behaviour

- **Tab capture**: `selfBrowserSurface: "exclude"` keeps ezdit out of the picker by default. If
  **Include this tab** is on, the in-page HUD can be part of that intentional self-recording.
- **Window capture**: the PiP is a separate OS window, so it is not part of the captured app.
- **Full-screen capture**: the PiP floats over the screen and is visible. The HUD collapses to a
  dot; its rect is logged every second/move and stored in `telemetry.hudRects` for masking.

## Verifying

- `pnpm test` covers the platform capability matrix, constraint selection, fallback selection and
  HUD rect math.
- During a take, the settings panel states whether display audio is expected or a loopback is
  needed; the HUD `!` marker and the warning toast report a missing track.
