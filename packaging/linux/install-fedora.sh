#!/usr/bin/env bash
# Install or upgrade ScreenFast on Fedora from the latest GitHub Release RPM.
set -euo pipefail

REPO="${SCREENFAST_REPO:-diegraldev/screenfast}"
API="https://api.github.com/repos/${REPO}/releases/latest"

url="$(curl -fsSL "$API" | grep -Eo 'https://[^"]+\.rpm' | head -n 1 || true)"
if [ -z "$url" ]; then
  echo "error: no .rpm asset found in the latest release of ${REPO}" >&2
  exit 1
fi

tmp="$(mktemp --suffix=.rpm)"
trap 'rm -f "$tmp"' EXIT

echo "Downloading $(basename "$url")..."
curl -fL --progress-bar "$url" -o "$tmp"

echo "Installing with dnf (sudo required)..."
sudo dnf install -y "$tmp"
echo "ScreenFast installed/updated successfully."
