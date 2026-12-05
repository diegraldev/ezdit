# Third-party licences

ScreenFast itself is MIT licensed (see [`LICENSE`](../LICENSE)). The shipped desktop
application also contains or links the components below.

## FFmpeg (LGPL-2.1-or-later, dynamically linked)

Installers bundle shared FFmpeg libraries (`libavcodec`, `libavdevice`, `libavfilter`,
`libavformat`, `libavutil`, `libswresample`, `libswscale`) built **without GPL or
non-free components**. They are loaded at runtime, never linked statically. Source for
the exact version is available from <https://ffmpeg.org/download.html> and from the
release notes of the matching ScreenFast version.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## Rune (MIT)

The user interface is built with Rune, pinned to an exact commit of
<https://github.com/anomalyco/rune> (MIT).

## Geist and Geist Mono (SIL OFL 1.1)

Fonts in `assets/fonts/` are licensed under the SIL Open Font License 1.1; the full
text ships in `assets/fonts/OFL.txt`.

## Lucide icons (ISC)

Icons in `assets/icons/` come from Lucide and are licensed under ISC; the full text
ships in `assets/icons/LICENSE.txt`.

## Rust crates

The application is built from crates whose licences are recorded in `Cargo.lock`.
Only licences on the allow-list in `deny.toml` are used (MIT, Apache-2.0,
Apache-2.0 WITH LLVM-exception, BSD-2-Clause, BSD-3-Clause, ISC, Zlib, Unicode-3.0,
Unicode-DFS-2016, BSL-1.0, 0BSD, CC0-1.0, MPL-2.0, Unlicense, WTFPL, OpenSSL,
CDLA-Permissive-2.0, Ubuntu-font-1.0, OFL-1.1, NCSA). No GPL or AGPL crate is part of
the shipped binary.

Run `cargo deny check licenses` to reproduce the audit.
