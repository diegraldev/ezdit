# Recording, audio and permissions

ezdit captures natively: there is no browser picker, no `getDisplayMedia` and no companion app. The
recording session (`ezdit-capture`) captures each source on a worker thread, encodes to fragmented
MP4/WAV while recording and writes a telemetry track next to the media.

## What gets recorded

Each take can contain up to four independent sources:

| Source        | Video                          | Audio                            |
| ------------- | ------------------------------ | -------------------------------- |
| Screen        | display or window, up to 4K60  | system audio, where available    |
| Webcam        | camera at its native format    | optional camera microphone       |
| Microphone    | —                              | float WAV, resampled to 48 kHz   |
| System audio  | —                              | loopback / monitor capture       |

Sources stay separate on disk (`media/<session>-<kind>.mp4|wav`), so they land on separate timeline
tracks and remain independently editable. A take also writes `telemetry/<session>.json` with the
cursor path, clicks, keystrokes and HUD rectangles.

## Choosing a screen

- **macOS** uses ScreenCaptureKit. The picker lists every display and every normal window; ezdit's
  own windows are filtered out, so the HUD and editor never appear in the capture.
- **Windows** uses Windows Graphics Capture. The picker lists monitors and top-level windows;
  protected content (DRM video, some secure desktop surfaces) captures as black.
- **Linux** goes through the `xdg-desktop-portal` ScreenCast dialog. It is the system picker and the
  system permission prompt at once; monitor or window selection depends on the portal
  implementation. On X11 ezdit can also capture directly.

Wayland keeps the pointer out of the pixels when the compositor supports cursor metadata. ezdit asks
for metadata and reconstructs the smoothed cursor in the editor. If a compositor advertises metadata
but never sends it (niri today), ezdit falls back to cursor vision on the captured frames.
`docs/ARCHITECTURE.md` describes both paths.

## System audio

| OS      | How it works                                 | Setup                                                         |
| ------- | -------------------------------------------- | ------------------------------------------------------------- |
| macOS   | ScreenCaptureKit audio (macOS 13+)           | None. Allow the Microphone permission when prompted.           |
| Windows | WASAPI shared-mode loopback of the default output | None.                                         |
| Linux   | PipeWire/PulseAudio monitor of the default sink | None on a normal desktop; a custom sink needs a monitor source. |

If the OS cannot provide system audio (macOS 12, no PipeWire session, a sink without a monitor),
recording still succeeds with the other sources and the settings panel says exactly what is missing.
A system-audio stream that ends mid-take produces a warning without stopping the video.

On Linux, check the monitor source with:

```bash
pactl list short sources | grep monitor
```

The default sink's monitor is used automatically. To use a different sink, set it as the default
before recording.

## Microphone and webcam

Devices are listed from the OS. ezdit records the first working format the device reports and
resamples to 48 kHz for the timeline. The microphone path disables OS voice processing where
possible, so no echo cancellation or automatic gain is baked into the take. The webcam audio track
is optional and off by default when a microphone is selected.

If a device disappears during a take (unplugged, another app claims it exclusively), the session
keeps the other sources and reports which one stopped.

## The floating HUD

The HUD is a native, transparent, always-on-top Rune window with a timer, pause/resume, stop, and
mic/camera toggles. It opens on the display where recording starts and remembers its position.

- **Windows**: the window is marked `WDA_EXCLUDEFROMCAPTURE`, so the pixels never contain the HUD.
- **macOS**: the window is excluded from ScreenCaptureKit capture (`NSWindowSharingNone`).
- **Linux**: compositors own placement and expose no portable exclusion. The HUD collapses to a
  compact dot; its screen rect is recorded in `telemetry.hudRects` so the editor masks it
  automatically. A compositor rule can keep it floating (see below).

The HUD can also be collapsed manually, and global hotkeys start, pause and stop a take while
another app is focused.

### Linux window rules (optional)

If your compositor tiles or hides the HUD, pin it. niri (`~/.config/niri/config.kdl`):

```kdl
window-rule {
    match title="ezdit"
    open-floating true
    default-column-width { fixed 300; }
    default-window-height { fixed 52; }
    default-floating-position x=24 y=24 relative-to="bottom-right"
}
```

Hyprland (`~/.config/hypr/hyprland.conf`):

```ini
windowrulev2 = float, title:^(ezdit)$
windowrulev2 = size 300 52, title:^(ezdit)$
windowrulev2 = move 100%-324 100%-76, title:^(ezdit)$
windowrulev2 = pin, title:^(ezdit)$
```

## Permissions

### macOS

| Permission         | Needed for                          | Where to grant                                           |
| ------------------ | ----------------------------------- | -------------------------------------------------------- |
| Screen Recording   | screen capture                      | System Settings → Privacy & Security → Screen Recording   |
| Camera             | webcam                              | System Settings → Privacy & Security → Camera             |
| Microphone         | mic and system audio                | System Settings → Privacy & Security → Microphone         |
| Accessibility      | global clicks and zoom telemetry    | System Settings → Privacy & Security → Accessibility      |
| Input Monitoring   | global keystrokes                   | System Settings → Privacy & Security → Input Monitoring   |

Screen Recording and Accessibility require a restart of the app after granting. System audio needs
macOS 13 or newer; on macOS 12 the screen and microphone still record.

### Windows

No capture permission prompt. SmartScreen warns about the unsigned installer on first run
(**More info → Run anyway**). Camera and microphone use the normal Windows privacy settings
(Settings → Privacy & security → Camera/Microphone). Global input needs no elevation for normal
desktop apps; apps running elevated cannot be observed by a non-elevated ezdit, so run both at the
same integrity level if you need input telemetry from them.

### Linux

| Capability   | Requirement                                                            |
| ------------ | ---------------------------------------------------------------------- |
| Screen       | `xdg-desktop-portal` + a ScreenCast backend (GNOME, KDE, wlroots).      |
| Audio        | PipeWire or PulseAudio with a monitor source (default on desktops).     |
| Webcam       | read access to `/dev/video*` (usually automatic via `video` group).     |
| Global input | read access to `/dev/input/event*`; add your user to the `input` group. |

```bash
sudo usermod -aG input "$USER"    # log out and back in afterwards
```

If `/dev/input` is unavailable (Flatpak sandbox, some immutable setups), auto-zoom still works from
clicks captured by the global hooks when available; otherwise the editor reports that telemetry is
missing and you can still edit manually. Camera and microphone permissions are handled by the
portal or the Flatpak manifest.

## Recording behaviour

- A take starts after a 3-second countdown, which can be turned off.
- Pause excludes time from the take and from telemetry, so edits stay aligned.
- Frames are encoded incrementally and written as fragmented MP4 (`<name>.part` while recording,
  renamed atomically on stop). A crash loses at most the last fragment, not the whole take.
- Stopping opens the new take in the editor, places the clips on tracks and runs auto-zoom if the
  preference is on. Placement and generated zooms share one undo entry.
- Cancelling deletes the partial take and its telemetry.

## Where files live

```
~/Videos/ezdit/<Name>.ezdit/
  project.json
  media/<session>-<kind>.mp4|wav
  telemetry/<session>.json
  cache/
<app data>/logs/          # recorder logs, useful in bug reports
```

`<app data>` is `~/Library/Application Support/ezdit` on macOS, `%APPDATA%\ezdit` on Windows and
`~/.local/share/ezdit` on Linux.

## Verifying a capture setup

1. Start a 10-second take with a click in the middle.
2. Open the take: the screen clip should show the click at the same moment in the Effects lane.
3. If system audio is expected, check the audio track exists and is not silent.
4. On Linux, confirm the HUD dot is masked in the exported frame.

The session and backend logic is covered by unit tests in `ezdit-capture`; platform capture itself
needs a real desktop session.
