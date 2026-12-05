#!/usr/bin/env bash
# Builds a universal (arm64 + x86_64) LGPL shared FFmpeg on macOS and installs it into
# `target/ffmpeg-prefix/`. No GPL or non-free component is enabled, so the resulting
# dylibs can be bundled with ScreenFast. Used by the release workflow; run it manually with:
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

build_one() {
  local arch="$1"
  local build="target/ffmpeg-build-${arch}"
  # FFmpeg's configure does not pass -arch to clang, so without this every
  # slice compiles for the host arch: x86_64 asm fails on an ARM host
  # ("invalid input constraint 'c'") and aarch64 asm fails on an Intel host
  # ("brackets expression not supported on this target"). The 13.0 floor
  # matches minimumSystemVersion in packaging/macos.toml.
  local arch_flags="-arch $arch -mmacosx-version-min=13.0"
  # The slice that is not the host arch cannot run configure's test binaries;
  # without this configure dies with "clang is unable to create an executable".
  local cross_compile=""
  if [ "$arch" != "$(uname -m)" ]; then
    cross_compile="--enable-cross-compile"
  fi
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
      $cross_compile \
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
}

build_one arm64
build_one x86_64

rm -rf "$prefix"
mkdir -p "$prefix/lib" "$prefix/include"
cp -R "target/ffmpeg-build-arm64/out/include/." "$prefix/include/"

# lipo every versioned dylib (and its soname symlink) into one universal file.
while IFS= read -r lib; do
  name="$(basename "$lib")"
  if [ -L "target/ffmpeg-build-arm64/out/lib/$name" ]; then
    continue
  fi
  lipo -create \
    "target/ffmpeg-build-arm64/out/lib/$name" \
    "target/ffmpeg-build-x86_64/out/lib/$name" \
    -output "$prefix/lib/$name"
done < <(find target/ffmpeg-build-arm64/out/lib -maxdepth 1 -name '*.dylib' -type f)

# Recreate the unversioned `libavcodec.dylib` style symlinks used by -lavcodec.
for lib in "$prefix"/lib/*.dylib; do
  base="$(basename "$lib")"
  short="$(printf '%s' "$base" | sed -E 's/(\.[0-9]+)+\..*\.dylib$/.dylib/')"
  if [ "$short" != "$base" ] && [ ! -e "$prefix/lib/$short" ]; then
    ln -s "$base" "$prefix/lib/$short"
  fi
done

echo "Universal LGPL FFmpeg installed in $prefix"
echo "Next: cargo xtask bundle-ffmpeg --from $prefix/lib"
