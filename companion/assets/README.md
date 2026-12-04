# Companion brand assets

Generated from the transparent `public/icon.svg` brand mark. Everything is
embedded with `include_bytes!`, so the installed binary has no runtime asset
dependency.

| File       | Use                                                    |
| ---------- | ------------------------------------------------------ |
| `logo.png` | Transparent mark in the status panel (512 px)          |
| `icon.png` | Black tile with the mark, 256 px, desktop/app icon     |
| `icon.ico` | Multi-size Windows icon embedded by `build.rs`         |
| `tray.png` | 44 px transparent mark for the macOS menu-bar template |

Regenerate on a machine with ImageMagick 7:

```bash
cd <repo>
mkdir -p companion/assets
magick -background none public/icon.svg -resize 512x512 companion/assets/logo.png
magick -background none public/icon.svg -resize 180x180 /tmp/ezdit-mark.png
magick -size 256x256 xc:'#080807' /tmp/ezdit-mark.png -gravity center -composite \
  companion/assets/icon.png
magick companion/assets/icon.png -depth 8 \
  -define icon:auto-resize=256,128,64,48,32,16 companion/assets/icon.ico
magick -background none public/icon.svg -resize 44x44 companion/assets/tray.png
```
