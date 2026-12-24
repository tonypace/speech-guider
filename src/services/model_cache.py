"""Shared model caching for the R6 articulatory predictor and forced aligner."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from threading import Lock
from typing import TYPE_CHECKING, Any, Literal, cast

from src.services.desktop_assets import (
    DEFAULT_R6_BUNDLE,
    asset_override,
    has_r6_bundle,
)

if TYPE_CHECKING:
    from src.models.alignment import ForcedAligner
    from src.models.r6_predictor import R6AAIPredictor as R6AAIPredictorType

logger = logging.getLogger(__name__)

R6AAIPredictor: Any = None
_cached_ssl_predictor: Any = None
_cached_forced_aligner: Any = None
_model_lock = Lock()
_aligner_lock = Lock()


def _resolve_r6_bundle_path() -> Path:
    configured = asset_override("R6_BUNDLE_PATH", "r6")
    return Path(configured or DEFAULT_R6_BUNDLE).expanduser().resolve()


def _has_r6_bundle(bundle: Path) -> bool:
    return has_r6_bundle(bundle)


def resolve_ssl_model_version() -> Literal["r6"]:
    """Validate optional `SSL_AAI_MODEL_VERSION` env var for the R6-only runtime."""
    requested = os.getenv("SSL_AAI_MODEL_VERSION", "auto").strip().lower()
    if requested in {"auto", "r6"}:
        return "r6"
    raise ValueError(
        f"SSL_AAI_MODEL_VERSION must be 'auto' or 'r6' (R4/R5 removed), got {requested!r}"
    )


def reset_model_cache() -> None:
    """Release cached predictor and forced-aligner instances (used by tests)."""
    global _cached_ssl_predictor, _cached_forced_aligner
    with _model_lock:
        if _cached_ssl_predictor is not None:
            _cached_ssl_predictor.cleanup()
        _cached_ssl_predictor = None
    with _aligner_lock:
        if _cached_forced_aligner is not None and hasattr(_cached_forced_aligner, "cleanup"):
            _cached_forced_aligner.cleanup()
        _cached_forced_aligner = None


def get_ssl_predictor() -> R6AAIPredictorType:
    """Get or create cached R6 articulatory predictor instance."""
    global _cached_ssl_predictor
    resolve_ssl_model_version()
    with _model_lock:
        if _cached_ssl_predictor is not None:
            return cast("R6AAIPredictorType", _cached_ssl_predictor)
        if R6AAIPredictor is None:
            from src.models.r6_predictor import R6AAIPredictor as R6PredictorCls

            r6_cls = R6PredictorCls
        else:
            r6_cls = R6AAIPredictor

        predictor = r6_cls(bundle_path=_resolve_r6_bundle_path())
        predictor.load()
        _cached_ssl_predictor = predictor
        logger.info("[model_cache] R6 predictor initialized and cached.")
        return cast("R6AAIPredictorType", _cached_ssl_predictor)


def get_forced_aligner() -> ForcedAligner:
    """Get or create cached mHuBERT-147 + ctc_v1 ForcedAligner instance."""
    global _cached_forced_aligner
    from src.models.alignment import ForcedAligner

    with _aligner_lock:
        if _cached_forced_aligner is None:
            bundle = asset_override("MHUBERT_BUNDLE_PATH", "mhubert-147")
            aligner = ForcedAligner(bundle_path=bundle)
            aligner.load()
            _cached_forced_aligner = aligner
            logger.info("[model_cache] mHuBERT-147 ForcedAligner initialized and cached.")
        return cast(ForcedAligner, _cached_forced_aligner)


def get_ssl_cache_identity() -> dict[str, object]:
    """Identify loaded R6 assets, or configured assets before lazy loading."""
    from src.audio.reference_tts import file_identity

    resolve_ssl_model_version()
    with _model_lock:
        predictor = _cached_ssl_predictor
        r6_bundle = (
            (predictor.bundle_path if predictor else _resolve_r6_bundle_path())
            .expanduser()
            .resolve()
        )
        backend = (
            predictor.active_backend
            if predictor
            else os.getenv("R6_RUNTIME_BACKEND", "auto").strip().lower()
        )
        seam_blend = (
            predictor.seam_blend if predictor else os.getenv("R6_SEAM_BLEND", "ov2").strip().lower()
        )

    def _opt_identity(path: Path) -> object:
        return file_identity(path) if path.is_file() else "unavailable"

    return {
        "pipeline": "mhubert-l8-r6-v3-1-stateful",
        "model_version": "r6",
        "runtime_backend": backend,
        "seam_blend": seam_blend,
        "contract": _opt_identity(r6_bundle / "configs" / "r6_streaming_contract.json"),
        "sha256sums": _opt_identity(r6_bundle / "SHA256SUMS"),
        "decoder_ts": _opt_identity(r6_bundle / "torchscript" / "r6_bypass_decoder.ts.pt"),
        "e2e_ts": _opt_identity(r6_bundle / "torchscript" / "r6_end_to_end.ts.pt"),
        "e2e_onnx": _opt_identity(r6_bundle / "onnx" / "r6_end_to_end.onnx"),
        "coreml_mhubert_fp16": _opt_identity(
            r6_bundle / "coreml_fp16" / "r6_mhubert_l8.mlpackage" / "Manifest.json"
        ),
        "coreml_mhubert_fp32": _opt_identity(
            r6_bundle / "coreml_fp32" / "r6_mhubert_l8.mlpackage" / "Manifest.json"
        ),
    }
