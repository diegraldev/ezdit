# Desktop companion (global mouse telemetry)

Browsers cannot see the pointer outside their tab. `ezdit-companion` is a small,
opt-in local bridge that streams desktop clicks and motion to the PWA for global
auto-zoom.

The companion **must stay running for the whole recording**. It lives in the
system tray: on Linux it also opens a compact status panel, because a Wayland
tray cannot host an anchored popover. Windows and macOS use their native tray
menu only and never open an app window.

## Install and open

### Linux

Tagged releases (`companion-v*`) publish
`ezdit-companion-linux-x86_64.tar.gz`, which contains the binary, `install.sh`,
the `.desktop` entry and the icon:

```bash
tar -xzf ezdit-companion-linux-x86_64.tar.gz
cd ezdit-companion-linux-x86_64
./install.sh
```

Then open **ezdit companion** from your app menu, or run `ezdit-companion`.
The installer copies:

| File     | Destination                                                     |
| -------- | --------------------------------------------------------------- |
| binary   | `~/.local/bin/ezdit-companion`                                  |
| icon     | `~/.local/share/icons/hicolor/256x256/apps/ezdit-companion.png` |
| launcher | `~/.local/share/applications/ezdit-companion.desktop`           |

The same install is available from the panel's **Install app** link or from the
terminal:

```bash
ezdit-companion --install
ezdit-companion --uninstall
```

Uninstalling removes only those three files and keeps the pairing token internally. The
installer does **not** start the companion on login.

From the repo, build and run the app directly:

```bash
cd companion && cargo build --release
./target/release/ezdit-companion
```

Runtime packages for the tray on Linux are GTK3 and
`libayatana-appindicator3` (or `libappindicator3`).

### macOS

Download `ezdit-companion-macos-universal.zip`, unzip it and double-click
**ezdit companion.app**. It is a menu-bar app: `LSUIElement`, no Dock icon and
no window. Open the menu-bar icon to see the status and actions. The raw
universal binary is published next to the zip for people who prefer a terminal.

### Windows

Download `ezdit-companion-windows-x86_64.exe`. It opens straight into the
notification area with no app window. Its console is detached once the tray is
ready. For a Start-menu shortcut:

```powershell
powershell -ExecutionPolicy Bypass -File .\ezdit-companion-windows-install.ps1 `
  -Binary .\ezdit-companion-windows-x86_64.exe
```

`-Uninstall` removes the shortcut and the copied binary from
`%LOCALAPPDATA%\ezdit companion`. The pairing token is kept internally.

## What you see

### Linux panel

The dark 320×210 panel shows the bone `ezdit` mark, a live status pill
(**Starting**, **Listening**, **Connected**, **Error**), **Waiting for ezdit** or
**Connected to the editor**, **Open ezdit**, **Install app** and **Quit**. The
pairing token and loopback URL never appear in the panel.

The tray menu has **Show status**, **Open ezdit** and **Quit**. Closing the panel
hides it; **Show status**—or opening ezdit companion from the app menu again—brings
it back. On niri and other Wayland desktops the tray icon is only visible while a
StatusNotifier host (for example a Waybar tray module) is running; without one,
the panel itself is the interface, and a second launch reopens it. The tray icon
never opens a popover by itself on Linux because AppIndicator exposes a menu, not
a click event.

### Windows and macOS tray menu

There is no window at all. Clicking the tray icon opens:

- **Show status** → the live status only;
- **Open ezdit**;
- **Quit**.

The status updates when ezdit connects, disconnects or starts recording. Closing
the menu leaves the companion running. Quit is the only way to stop it.

## Pair with ezdit

Start the companion first, then open ezdit. The PWA probes the loopback range
(47823–47832) and reads the token from the companion's `GET /pair` endpoint, so
there is **nothing to copy or paste**. On the first detection it enables
**Recorder → Desktop mouse** and the status turns to **Connected** by itself;
turning the toggle off is remembered. The token is stored internally and never
shown in the recorder.

If the companion is not running, the recorder says **Companion not running —
open ezdit companion from your app menu.** The port falls back to 47824–47832 if
47823 is taken; the PWA probes the same range. The token is persisted in
`~/.config/ezdit-companion/token` (mode 0600), or pass `--token`.

If the browser asks for **local network access**, allow it: modern Chromium
blocks a public HTTPS page from reaching `127.0.0.1` until that permission is
granted. That permission is also required by the companion's WebSocket, so
granting it once is enough.

If the companion is enabled but not running, recording shows the short hint
instead of silently losing global clicks. With the toggle off, the recorder keeps
using in-tab telemetry.

## Headless mode

For CI, servers and remote shells, `--headless` skips the tray/panel and behaves
exactly like the original terminal binary:

```bash
ezdit-companion --headless
ezdit-companion --headless --port 47823 --token ABCD-2345 --verbose
```

It prints the URL and token, waits for the editor, and exits on Ctrl-C. The
other options work in both modes: `--token`, `--origin`, `--port`, `--verbose`.
Run `--help` for the full list.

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
  Settings → Privacy & Security, then restart the companion. The `.app` bundle
  is what makes the permission stick across launches.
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
- Pairing uses a token that ezdit reads from the companion's loopback `/pair`
  endpoint and stores internally; the normal UI never displays it. Wrong tokens
  are refused. The endpoint is only available to the same allowed Origins, so a
  random website cannot read it. Headless mode still prints the token for
  advanced use.
- Events are streamed **only while a recording session is active**; key events
  are never sent outside one. Closing the PWA stops the stream.
- The only files written are the pairing token, and—when you install the
  app—the binary, icon and `.desktop` entry listed above. Disable `--verbose`
  logging if you do not want events echoed to the terminal (headless mode).
  Unpair by deleting the token file or stopping the companion; `--origin` adds
  another trusted editor origin.

The companion sees all desktop input while recording, including other apps. Run
it only for takes you are recording, and stop it when you are done.
