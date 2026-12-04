# Desktop companion (global mouse telemetry)

Browsers cannot see the pointer outside their tab. `ezdit-companion` is a small,
opt-in local bridge that streams desktop clicks and motion to the PWA for global auto-zoom.

## Install and run

```bash
# from the repo
cd companion && cargo build --release
./target/release/ezdit-companion
```

Tagged releases (`companion-v*`) publish Linux x86_64, Windows and macOS
universal binaries on GitHub Releases. It runs in a terminal, with no installer.

It prints a loopback URL and a pairing token:

```
ws://127.0.0.1:47823   token ABCD-2345
```

In ezdit open **Recorder → Desktop mouse**, turn the companion on, enter the
token once and use **Test connection**. The port falls back to 47824–47832 if
47823 is taken; the PWA probes the same range. The token is persisted in
`~/.config/ezdit-companion/token` (mode 0600), or pass `--token`.

If the companion is enabled but no token is set, recording shows an error
instead of silently losing global clicks. With the toggle off, the recorder
keeps using in-tab telemetry.

## Auto-zoom after recording

**Recorder → Auto-zoom after recording** is on by default. When a take lands on
the timeline, ezdit places the clips and adds zoom blocks for the recorded
clicks in **one undo entry**. With no clicks it says “No clicks detected — no
auto-zoom added” and places the take unchanged. Spotlight stays off by default.

For clips recorded earlier, select the screen clip and use **Inspector → Cursor
→ Auto-zoom from recording**. It reads the telemetry JSON stored next to the
screen media; clips without one show the action disabled with a hint.

## Permissions

- **Windows** — none.
- **macOS** — grant Accessibility (and Input Monitoring if prompted) in System
  Settings → Privacy & Security, then restart the companion. Without it macOS
  delivers no global events.
- **Linux X11** — none; `rdev` reads the X server.
- **Linux Wayland** — add your user to the `input` group and log back in:
  `sudo usermod -aG input $USER`. Wayland gives no global cursor position, so the
  companion reads `/dev/input/event*` and sends **relative** deltas. The PWA fuses
  them with cursor positions detected in the captured frames (record with
  `cursor: 'always'`). Relative units are unaccelerated evdev counts; acceleration
  is corrected by vision.
- **KDE/KWin** — detected at startup. KWin exposes `workspace.cursorPos` only to
  its scripting API, not to normal clients; absolute positions would need a KWin
  script plus a D-Bus consumer. That path is optional and not enabled by default,
  so KDE uses the same relative + vision fusion as other Wayland desktops.

## How it stays local and private

- Binds `127.0.0.1` only. There is no cloud component or account.
- WebSocket `Origin` must be `https://ezdit.gotors.dev` or a `http://localhost`
  / `http://127.0.0.1` dev server. Other sites are rejected at the handshake.
- Pairing requires the token shown in the terminal. Wrong tokens are refused.
- Events are streamed **only while a recording session is active**; key events
  are never sent outside one. Closing the PWA stops the stream.
- Nothing is written to disk except the token. Disable `--verbose` logging if you
  do not want events echoed to the terminal. Unpair by deleting the token file or
  stopping the companion; `--origin` adds another trusted editor origin.

The companion sees all desktop input while recording, including other apps. Run
it only for takes you are recording, and stop it when you are done.
