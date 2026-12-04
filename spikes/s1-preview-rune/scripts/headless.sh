#!/usr/bin/env bash
# Green headless check for the S1 preview spike: element tree, scripted input + PNG,
# snapshot PNG, and the Rust Runtime tests. Run from anywhere; no display server needed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target
MEDIA=()
if [[ $# -gt 0 && -n "${1:-}" ]]; then
  MEDIA=(--media "$1")
fi

cargo run -q -- "${MEDIA[@]}" --window main --snap target/s1-snap.png --at 0.2
cargo run -q -- "${MEDIA[@]}" --window main --tree target/s1-tree.json
cargo run -q -- "${MEDIA[@]}" --window main --script scripts/toggle.json --frames 24 --every 6 --strip target/s1-strip.png

python3 - <<'EOF'
import json, pathlib
root = pathlib.Path("target")
png = (root / "s1-snap.png").read_bytes()
assert png[:8] == b"\x89PNG\r\n\x1a\n" and len(png) > 1024, "snapshot PNG"
strip = (root / "s1-strip.png").read_bytes()
assert strip[:8] == b"\x89PNG\r\n\x1a\n", "strip PNG"
tree = json.dumps(json.loads((root / "s1-tree.json").read_text()))
for key in ("video", "toggle", "stats"):
    assert f'"{key}"' in tree, f"{key} missing from the element tree"
print("headless: tree, scripted input, snapshot and strip are green")
EOF

cargo test -q
