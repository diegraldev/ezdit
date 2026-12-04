# Model assets

ezdit runs every model on the device. Nothing is uploaded and no server is involved. Model
binaries are **not committed** (`public/models/` is git-ignored); fetch them once when setting up
a checkout or a deployment.

The files are served from the app origin because the app is cross-origin isolated
(`COOP: same-origin`, `COEP: require-corp`). Same-origin assets need no extra CORS/CORP headers.

## Layout

```
public/models/
├── mediapipe/
│   ├── selfie_multiclass_256x256.tflite
│   └── wasm/
│       ├── vision_wasm_internal.js
│       ├── vision_wasm_internal.wasm
│       ├── vision_wasm_module_internal.js
│       └── vision_wasm_module_internal.wasm
└── transformers/
    └── onnx-community/
        └── whisper-base_timestamped/
            ├── config.json
            ├── generation_config.json
            ├── preprocessor_config.json
            ├── tokenizer.json
            ├── tokenizer_config.json
            ├── vocab.json
            ├── merges.txt
            ├── normalizer.json
            ├── added_tokens.json
            ├── special_tokens_map.json
            └── onnx/
                ├── encoder_model_fp16.onnx
                └── decoder_model_merged_q4.onnx
```

## Webcam matte (MediaPipe)

| Asset                           | Size    | Licence    |
| ------------------------------- | ------- | ---------- |
| `selfie_multiclass_256x256.tflite` | ~16 MB | Apache-2.0 |
| `wasm/vision_wasm_module_internal.{js,wasm}` | ~15 MB | Apache-2.0 |

Copy the runtime that ships with the npm package. The matte worker requests the module/SIMD
variant (`forVisionTasks(path, true)`), which is what works in a module worker; hosting the
non-module pair as well is harmless but not required.

```bash
mkdir -p public/models/mediapipe/wasm
cp -r node_modules/@mediapipe/tasks-vision/wasm/. public/models/mediapipe/wasm/
curl -L -o public/models/mediapipe/selfie_multiclass_256x256.tflite \
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite
```

The editor is served from `/editor/`, so the default URLs are
`/editor/models/mediapipe/wasm` and
`/editor/models/mediapipe/selfie_multiclass_256x256.tflite`; override them with
`createMatteProcessor({ wasmPath, modelPath })`.

## Whisper (transformers.js)

| Asset                                        | Size     | Licence    |
| -------------------------------------------- | -------- | ---------- |
| `onnx/encoder_model_fp16.onnx`               | ~41 MB   | MIT        |
| `onnx/decoder_model_merged_q4.onnx`          | ~124 MB  | MIT        |
| tokenizer + config files                     | ~4 MB    | MIT        |

The default flow downloads `onnx-community/whisper-base_timestamped` from the Hugging Face Hub on
first use and caches it in Cache Storage (`transformers-cache`), so later runs work offline.
`transcribeAudio` exposes `allowRemoteModels` and `localModelPath` to change that.

To self-host instead (no runtime request to huggingface.co), download the files into the layout
above and call:

```ts
await transcribeAudio(audio, sampleRate, {
  allowRemoteModels: false,
  localModelPath: '/editor/models/transformers/',
  language: 'en', // or omit / 'auto'
});
```

```bash
pip install -U huggingface_hub
huggingface-cli download onnx-community/whisper-base_timestamped \
  --include "config.json" "generation_config.json" "preprocessor_config.json" \
            "tokenizer.json" "tokenizer_config.json" "vocab.json" "merges.txt" \
            "normalizer.json" "added_tokens.json" "special_tokens_map.json" \
            "onnx/encoder_model_fp16.onnx" "onnx/decoder_model_merged_q4.onnx" \
  --local-dir public/models/transformers/onnx-community/whisper-base_timestamped
```

If you prefer different quantisation, change the ONNX files and the `dtype` in
`src/ml/workers/transcribe.worker.ts`. The timestamped checkpoint is required for word-level
timings; a plain checkpoint only gives segment timings.

## Offline and storage

- `downloadModel(id)` in `src/ml/models.ts` pre-fetches a model with byte progress. The settings
  UI shows `formatBytes(model.approxBytes)` before asking the user to download.
- Mattes use Cache Storage `ezdit-models-v1`. Whisper writes to transformers.js' own
  `transformers-cache`, so the pipeline finds the weights without a network request.
- If the Cache API is unavailable, downloads fall back to OPFS (`ezdit-models/`).
- The matte worker installs a Cache Storage interceptor, so the model weights and the 15 MB WASM
  binary are served offline. MediaPipe's small ESM loader script is requested by the library
  itself; it is covered by the browser HTTP cache, or by a service-worker route once the PWA
  workstream adds one.
- `isModelCached(id)` reports readiness; `clearModelCache()` frees the space.
- The service worker deliberately ignores `public/models/**`; the app shell updates without
  re-downloading hundreds of megabytes. Models are cached separately as above.
- For export, create the matte processor with `{ offline: true }`: every frame is processed in
  order instead of being throttled to preview fps.
