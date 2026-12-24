"""Contract validation, checksum verification, and backend loading for R6 bundles."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import torch

from src.models.r6_postprocess import R6_CHANNELS_13, VALID_SEAM_BLENDS
from src.models.ssl_common import parse_sha256sums, sha256_file

SAMPLE_RATE = 16000
FRAME_RATE = 50
HOP_SAMPLES = 1600
WINDOW_SAMPLES = 19200
LOOKAHEAD_SAMPLES = 1600
FEATURE_FRAMES = 59
BYPASS_DIM = 43


def validate_r6_contract(bundle_path: Path) -> dict[str, Any]:
    """Load and validate ``configs/r6_streaming_contract.json`` inside an R6 bundle."""
    contract_path = bundle_path / "configs" / "r6_streaming_contract.json"
    if not contract_path.is_file():
        raise FileNotFoundError(f"R6 streaming contract not found: {contract_path}")
    contract = json.loads(contract_path.read_text(encoding="utf-8"))
    if not isinstance(contract, dict):
        raise ValueError("Unsupported R6 streaming contract")
    export_slice = contract.get("export_slice")
    seam_default = str(contract.get("seam_blend", "ov2"))
    rms_floor = contract.get("rms_floor_dbfs", -55.0)
    if (
        contract.get("format_version") != "r6_streaming_contract_v1"
        or contract.get("sample_rate_hz") != SAMPLE_RATE
        or contract.get("frame_rate_hz") != FRAME_RATE
        or contract.get("hop_samples") != HOP_SAMPLES
        or contract.get("window_samples") != WINDOW_SAMPLES
        or contract.get("lookahead_samples") != LOOKAHEAD_SAMPLES
        or contract.get("feature_frames") != FEATURE_FRAMES
        or contract.get("committed_slice") != [49, 54]
        or (export_slice is not None and export_slice != [49, 56])
        or contract.get("do_normalize_waveform") is not False
        or seam_default not in VALID_SEAM_BLENDS
        or tuple(contract.get("channels_13", ())) != R6_CHANNELS_13
        or contract.get("bypass_dim") != BYPASS_DIM
        or isinstance(rms_floor, bool)
        or not isinstance(rms_floor, int | float)
        or not np.isfinite(float(rms_floor))
    ):
        raise ValueError("Unsupported R6 streaming contract")
    return contract


def verify_r6_checksums(
    bundle_path: Path, rel_paths: tuple[str, ...], *, verify_checksums: bool = True
) -> None:
    """Verify SHA-256 digests of requested bundle artifacts against ``SHA256SUMS``."""
    if not verify_checksums:
        return
    sums_path = bundle_path / "SHA256SUMS"
    if not sums_path.is_file():
        raise FileNotFoundError(f"R6 SHA256SUMS not found: {sums_path}")
    hashes = parse_sha256sums(sums_path)
    for rel in rel_paths:
        target = bundle_path / rel
        if rel not in hashes:
            raise ValueError(f"R6 artifact missing from SHA256SUMS: {rel}")
        if not target.is_file():
            raise FileNotFoundError(f"R6 artifact missing: {target}")
        if sha256_file(target) != hashes[rel]:
            raise ValueError(f"R6 checksum mismatch for {rel}")


def find_coreml_package(
    bundle_path: Path,
    contract: dict[str, Any] | None = None,
    requested_precision: str | None = None,
) -> tuple[Path, str] | None:
    """Return ``(mlpackage_path, precision)`` respecting requested or contract preference."""
    if requested_precision is not None:
        order: tuple[str, ...] = (
            ("fp16", "fp32") if requested_precision == "fp16" else ("fp32", "fp16")
        )
    else:
        pref = str((contract or {}).get("coreml_precision", "")).strip().lower()
        order = ("fp16", "fp32") if pref != "fp32" else ("fp32", "fp16")
    for precision in order:
        pkg = bundle_path / f"coreml_{precision}" / "r6_mhubert_l8.mlpackage"
        if (pkg / "Manifest.json").is_file():
            return pkg, precision
    return None


def coreml_available(
    bundle_path: Path,
    contract: dict[str, Any] | None = None,
    requested_precision: str | None = None,
) -> bool:
    """Return whether Core ML split encoder/decoder artifacts and ``coremltools`` exist."""
    dec = bundle_path / "torchscript" / "r6_bypass_decoder.ts.pt"
    if find_coreml_package(bundle_path, contract, requested_precision) is None or not dec.is_file():
        return False
    try:
        import coremltools  # type: ignore[import-untyped]  # noqa: F401
    except ImportError:
        return False
    return True


def onnx_available(bundle_path: Path) -> bool:
    """Return whether the ONNX bundle artifact and ``onnxruntime`` exist."""
    onnx_path = bundle_path / "onnx" / "r6_end_to_end.onnx"
    if not onnx_path.is_file():
        return False
    try:
        import onnxruntime  # type: ignore[import-not-found]  # noqa: F401
    except ImportError:
        return False
    return True


def resolve_coreml_compute_units(ct_module: Any, compute_units_name: str) -> Any:
    """Translate ``R6_COREML_COMPUTE_UNITS`` string into a ``coremltools.ComputeUnit``."""
    mapping = {
        "ALL": ct_module.ComputeUnit.ALL,
        "CPU_AND_GPU": ct_module.ComputeUnit.CPU_AND_GPU,
        "CPU_AND_NE": ct_module.ComputeUnit.CPU_AND_NE,
        "CPU_ONLY": ct_module.ComputeUnit.CPU_ONLY,
    }
    if compute_units_name not in mapping:
        raise ValueError(f"Unsupported R6_COREML_COMPUTE_UNITS: {compute_units_name!r}")
    return mapping[compute_units_name]


def _empty_backend_state() -> dict[str, Any]:
    return {
        "coreml_encoder": None,
        "ts_decoder": None,
        "ts_e2e": None,
        "onnx_session": None,
        "encoder_path": None,
        "decoder_path": None,
        "encoder_precision": "fp32",
        "coreml_version": None,
        "fallback_reason": None,
    }


def _load_coreml_split(
    bundle_path: Path,
    contract: dict[str, Any],
    to_verify: list[str],
    *,
    requested_precision: str | None,
    compute_units_name: str,
    verify_checksums: bool,
) -> dict[str, Any]:
    import coremltools as ct  # type: ignore[import-untyped]

    pkg_info = find_coreml_package(bundle_path, contract, requested_precision)
    if pkg_info is None:
        raise FileNotFoundError(f"R6 Core ML package not found under {bundle_path}")
    pkg, encoder_precision = pkg_info
    dec_path = bundle_path / "torchscript" / "r6_bypass_decoder.ts.pt"
    to_verify.append("torchscript/r6_bypass_decoder.ts.pt")
    verify_r6_checksums(bundle_path, tuple(to_verify), verify_checksums=verify_checksums)
    cu = resolve_coreml_compute_units(ct, compute_units_name)
    state = _empty_backend_state()
    state.update(
        coreml_encoder=ct.models.MLModel(str(pkg), compute_units=cu),
        ts_decoder=torch.jit.load(str(dec_path), map_location="cpu").eval(),
        encoder_path=pkg,
        decoder_path=dec_path,
        encoder_precision=encoder_precision,
        coreml_version=str(getattr(ct, "__version__", "")) or None,
        active_backend="coreml_split",
        device_label=f"coreml:{compute_units_name}",
    )
    return state


def _load_onnx(
    bundle_path: Path,
    to_verify: list[str],
    *,
    requested_backend: str,
    verify_checksums: bool,
) -> dict[str, Any]:
    import onnxruntime as ort  # type: ignore[import-not-found]

    onnx_rel = "onnx/r6_end_to_end.onnx"
    onnx_path = bundle_path / onnx_rel
    to_verify.append(onnx_rel)
    verify_r6_checksums(bundle_path, tuple(to_verify), verify_checksums=verify_checksums)
    state = _empty_backend_state()
    state.update(
        onnx_session=ort.InferenceSession(str(onnx_path)),
        decoder_path=onnx_path,
        fallback_reason=(
            "coreml_and_torchscript_unavailable_used_onnx" if requested_backend == "auto" else None
        ),
        active_backend="onnx",
        device_label="onnx",
    )
    return state


def _load_torchscript(
    bundle_path: Path,
    to_verify: list[str],
    *,
    requested_backend: str,
    verify_checksums: bool,
) -> dict[str, Any]:
    e2e_rel = "torchscript/r6_end_to_end.ts.pt"
    to_verify.append(e2e_rel)
    verify_r6_checksums(bundle_path, tuple(to_verify), verify_checksums=verify_checksums)
    e2e_path = bundle_path / e2e_rel
    state = _empty_backend_state()
    state.update(
        ts_e2e=torch.jit.load(str(e2e_path), map_location="cpu").eval(),
        decoder_path=e2e_path,
        fallback_reason=(
            "coreml_unavailable_used_torchscript" if requested_backend == "auto" else None
        ),
        active_backend="torchscript",
        device_label="cpu",
    )
    return state


def load_r6_backend_artifacts(
    bundle_path: Path,
    contract: dict[str, Any],
    to_verify: list[str],
    *,
    requested_backend: str,
    requested_precision: str | None,
    compute_units_name: str,
    verify_checksums: bool,
) -> dict[str, Any]:
    """Select, verify, and load the active R6 backend runtime artifacts."""
    use_coreml = requested_backend == "coreml_split" or (
        requested_backend == "auto" and coreml_available(bundle_path, contract, requested_precision)
    )
    if use_coreml:
        return _load_coreml_split(
            bundle_path,
            contract,
            to_verify,
            requested_precision=requested_precision,
            compute_units_name=compute_units_name,
            verify_checksums=verify_checksums,
        )
    use_onnx = requested_backend == "onnx" or (
        requested_backend == "auto"
        and not (bundle_path / "torchscript" / "r6_end_to_end.ts.pt").is_file()
        and onnx_available(bundle_path)
    )
    if use_onnx:
        return _load_onnx(
            bundle_path,
            to_verify,
            requested_backend=requested_backend,
            verify_checksums=verify_checksums,
        )
    return _load_torchscript(
        bundle_path,
        to_verify,
        requested_backend=requested_backend,
        verify_checksums=verify_checksums,
    )
