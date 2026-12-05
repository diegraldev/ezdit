# FFmpeg staging

The installers bundle **LGPL shared** FFmpeg libraries, never a static or GPL build.
`cargo xtask bundle-ffmpeg --from <lib-dir>` copies the libraries into `stage/`, and
the per-OS cargo-packager configs pick them up from there.

`stage/` is generated and git-ignored.

## Release workflow

- **Linux / Windows:** the release workflow downloads the matching
  `ffmpeg-master-latest-*-lgpl-shared` archive from
  <https://github.com/BtbN/FFmpeg-Builds/releases> and stages its `lib/` (Linux) or
  `bin/` (Windows) directory.
- **macOS:** the workflow runs [`build-lgpl-macos.sh`](build-lgpl-macos.sh), which
  builds a universal arm64 + x86_64 LGPL shared FFmpeg from source. The script needs
  `nasm` (`brew install nasm`) and the Xcode command-line tools.

## Local check

```bash
cargo xtask bundle-ffmpeg --from /path/to/lgpl-shared/lib
cargo xtask package --out-dir dist
```

Licences and the FFmpeg source offer are in
[`packaging/THIRD_PARTY_LICENSES.md`](../THIRD_PARTY_LICENSES.md).
