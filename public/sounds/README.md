# Bundled click / typing sounds

| File         | Use                                  | Length | Rate           | Size   |
| ------------ | ------------------------------------ | ------ | -------------- | ------ |
| `click.wav`  | mouse-click SFX                      | 0.07 s | 22.05 kHz mono | 3.1 kB |
| `typing.wav` | typing bed for grouped keystroke SFX | 2.6 s  | 22.05 kHz mono | 115 kB |

## Licence

Both files are **synthesised by ezdit** with
[`scripts/generate-sfx.mjs`](../scripts/generate-sfx.mjs) and are released under
**CC0 1.0 Universal (public domain dedication)** — the same terms as the
project's MIT licence permit, with no attribution requirement.

They are not samples of a real mouse or keyboard and contain no third-party
recording, so no external licence text needs to ship with the build. If you
replace them with downloaded samples, keep the original licence text next to
the file and update this table.

## Regenerating

```bash
node scripts/generate-sfx.mjs
```

The generator is deterministic, so re-running it reproduces byte-identical
files. It writes mono 16-bit PCM WAVs directly into this folder; anything the
player can decode works, but keep the files small (a few hundred kB at most)
because they are served from the app origin and fetched on first use.
