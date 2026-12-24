# R6 Articulatory Model Integration (`R6_CoreML_Export_v1`)

Analysis and Comparison Lab support the R6 streaming articulatory bundle (`external/R6_CoreML_Export_v1/`) with automatic precedence `R6 > R5 > R4` when `SSL_AAI_MODEL_VERSION=auto`.

## Model & Streaming Contract
- **Encoder:** `utter-project/mHuBERT-147` layers 1–8 (`do_normalize = false`, `rms_floor_dbfs = -55.0` — raw unnormalized mono float32 audio in `[-1, 1]`) + 43-d `StaticConvAcousticBypass`.
- **Temporal Trunk & Head:** `StatefulStreamingTrunk` (`3b_stateful`) + 32-bin `HL-Gauss` distributional head + optional Stage 4 dental/labiodental place heads + optional Stage 5 realization badges (`weights/realization_badges_r6_v1.json`).
- **Replay windowing:** 16,000 Hz mono, `19,200`-sample window (1.2 s), `1,600`-sample hop (100 ms), `1,600`-sample lookahead (100 ms), committed slice `[49:54]` (5 frames per hop at 50 Hz, frame centers `160 + 320 * frame_index`). Supports 59-frame full windows, 7-frame pre-sliced hop exports (`[5 committed + 2 lookahead]`), and 5-frame packets (`seam_blend = "none"`), with causal 2-frame overlap-add stitching (`seam_blend = "ov2"`, 0 ms added latency).
- **Outputs (`13` channels, `thirteen_channel_physical_arc_v3`):**
  - `LP, LA, LAB_RET, APX_S, APX_CD, APX_PITCH, BLCL, BLCD, TBCL, TBCD, VEL, GLO, LAT`
  - Projected by name (never raw `[:, :9]` slicing) into the 13-channel SVG renderer (`BLCL/BLCD` tongue blade, `APX_PITCH` tip curl/tilt, `LAB_RET` labiodental retraction).
  - `43`-dim unnormalized acoustic bypass (`bypass_43d`, never overlap-blended across hops).

## Apple Silicon Desktop Default & R6-Lite Quantization Path
- **Desktop macOS default (`convert_r6_coreml.py --precision fp32`):** Uses hybrid **Core ML FP32** `coreml_fp32/r6_mhubert_l8.mlpackage` paired with CPU TorchScript `torchscript/r6_bypass_decoder.ts.pt` (`silence_control` `oral_mae = 2.4e-6`, `p50 = 19.79 ms`, `p95 = 21.28 ms`).
- **R6-Lite mixed-FP16 stepping stone (`convert_r6_coreml.py --precision fp16`):** Keeps the 7-layer waveform CNN (`conv`), positional conv, and normalization/variance/reduction ops in FP32 while casting Transformer `linear`/`matmul` ops to FP16 toward future INT8 quantization. Enforces Pitfall 4-1's `silence_control` gate (`oral_mae < 0.01`, `max_diff < 0.05` across all bundled fixtures). Verified on `R6_CoreML_Export_v1` across all 6 fixtures: `silence_control` `stitched_oral_mae = 3.03e-4`, `mean_stitched_13ch_mae = 9.53e-5`, `worst_stitched_max_diff = 3.37e-3`, `ALL` `p50 = 15.71 ms / p95 = 18.31 ms`, `CPU_AND_GPU` `p50 = 12.07 ms / p95 = 12.98 ms`.
- **Fallback (`R6_RUNTIME_BACKEND=torchscript` or `onnx`):** Under `auto`, falls back `coreml_split > torchscript > onnx` using `torchscript/r6_end_to_end.ts.pt` on CPU or `onnx/r6_end_to_end.onnx` via `onnxruntime`.

## Environment Variables
| Variable | Default | Behavior |
| --- | --- | --- |
| `SSL_AAI_MODEL_VERSION` | `auto` | `auto` selects `r6 > r5 > r4` by bundle availability (explicit `R6_BUNDLE_PATH` / `R5_BUNDLE_PATH` / `SSL_AAI_BUNDLE_PATH` overrides win); set `r6`, `r5`, or `r4` to force. |
| `R6_BUNDLE_PATH` | `external/R6_CoreML_Export_v1` | Overrides the R6 bundle directory. |
| `R6_RUNTIME_BACKEND` | `auto` | `auto`, `coreml_split`, `torchscript`, or `onnx`. |
| `R6_COREML_COMPUTE_UNITS` | `ALL` | `ALL`, `CPU_AND_GPU`, `CPU_AND_NE`, or `CPU_ONLY`. |
| `R6_COREML_PRECISION` | contract / `fp16` fallback | Optional override (`fp16` or `fp32`) when both Core ML packages are staged. |
| `R6_SEAM_BLEND` | `ov2` | `ov2` (causal 2-frame overlap-add) or `none`. |
