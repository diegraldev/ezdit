#!/bin/sh
# Install ezdit companion into the current user's app menu.
# The release tarball keeps this script next to the binary and icon.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
bin_dir="${XDG_BIN_HOME:-$HOME/.local/bin}"
data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
icon_dir="$data_home/icons/hicolor/256x256/apps"
apps_dir="$data_home/applications"

if [ "${1:-}" = "--uninstall" ]; then
    rm -f "$apps_dir/ezdit-companion.desktop" \
          "$icon_dir/ezdit-companion.png" \
          "$bin_dir/ezdit-companion"
    echo "ezdit companion removed. The pairing token was kept."
    exit 0
fi

if [ ! -x "$here/ezdit-companion" ]; then
    echo "error: ezdit-companion is missing next to this script" >&2
    exit 1
fi

install -d "$bin_dir" "$icon_dir" "$apps_dir"
install -m 755 "$here/ezdit-companion" "$bin_dir/ezdit-companion"
install -m 644 "$here/ezdit-companion.png" "$icon_dir/ezdit-companion.png"
install -m 644 "$here/ezdit-companion.desktop" "$apps_dir/ezdit-companion.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$apps_dir" >/dev/null 2>&1 || true
fi

cat <<EOF
ezdit companion installed.
  Binary:   $bin_dir/ezdit-companion
  Icon:     $icon_dir/ezdit-companion.png
  Launcher: $apps_dir/ezdit-companion.desktop

Open it from your app menu. It stays in the system tray while it runs.
EOF

case ":$PATH:" in
    *":$bin_dir:"*) ;;
    *)
        echo
        echo "note: $bin_dir is not on PATH; the app-menu entry still works."
        echo "      Run $bin_dir/ezdit-companion directly if you use a terminal."
        ;;
esac
