# Model assets

ezdit runs every model on the device. Nothing is uploaded and no server is involved.
`public/models/` is **git-ignored**: a normal deployment ships no weights and downloads them on
demand, once, into Cache Storage. The MediaPipe WASM runtime is the exception — it is bundled from
`node_modules` as a versioned Vite asset, so a deployed build never depends on files that were
skipped by git.

The installer lives in [`src/ml/models.ts`](../../src/ml/models.ts). It validates every file before
caching (magic bytes / JSON shape), so the SPA fallback cannot poison the cache. That matters because
a missing path under `/editor/` returns the editor `index.html` with **200**, not a 404 (Vite dev and
the Vercel rewrite both do this). A file that looks like HTML is rejected with a readable
"server returned the app page" error.

## What gets installed

| Model | Variant | Files | Size | Licence |
| ----- | ------- | ----- | ---- | ------- |
| Webcam matte | `selfie_multiclass_256x256.tflite` | 1 | 16,371,837 B (15.6 MiB) | Apache-2.0 |
| Webcam matte | MediaPipe WASM module + binary | bundled with the app | 336,995 B + 14,936,553 B | Apache-2.0 |
| Whisper base | shared tokenizer/config | 10 files | 4,389,479 B (4.2 MiB) | MIT |
| Whisper base | WebGPU: `encoder_model_fp16.onnx` + `decoder_model_merged_q4.onnx` | 2 | 165,009,058 B (157 MiB) | MIT |
| Whisper base | WASM: `encoder_model_quantized.onnx` + `decoder_model_merged_quantized.onnx` | 2 | 76,871,875 B (73 MiB) | MIT |

A complete Whisper install for a WebGPU browser is **246,270,412 B (235 MiB)**: the WebGPU pair plus
the q8 WASM fallback, because a driver that cannot create the fp16 session must still work offline.
Browsers without WebGPU install only the 81,261,354 B (77.5 MiB) WASM set.

The caption dialog shows the selected variant, its size, per-file progress, retry and cancel before
anything is written to the cache. `downloadModel(id, { allVariants })` exposes the same flow.

### Sources

- Matte weights:
  `https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite`
  (Apache-2.0, Google).
- Whisper weights and tokenizer:
  `https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/main/...`
  (MIT model card, Apache-2.0 transformers.js).
- MediaPipe runtime: `@mediapipe/tasks-vision@1.3.0` (`wasm/vision_wasm_module_internal.{js,wasm}`),
  emitted by Vite as `/editor/assets/vision_wasm_module_internal-<hash>.{js,wasm}`.
- ONNX Runtime kernel: emitted by Vite from `onnxruntime-web` as
  `/editor/assets/ort-wasm-simd-threaded.asyncify-<hash>.wasm`.

All three hosts send permissive CORS headers (`access-control-allow-origin`), which is what
cross-origin isolation needs for `fetch()`; see below.

## Cache layout

| Bucket | Owner | Contents |
| ------ | ----- | -------- |
| `ezdit-models-v2` | `src/ml/models.ts` | Matte tflite + the MediaPipe WASM copy, keyed by absolute URL. |
| `transformers-cache` | transformers.js and the installer | Whisper weights/config, keyed by the exact Hugging Face URL. |
| `ezdit-models/` (OPFS) | fallback when the Cache API is missing | Same bytes, keyed by URL. |

- `ezdit-models-v1` was written by older builds that could cache the editor HTML page; it is ignored
  and cleared by `clearModelCache()`. Nothing reads it.
- `getModelStatus(id, { variant, variants })` is the read-only status API: state
  (`ready | partial | missing | unsupported`), per-file cache flags and byte totals. The caption
  dialog renders it through `src/ml/ModelStatusCard.tsx`.
- The matte worker caches its 15 MB WASM binary in `ezdit-models-v2` and hands MediaPipe a `blob:`
  URL, so segmentation keeps working offline even after the browser's HTTP cache is evicted.
- The installer writes Whisper files under the **same URLs** transformers.js uses
  (`https://huggingface.co/<repo>/resolve/main/<path>`), so a pipeline load after install is served
  from Cache Storage with no network request. Verified by loading Whisper with every Hugging Face
  and jsdelivr request aborted.

## Cross-origin isolation (COEP/CORS/CORP)

The editor is served with `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` (Vercel headers and `pnpm dev`/`pnpm preview`). Under
`require-corp`, every cross-origin subresource must opt in either with CORS
(`Access-Control-Allow-Origin`) or `Cross-Origin-Resource-Policy: cross-origin`.

| Host | Used for | Headers today | Notes |
| ---- | -------- | ------------- | ----- |
| `huggingface.co` → `cdn-lfs.hf.co` | Whisper weights | `Access-Control-Allow-Origin` (reflected / `*` after the redirect) | CORS-mode `fetch` satisfies COEP; no CORP needed. |
| `storage.googleapis.com` | Matte tflite | `Access-Control-Allow-Origin: *` | Same. |
| `cdn.jsdelivr.net` | ONNX Runtime fallback only | `Access-Control-Allow-Origin: *` + `Cross-Origin-Resource-Policy: cross-origin` | The kernel is normally bundled; this host is only touched if a browser resolves a different ORT build. |

If you serve models from another origin, send **both** `Access-Control-Allow-Origin` and
`Cross-Origin-Resource-Policy: cross-origin` so both isolated and non-isolated pages can load them.
A host that sends neither is blocked with a `net::ERR_BLOCKED_BY_RESPONSE` / "Failed to fetch" in the
worker. Same-origin files need nothing extra.

## Self-hosting (no request to Google or Hugging Face)

1. Download the files into the layout below (they are git-ignored, so this is a deploy-time step).
2. Pass the mirror to the installer, or load Whisper with local models only.

```
public/models/
├── mediapipe/
│   └── selfie_multiclass_256x256.tflite
└── transformers/
    └── onnx-community/
        └── whisper-base_timestamped/
            ├── config.json, generation_config.json, preprocessor_config.json,
            │   tokenizer.json, tokenizer_config.json, vocab.json, merges.txt,
            │   normalizer.json, added_tokens.json, special_tokens_map.json
            └── onnx/
                ├── encoder_model_fp16.onnx
                ├── decoder_model_merged_q4.onnx
                ├── encoder_model_quantized.onnx
                └── decoder_model_merged_quantized.onnx
```

```bash
mkdir -p public/models/mediapipe
curl -L -o public/models/mediapipe/selfie_multiclass_256x256.tflite \
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite

pip install -U huggingface_hub
huggingface-cli download onnx-community/whisper-base_timestamped \
  --include "*.json" "merges.txt" "onnx/encoder_model_fp16.onnx" \
            "onnx/decoder_model_merged_q4.onnx" "onnx/encoder_model_quantized.onnx" \
            "onnx/decoder_model_merged_quantized.onnx" \
  --local-dir public/models/transformers/onnx-community/whisper-base_timestamped
```

```ts
// Matte: force the bundled copy instead of the Google fallback.
await downloadModel('matte-selfie-multiclass', { baseUrl: '/editor/models/mediapipe' });
createMatteProcessor({ modelPath: '/editor/models/mediapipe/selfie_multiclass_256x256.tflite' });

// Whisper: the installer stores the files under the Hugging Face URLs that
// transformers.js looks up, so a self-hosted install still uses downloadModel.
await downloadModel('whisper-base-timestamped', { allVariants: true });

// Or bypass the cache entirely and let transformers.js read local weights:
await transcribeAudio(audio, sampleRate, {
  allowRemoteModels: false,
  localModelPath: '/editor/models/transformers/',
});
```

`allowRemoteModels: false` makes transformers.js read `localModelPath` (never the network). Make
sure that path exists: a missing file there still returns the index page with status 200, and
transformers.js reports a JSON parse error rather than a 404.

## Offline and service worker interactions

- The PWA precaches the app shell and ignores `public/models/**`, so installing models never bloats
  the app update. Weights live in the cache buckets above instead.
- Worker chunks (`**/*worker*.js`) are not precached; they are fetched on first use and cached by the
  workbox runtime route.
- The bundled MediaPipe/ORT `.wasm` assets are not precached (they are 15 MB and 24 MB). They are
  fetched once when a model first runs and the MediaPipe copy is also stored in `ezdit-models-v2`.
- First-run offline is impossible by definition: at least one online visit is needed to fetch weights
  and (on the WASM path) the ONNX Runtime kernel. After that, caption generation and the webcam matte
  run with the network disconnected.
