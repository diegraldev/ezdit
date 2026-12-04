# Geist fonts

Self-hosted to satisfy COOP/COEP and to keep the app fully offline. Nothing is hotlinked at
runtime.

| File                         | Family     | Bytes  | SHA-256                                                            |
| ---------------------------- | ---------- | ------ | ------------------------------------------------------------------ |
| `geist-var-latin.woff2`      | Geist      | 29,400 | `19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1` |
| `geist-mono-var-latin.woff2` | Geist Mono | 23,128 | `684ad5b531f81d43c1e8c7038262d5db7cdc1f68006e04d6c7769efa8d33c8cc` |

Both files are the **Latin subset of the variable fonts** (weight range 100–900), downloaded from
Google Fonts' official Geist family CSS, which serves the Vercel Geist project's OFL fonts:

- `https://fonts.googleapis.com/css2?family=Geist:wght@100..900&family=Geist+Mono:wght@100..900`
- Sans latin: `https://fonts.gstatic.com/s/geist/v5/gyByhwUxId8gMEwcGFU.woff2`
- Mono latin: `https://fonts.gstatic.com/s/geistmono/v6/or3nQ6H-1_WfwkMZI_qYFrcdmg.woff2`

The upstream project is <https://github.com/vercel/geist-font>. The full, unsubsetted variable files
in that repository are 69,760 / 71,596 bytes; the plan budgets 52.5KB total, so the official Latin
subsets are used instead. `OFL.txt` is copied verbatim from the upstream repository.

Geist Sans and Geist Mono are licensed under the SIL Open Font License 1.1. See `OFL.txt` in this
directory.
