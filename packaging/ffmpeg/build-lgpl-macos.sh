#!/usr/bin/env bash
# Builds an arm64-only LGPL shared FFmpeg on macOS and installs it into
# `target/ffmpeg-prefix/`. ScreenFast's macOS releases are Apple Silicon only,
# so there is no x86_64 slice to lipo: one build halves both build time and the
# .dmg size. No GPL or non-free component is enabled, so the resulting dylibs
# can be bundled with ScreenFast. Used by the release workflow; run it manually with:
#
#   bash packaging/ffmpeg/build-lgpl-macos.sh
#   cargo xtask bundle-ffmpeg --from target/ffmpeg-prefix/lib
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

version="${FFMPEG_VERSION:-n8.1}"
# The GitHub archive for tag n8.1 extracts to FFmpeg-n8.1 (the tag keeps its
# 'n' prefix) — stripping the 'n' here pointed configure at a missing dir.
source_dir="target/ffmpeg-src/FFmpeg-${version}"
prefix="target/ffmpeg-prefix"
mkdir -p target/ffmpeg-src

if [ ! -x "$source_dir/configure" ]; then
  echo "Downloading FFmpeg $version"
  curl --fail --location --silent --show-error \
    "https://github.com/FFmpeg/FFmpeg/archive/refs/tags/${version}.tar.gz" |
    tar -xz -C target/ffmpeg-src
  # Belt and braces: whatever the archive extracted, use that tree.
  source_dir="$(find target/ffmpeg-src -maxdepth 1 -type d -name 'FFmpeg-*' | head -n1)"
fi

arch="arm64"
build="target/ffmpeg-build-${arch}"
# FFmpeg's configure does not pass -arch to clang, so without this the build
# would compile for the host arch instead of the one we ship. The 13.0 floor
# matches minimumSystemVersion in packaging/macos.toml.
arch_flags="-arch $arch -mmacosx-version-min=13.0"
mkdir -p "$build"
(
  cd "$build"
  "$root/$source_dir/configure" \
    --prefix="$root/$build/out" \
    --target-os=darwin \
    --arch="$arch" \
    --cc=clang \
    --extra-cflags="$arch_flags" \
    --extra-cxxflags="$arch_flags" \
    --extra-ldflags="$arch_flags" \
    --enable-shared \
    --disable-static \
    --disable-programs \
    --disable-doc \
    --disable-debug \
    --disable-gpl \
    --disable-nonfree \
    --enable-videotoolbox \
    --enable-audiotoolbox \
    --install-name-dir=@rpath
  make -j"$(sysctl -n hw.ncpu)"
  make install
)

rm -rf "$prefix"
mkdir -p "$prefix/lib" "$prefix/include"
cp -R "$build/out/include/." "$prefix/include/"
cp -a "$build/out/lib/." "$prefix/lib/"

# Recreate the unversioned `libavcodec.dylib` style symlinks used by -lavcodec.
for lib in "$prefix"/lib/*.dylib; do
  base="$(basename "$lib")"
  short="$(printf '%s' "$base" | sed -E 's/(\.[0-9]+)+\..*\.dylib$/.dylib/')"
  if [ "$short" != "$base" ] && [ ! -e "$prefix/lib/$short" ]; then
    ln -s "$base" "$prefix/lib/$short"
  fi
done

echo "arm64 LGPL FFmpeg installed in $prefix"
echo "Next: cargo xtask bundle-ffmpeg --from $prefix/lib"
