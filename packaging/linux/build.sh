#!/usr/bin/env bash
# Builds the Linux binary with an rpath that finds the FFmpeg libraries bundled next to
# the executable by cargo-packager (`/usr/lib/screenfast` in a .deb/.rpm, `usr/lib/screenfast`
# in an AppImage).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-Wl,-rpath,\$ORIGIN/../lib/screenfast"
cargo build --release --locked -p ezdit-app
