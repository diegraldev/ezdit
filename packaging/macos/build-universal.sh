#!/usr/bin/env bash
# Builds a universal macOS `ezdit` binary and points it (and the bundled FFmpeg dylibs)
# at the libraries cargo-packager copies into `ezdit.app/Contents/Resources/lib`.
#
# Run `cargo xtask bundle-ffmpeg --from <universal-lgpl-lib-dir>` first; see
# `packaging/ffmpeg/build-lgpl-macos.sh`.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

stage="$root/packaging/ffmpeg/stage"
if ! compgen -G "$stage/*.dylib" >/dev/null; then
  echo "packaging: no FFmpeg dylibs in $stage." >&2
  echo "Run: cargo xtask bundle-ffmpeg --from <universal-lgpl-lib-dir>" >&2
  exit 1
fi

export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-Wl,-rpath,@executable_path/../Resources/lib"
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo build --release --locked -p ezdit-app --target aarch64-apple-darwin
cargo build --release --locked -p ezdit-app --target x86_64-apple-darwin

out="target/universal-apple-darwin/release"
mkdir -p "$out"
lipo -create \
  target/aarch64-apple-darwin/release/ezdit \
  target/x86_64-apple-darwin/release/ezdit \
  -output "$out/ezdit"

# Make the staged dylibs relocate correctly inside the app bundle.
for lib in "$stage"/*.dylib; do
  install_name_tool -id "@rpath/$(basename "$lib")" "$lib" 2>/dev/null || true
  while IFS= read -r dep; do
    case "$dep" in
      */libav* | */libsw*)
        install_name_tool -change "$dep" "@rpath/$(basename "$dep")" "$lib" 2>/dev/null || true
        ;;
    esac
  done < <(otool -L "$lib" | awk 'NR > 1 { print $1 }')
done

while IFS= read -r dep; do
  case "$dep" in
    */libav* | */libsw*)
      install_name_tool -change "$dep" "@rpath/$(basename "$dep")" "$out/ezdit"
      ;;
  esac
done < <(otool -L "$out/ezdit" | awk 'NR > 1 { print $1 }')

install_name_tool -add_rpath "@executable_path/../Resources/lib" "$out/ezdit" 2>/dev/null || true
