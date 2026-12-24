#!/usr/bin/env python3
"""Convert R6's mHuBERT-147 L1..L8 TorchScript graph to Core ML (.mlpackage).

Pairs Core ML (`mlprogram`, macOS 15+, ComputeUnit.ALL) for `r6_mhubert_l8`
with CPU TorchScript `r6_bypass_decoder.ts.pt`, verifies numerical parity
against all bundled fixtures (both raw committed 13ch and ov2-stitched
place-gated 13ch), and benchmarks `ALL` vs `CPU_AND_GPU`.

Defaults to `fp32` for desktop macOS safety (matching `convert_r5_coreml.py`).
With `--precision fp16`, uses selective mixed-FP16 as the R6-Lite quantization
stepping stone toward INT8: the waveform CNN (`conv`), positional conv, and
normalization/variance/reduction ops stay in FP32 while Transformer
`linear`/`matmul` ops run in FP16, passing Pitfall 4-1's `silence_control`
`oral_mae < 0.01` gate.
"""

from __future__ import annotations

import argparse
import json
import shutil
import time
from pathlib import Path
from typing import Any

import coremltools as ct  # type: ignore[import-untyped]
import numpy as np
import torch


def _stitch_ov2(arr: np.ndarray) -> np.ndarray:
    if len(arr) == 0:
        return np.zeros((0, arr.shape[-1]), dtype=np.float32)
    out: list[np.ndarray] = []
    for k in range(len(arr)):
        hop = arr[k, :5].astype(np.float32, copy=True)
        if k > 0:
            hop[0] = (2.0 / 3.0) * arr[k - 1, 5] + (1.0 / 3.0) * hop[0]
            hop[1] = (1.0 / 3.0) * arr[k - 1, 6] + (2.0 / 3.0) * hop[1]
        out.append(hop)
    return np.concatenate(out, axis=0)


def _apply_place_heads(
    stitched_13: np.ndarray,
    stitched_p2: np.ndarray,
    *,
    dental_threshold: float,
    labiodental_threshold: float,
) -> np.ndarray:
    out = stitched_13.copy()
    p_dent = stitched_p2[:, 0]
    p_lab = stitched_p2[:, 1]
    a_dent = np.clip((p_dent - dental_threshold) / max(1e-6, 1.0 - dental_threshold), 0.0, 1.0)
    a_lab = np.clip(
        (p_lab - labiodental_threshold) / max(1e-6, 1.0 - labiodental_threshold), 0.0, 1.0
    )
    out[:, 3] = np.where(out[:, 3] > 0.06, out[:, 3] * (1.0 - a_dent) + 0.06 * a_dent, out[:, 3])
    out[:, 4] = np.where(out[:, 4] > 0.14, out[:, 4] * (1.0 - a_dent) + 0.14 * a_dent, out[:, 4])
    out[:, 2] = np.maximum(np.maximum(out[:, 2], 0.0), 0.85 * a_lab)
    return out


def _build_compute_precision(precision: str) -> Any:
    if precision == "fp32":
        return ct.precision.FLOAT32
    # Keep waveform/positional convs, normalization, and low-energy variance/reduction ops
    # in FP32 to prevent silence-segment drift while running Transformer linear/matmul in FP16.
    fp32_ops = {
        "conv",
        "layer_norm",
        "instance_norm",
        "reduce_mean",
        "reduce_sum",
        "sqrt",
        "rsqrt",
        "pow",
        "real_div",
        "maximum",
        "minimum",
        "clip",
    }
    return ct.transform.FP16ComputePrecision(op_selector=lambda op: op.op_type not in fp32_ops)


def convert_and_benchmark(
    bundle_dir: Path,
    *,
    precision: str = "fp32",
    warmup_hops: int = 10,
    bench_hops: int = 40,
) -> dict[str, Any]:
    if precision not in {"fp16", "fp32"}:
        raise ValueError(f"Unsupported precision: {precision!r}")
    compute_precision = _build_compute_precision(precision)

    out_dir = bundle_dir / f"coreml_{precision}"
    pkg_path = out_dir / "r6_mhubert_l8.mlpackage"
    if pkg_path.exists():
        shutil.rmtree(pkg_path)
    out_dir.mkdir(parents=True, exist_ok=True)

    contract = json.loads(
        (bundle_dir / "configs" / "r6_streaming_contract.json").read_text(encoding="utf-8")
    )
    place_cfg = contract.get("place_head", {})
    dental_thr = float(place_cfg.get("dental_threshold", 0.85))
    lab_thr = float(place_cfg.get("labiodental_threshold", 0.75))

    ts_dir = bundle_dir / "torchscript"
    traced_encoder = torch.jit.load(str(ts_dir / "r6_mhubert_l8.ts.pt"), map_location="cpu").eval()
    mlmodel = ct.convert(
        traced_encoder,
        convert_to="mlprogram",
        minimum_deployment_target=ct.target.macOS15,
        compute_precision=compute_precision,
        compute_units=ct.ComputeUnit.ALL,
        inputs=[ct.TensorType(name="raw_window", shape=(1, 19200), dtype=np.float32)],
        outputs=[ct.TensorType(name="ssl_layers", dtype=np.float32)],
    )
    mlmodel.save(str(pkg_path))

    decoder = torch.jit.load(str(ts_dir / "r6_bypass_decoder.ts.pt"), map_location="cpu").eval()
    fman = json.loads(
        (bundle_dir / "fixtures" / "fixtures_manifest.json").read_text(encoding="utf-8")
    )
    fixture_metrics: dict[str, dict[str, float]] = {}
    raw_maes: list[float] = []
    stitched_maes: list[float] = []
    max_diffs: list[float] = []
    stitched_max_diffs: list[float] = []

    with torch.inference_mode():
        for fix in fman["fixtures"]:
            fdir = bundle_dir / "fixtures" / fix["name"]
            wins = np.load(fdir / "raw_windows.npy")
            ref_13 = np.load(fdir / "ref_committed_13ch.npy")
            ref_ov = np.load(fdir / "ref_stitched_ov2_13ch.npy")
            preds_13: list[np.ndarray] = []
            preds_p2: list[np.ndarray] = []
            for i in range(len(wins)):
                x = wins[i : i + 1]
                ssl = mlmodel.predict({"raw_window": x})["ssl_layers"].astype(np.float32)
                o13, _, op2 = decoder(torch.from_numpy(x), torch.from_numpy(ssl))
                preds_13.append(o13.numpy()[0])
                preds_p2.append(op2.numpy()[0])
            sp13 = np.stack(preds_13, axis=0)
            spp2 = np.stack(preds_p2, axis=0)
            if not np.isfinite(sp13).all() or not np.isfinite(spp2).all():
                raise RuntimeError(f"Non-finite output on fixture {fix['name']}")
            raw_mae = float(np.mean(np.abs(sp13 - ref_13)))
            max_diff = float(np.max(np.abs(sp13 - ref_13)))

            stitched_13 = _stitch_ov2(sp13)[: len(ref_ov)]
            stitched_p2 = _stitch_ov2(spp2)[: len(ref_ov)]
            gated_13 = _apply_place_heads(
                stitched_13,
                stitched_p2,
                dental_threshold=dental_thr,
                labiodental_threshold=lab_thr,
            )
            stitched_mae = float(np.mean(np.abs(gated_13 - ref_ov)))
            stitched_max = float(np.max(np.abs(gated_13 - ref_ov)))
            oral_mae = float(
                np.mean(
                    np.abs(
                        gated_13[:, [0, 1, 3, 4, 6, 7, 8, 9]] - ref_ov[:, [0, 1, 3, 4, 6, 7, 8, 9]]
                    )
                )
            )
            mae_limit = 0.01 if precision == "fp16" else 1e-4
            max_limit = 0.05 if precision == "fp16" else 1e-2
            if oral_mae >= mae_limit or stitched_max >= max_limit:
                raise RuntimeError(
                    f"Parity gate failed on {fix['name']}: oral_mae={oral_mae:.6f} (limit {mae_limit}), max_diff={stitched_max:.6f} (limit {max_limit})"
                )
            raw_maes.append(raw_mae)
            stitched_maes.append(stitched_mae)
            max_diffs.append(max_diff)
            stitched_max_diffs.append(stitched_max)
            fixture_metrics[fix["name"]] = {
                "raw_13ch_mae": round(raw_mae, 7),
                "raw_13ch_max_diff": round(max_diff, 7),
                "stitched_13ch_mae": round(stitched_mae, 7),
                "stitched_oral_mae": round(oral_mae, 7),
                "stitched_13ch_max_diff": round(stitched_max, 7),
            }

    dummy = np.zeros((1, 19200), dtype=np.float32)
    benchmarks: dict[str, dict[str, float | bool]] = {}
    for cu_name, cu in (("ALL", ct.ComputeUnit.ALL), ("CPU_AND_GPU", ct.ComputeUnit.CPU_AND_GPU)):
        cu_model = ct.models.MLModel(str(pkg_path), compute_units=cu)
        for _ in range(warmup_hops):
            ssl = cu_model.predict({"raw_window": dummy})["ssl_layers"].astype(np.float32)
            with torch.inference_mode():
                decoder(torch.from_numpy(dummy), torch.from_numpy(ssl))
        lats: list[float] = []
        for _ in range(bench_hops):
            t0 = time.perf_counter()
            ssl = cu_model.predict({"raw_window": dummy})["ssl_layers"].astype(np.float32)
            with torch.inference_mode():
                decoder(torch.from_numpy(dummy), torch.from_numpy(ssl))
            lats.append((time.perf_counter() - t0) * 1000.0)
        arr = np.asarray(lats)
        benchmarks[cu_name] = {
            "p50_ms": round(float(np.percentile(arr, 50)), 2),
            "p95_ms": round(float(np.percentile(arr, 95)), 2),
            "p99_ms": round(float(np.percentile(arr, 99)), 2),
            "meets_proxy_60ms_p95": bool(np.percentile(arr, 95) < 60.0),
        }

    report: dict[str, Any] = {
        "pipeline": f"coreml_{precision}_mhubert_l8_plus_cpu_bypass_decoder",
        "precision": precision,
        "mean_raw_13ch_mae": round(float(np.mean(raw_maes)), 7),
        "mean_stitched_13ch_mae": round(float(np.mean(stitched_maes)), 7),
        "worst_raw_max_diff": round(float(max(max_diffs)), 7),
        "worst_stitched_max_diff": round(float(max(stitched_max_diffs)), 7),
        "fixtures": fixture_metrics,
        "benchmarks": benchmarks,
    }
    (out_dir / "coreml_parity_bench.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "external" / "R6_CoreML_Export_v1",
    )
    parser.add_argument("--precision", choices=("fp16", "fp32"), default="fp32")
    parser.add_argument("--warmup-hops", type=int, default=10)
    parser.add_argument("--bench-hops", type=int, default=40)
    args = parser.parse_args()
    report = convert_and_benchmark(
        args.bundle_dir.expanduser().resolve(),
        precision=args.precision,
        warmup_hops=args.warmup_hops,
        bench_hops=args.bench_hops,
    )
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
