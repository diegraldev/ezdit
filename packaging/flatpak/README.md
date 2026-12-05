# Flatpak

`dev.gotors.screenfast.yml` builds ScreenFast and an LGPL shared FFmpeg from source. It uses
only portal APIs: screen capture and system audio go through PipeWire and
`xdg-desktop-portal`, and files are reached through the document portal or the
directories listed in `finish-args`.

## Build locally

Flatpak builds are offline, so generate the crate sources first:

```bash
flatpak-cargo-generator Cargo.lock -o packaging/flatpak/cargo-sources.json
flatpak-builder --user --install --force-clean build-dir packaging/flatpak/dev.gotors.screenfast.yml
flatpak run dev.gotors.screenfast
```

`flatpak-cargo-generator` comes from
<https://github.com/flatpak/flatpak-builder-tools/tree/master/cargo>.

## Known sandbox limits

- Global mouse/keyboard capture (the optional companion) is unavailable inside the
  sandbox; in-app auto-zoom from recorded telemetry still works.
- The manifest targets `org.freedesktop.Platform` 24.08. Update `runtime-version`
  together with the FFmpeg tag when bumping the runtime.

The regular Linux installers (AppImage, `.deb`, `.rpm`) do not have these limits and
are the recommended download.
