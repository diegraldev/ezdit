#!/usr/bin/env bash
# Benchmarks the spike with the best available hardware encoder and OpenH264.
# Usage: ./bench.sh [frames]   (default 600 = 10 s at 60 fps)
set -euo pipefail

frames="${1:-600}"
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"

echo "== auto (hardware) =="
cargo run --release -q -- --frames "$frames" --encoder auto --out /tmp/s3-hw.mp4
echo
echo "== libopenh264 (software) =="
cargo run --release -q -- --frames "$frames" --encoder libopenh264 --out /tmp/s3-sw.mp4
