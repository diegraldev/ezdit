## ScreenFast desktop

Local-first desktop video editor for software demos. Fully **unsigned** open-source
builds ($0) — see the two-line install tips below.

### Download

| Platform | File | Notes |
| --- | --- | --- |
| macOS 13+ (Apple silicon) | `ScreenFast_*_aarch64.dmg` / `ScreenFast_*_aarch64.zip` | `.app` inside; Intel Macs not supported yet |
| Windows 10/11 | `ScreenFast_*_x64-setup.exe` | NSIS installer, per-user, no admin prompt |
| Windows 10/11 | `ScreenFast_*_x64_en-US.msi` | MSI for managed machines |
| Linux | `ScreenFast_*_amd64.AppImage` | Portable, `chmod +x` and run |
| Linux | `ScreenFast_*_amd64.deb` | Debian/Ubuntu: `sudo apt install ./ScreenFast_*.deb` |
| Linux | `ScreenFast-*.x86_64.rpm` | Fedora/RHEL: `sudo dnf install ./ScreenFast-*.rpm` |
| Linux | Flatpak manifest | Build from `packaging/flatpak/` (see its README) |

### Install tips (unsigned builds)

**macOS:** ScreenFast is unsigned, so Gatekeeper may block the first launch. Right-click the
app → **Open** → **Open** again, or run `xattr -cr /Applications/ScreenFast.app`.

**Windows:** SmartScreen may warn about the unsigned installer. Click **More info** →
**Run anyway**. SHA-256 checksums for every asset are in `SHA256SUMS.txt`.

### What's inside

- LGPL shared FFmpeg libraries, dynamically linked (no GPL), plus
  `THIRD_PARTY_LICENSES.md` in the app folder.
- Native screen/webcam/mic/system-audio capture and an H.264/H.265 MP4 export.
- No telemetry, no upload; projects and recordings stay on disk.

Signing and notarisation are optional release-workflow steps and are skipped when the
corresponding repository secrets are not configured.
