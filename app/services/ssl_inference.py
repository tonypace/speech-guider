"""Shared SSL AAI prediction helper used by both primary analysis and comparison."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from src.models.aai_adapter import (
    SPEAKER_Z_METADATA,
    aai_to_canonical_state,
    decode_aai_row,
    r4_trajectory_to_canonical_frames,
    r6_representative_canonical_state,
    r6_trajectory_to_canonical_frames,
    representative_aai_pose,
)
from src.services.model_cache import get_ssl_predictor

if TYPE_CHECKING:
    import torch

logger = logging.getLogger(__name__)


class SSLAnalysisError(Exception):
    """Raised when SSL AAI analysis fails unexpectedly."""


def _populate_extras(
    predictor: Any,
    prediction: dict[str, Any],
    extras_out: dict[str, Any],
) -> None:
    from src.models.r5_predictor import R5AAIPredictor
    from src.models.r6_predictor import R6AAIPredictor

    for src_key, dst_key in (
        ("tvs_raw", "tvs_raw"),
        ("tvs_11ch", "tvs_11ch"),
        ("tvs_13ch", "tvs_13ch"),
        ("place_probs_2ch", "place_probs_2ch"),
        ("bypass_43d", "bypass_43d"),
        ("labiodental_retraction", "labiodental_retraction"),
    ):
        tensor_val = prediction.get(src_key)
        if tensor_val is not None:
            extras_out[dst_key] = tensor_val.numpy()

    center_samples = prediction.get("center_samples")
    if center_samples is not None:
        extras_out["center_samples"] = [int(x) for x in center_samples.tolist()]

    parity_capture = prediction.get("parity_capture")
    if parity_capture is not None:
        extras_out["parity_capture"] = parity_capture

    if isinstance(predictor, (R5AAIPredictor, R6AAIPredictor)) and predictor.badges is not None:
        extras_out["r5_badges"] = predictor.badges


def run_ssl_prediction(
    audio_tensor: torch.Tensor,
    sample_rate: int,
    *,
    return_trajectory: bool = False,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    extras_out: dict[str, Any] | None = None,
    capture_parity: bool = False,
    predictor_loader: Callable[[], Any] | None = None,
) -> dict[str, Any]:
    """Load the active SSL predictor and return normalized frames, metadata, and optional state."""
    loader = predictor_loader or get_ssl_predictor
    try:
        predictor = loader()
    except (FileNotFoundError, RuntimeError) as exc:
        logger.exception("SSL predictor could not be loaded")
        raise SSLAnalysisError(f"SSL predictor could not be loaded: {exc}") from exc

    try:
        prediction = predictor.predict_with_metadata(
            audio_tensor,
            sample_rate,
            contact_enabled=contact_enabled,
            capture_parity=capture_parity,
            **(hinter_options or {}),
        )
        tvs_array = prediction["tvs"].numpy()
        ssl_meta: dict[str, Any] = prediction.get("metadata") or {}
        if extras_out is not None:
            _populate_extras(predictor, prediction, extras_out)

        frames: list[dict[str, float]] | None = None
        tvs_13ch_tensor = prediction.get("tvs_13ch")
        if tvs_13ch_tensor is not None:
            tvs_13ch_array = tvs_13ch_tensor.numpy()
            animation_state = r6_representative_canonical_state(tvs_13ch_array)
            if return_trajectory:
                sibilance_tensor = prediction.get("sibilance")
                sibilance_array = sibilance_tensor.numpy() if sibilance_tensor is not None else None
                frames = r6_trajectory_to_canonical_frames(
                    tvs_13ch_array, sibilance=sibilance_array
                )
        else:
            pose = (
                decode_aai_row(tvs_array[0])
                if len(tvs_array) == 1
                else representative_aai_pose(
                    tvs_array, normalization=SPEAKER_Z_METADATA.normalization
                )
            )
            animation_state = aai_to_canonical_state(pose, metadata=SPEAKER_Z_METADATA)

            if return_trajectory:
                labiodental_tensor = prediction.get("labiodental_retraction")
                labiodental_array = (
                    labiodental_tensor.numpy() if labiodental_tensor is not None else None
                )
                sibilance_tensor = prediction.get("sibilance")
                sibilance_array = sibilance_tensor.numpy() if sibilance_tensor is not None else None
                tip_pitch_tensor = prediction.get("tongue_tip_pitch")
                blcl_tensor = prediction.get("tongue_blade_constriction_location")
                blcd_tensor = prediction.get("tongue_blade_constriction_degree")
                frames = r4_trajectory_to_canonical_frames(
                    tvs_array,
                    labiodental_array,
                    sibilance=sibilance_array,
                    tongue_tip_pitch=tip_pitch_tensor.numpy()
                    if tip_pitch_tensor is not None
                    else None,
                    tongue_blade_constriction_location=(
                        blcl_tensor.numpy() if blcl_tensor is not None else None
                    ),
                    tongue_blade_constriction_degree=(
                        blcd_tensor.numpy() if blcd_tensor is not None else None
                    ),
                )

        return {
            "animation_state": animation_state,
            "frames": frames,
            "metadata": ssl_meta,
            "device": getattr(predictor, "device", None),
            "parity_capture": prediction.get("parity_capture"),
        }
    except Exception as exc:
        logger.exception("Articulatory prediction failed")
        raise SSLAnalysisError(f"SSL AAI prediction failed: {exc}") from exc


def try_primary_ssl_analysis(
    audio_tensor: torch.Tensor,
    sample_rate: int,
    return_trajectory: bool = False,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    extras_out: dict[str, Any] | None = None,
    capture_parity: bool = False,
    *,
    predictor_loader: Callable[[], Any] | None = None,
) -> tuple[dict[str, float], list[dict[str, float]] | None, dict[str, Any]]:
    """Compatibility tuple interface returning `(animation_state, ssl_trajectory, ssl_meta)`."""
    try:
        res = run_ssl_prediction(
            audio_tensor,
            sample_rate,
            return_trajectory=return_trajectory,
            contact_enabled=contact_enabled,
            hinter_options=hinter_options,
            extras_out=extras_out,
            capture_parity=capture_parity,
            predictor_loader=predictor_loader,
        )
    except SSLAnalysisError as exc:
        logger.warning("[try_primary_ssl_analysis] SSL AAI path failed: %s", exc)
        raise

    return res["animation_state"], res["frames"], res["metadata"]
