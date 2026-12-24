"""Orchestration for the 4-stage pronunciation, alignment, and prosody analysis pipeline."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from app.api.sse import send_progress_update
from app.services.analysis_serialization import (
    extract_aligned_intervals,
    generate_comprehensive_feedback,
    serialize_alignment,
    serialize_prosody,
)
from app.services.analysis_stages import (
    _run_alignment_blocking,
)
from app.services.analysis_stages import (
    extract_acoustic_vowel_intervals as extract_acoustic_vowel_intervals,
)
from app.services.analysis_stages import (
    inspect_audio_file_meta as inspect_audio_file_meta,
)
from app.services.analysis_stages import (
    load_and_preprocess_audio as load_and_preprocess_audio,
)
from app.services.concurrency import run_blocking
from app.services.parity_trace import (
    compute_audio_quality_telemetry,
    get_app_commit,
    get_app_version,
    get_renderer_sha256,
    parity_trace_store,
)
from app.services.ssl_inference import SSLAnalysisError, try_primary_ssl_analysis
from src.models.ssl_common import (
    DEFAULT_SSL_FEATURE_CONFIG,
    clear_torch_device_cache,
    get_best_torch_device,
)
from src.services.model_cache import get_forced_aligner

if TYPE_CHECKING:
    import torch

logger = logging.getLogger(__name__)
MAX_AUDIO_DURATION_SECONDS = 120.0


def _register_analysis_parity(
    *,
    capture_parity: bool,
    ssl_extras: dict[str, Any],
    ssl_meta: dict[str, Any],
    ssl_animation_state: dict[str, float] | None,
    ssl_error: str | None,
    view: str,
    side: str,
    audio_sha256: str,
    preprocessing: dict[str, Any],
) -> tuple[str | None, dict[str, Any] | None, str | None]:
    if not capture_parity:
        return None, None, None
    parity_capture = ssl_extras.get("parity_capture")
    if isinstance(parity_capture, dict):
        stream_id, summary = parity_trace_store.register_capture(
            view=view,
            side=side,
            parity_capture=parity_capture,
            audio_sha256=audio_sha256,
            preprocessing=preprocessing,
            display={"playback_rate": 1.0, "reference_source": None},
        )
        return stream_id, summary, None
    model_ver = ssl_meta.get("model_version", "unknown")
    reason = (
        f"Active articulatory model is {model_ver}, not R6."
        if ssl_animation_state is not None
        else (ssl_error or "Articulatory inference did not complete.")
    )
    return None, None, reason


def _serialize_trajectory(
    ssl_trajectory: list[dict[str, float]] | None,
    ssl_extras: dict[str, Any],
) -> dict[str, Any] | None:
    if not ssl_trajectory:
        return None
    center_samples = ssl_extras.get("center_samples") or [
        idx * 320 + 160 for idx in range(len(ssl_trajectory))
    ]
    return {
        "frame_rate": DEFAULT_SSL_FEATURE_CONFIG.frame_rate,
        "frame_count": len(ssl_trajectory),
        "center_samples": center_samples,
        "frames": ssl_trajectory,
    }


async def _gather_native_analysis(
    audio_path: str,
    audio_context: Any,
    audio_tensor: torch.Tensor,
    sample_rate: int,
    effective_target_text: str,
    total_duration: float,
    job_id: str,
    *,
    capture_parity: bool,
    auto_detect: bool,
    ssl_analysis_fn: Callable[..., Any],
    get_forced_aligner_fn: Callable[[], Any],
    ssl_extras: dict[str, Any],
) -> tuple[Any, Any, Any]:
    def _run_ssl_blocking() -> tuple[
        dict[str, float] | None,
        list[dict[str, float]] | None,
        dict[str, Any],
        str | None,
    ]:
        try:
            anim, traj, meta = ssl_analysis_fn(
                audio_tensor, sample_rate, True, ssl_extras, capture_parity
            )
            return anim, traj, meta, None
        except SSLAnalysisError as exc:
            logger.warning("[analyze] R6 analysis failed: %s", exc)
            return None, None, {}, str(exc)
        except Exception as exc:
            logger.exception("Unexpected R6 analysis error for job %s", job_id)
            return None, None, {}, f"Unexpected R6 analysis error: {exc}"

    async def _run_native_models() -> tuple[Any, Any]:
        ssl_result = await run_blocking(_run_ssl_blocking)
        align_result = await run_blocking(
            _run_alignment_blocking,
            get_forced_aligner_fn,
            audio_tensor,
            sample_rate,
            effective_target_text,
            total_duration,
            auto_detect=auto_detect,
        )
        return ssl_result, align_result

    meta_task = asyncio.create_task(
        run_blocking(
            inspect_audio_file_meta,
            audio_path,
            getattr(audio_context, "original_sample_rate", sample_rate),
        )
    )
    native_task = asyncio.create_task(_run_native_models())
    quality_task = asyncio.create_task(
        run_blocking(compute_audio_quality_telemetry, audio_tensor.numpy(), sample_rate)
    )
    try:
        results = await asyncio.gather(meta_task, native_task, quality_task)
        return results[0], results[1], results[2]
    except BaseException:
        for task in (meta_task, native_task, quality_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(meta_task, native_task, quality_task, return_exceptions=True)
        raise


async def run_analysis_pipeline(
    audio_path: str,
    target_text: str,
    job_id: str,
    capture_parity: bool = False,
    view: str = "Analysis",
    side: str = "student",
    auto_detect: bool = False,
    *,
    load_audio_fn: Callable[[Any], tuple[torch.Tensor, int]] = load_and_preprocess_audio,
    ssl_analysis_fn: Callable[..., Any] = try_primary_ssl_analysis,
    get_forced_aligner_fn: Callable[[], Any] = get_forced_aligner,
    max_audio_duration_seconds: float | None = None,
) -> dict[str, Any]:
    """Run the 4-stage pronunciation + prosody pipeline inside inference ownership."""
    from src.audio import processor
    from src.models.pronunciation_diagnostics import evaluate_pronunciation_diagnostics

    await send_progress_update(job_id, 0.1, "Loading audio file...", "load_audio")
    audio_context = await run_blocking(processor.AudioContext, audio_path)
    stage_msg = (
        "Detecting passage & analyzing pronunciation..."
        if auto_detect
        else "Analyzing pronunciation..."
    )
    await send_progress_update(job_id, 0.3, stage_msg, "pronunciation")

    audio_tensor, sample_rate = await run_blocking(load_audio_fn, audio_context)
    total_duration = (
        float(audio_tensor.reshape(-1).numel()) / float(sample_rate) if sample_rate > 0 else 0.0
    )
    max_duration = (
        max_audio_duration_seconds
        if max_audio_duration_seconds is not None
        else float(os.getenv("SPEECH_GUIDER_MAX_AUDIO_SECONDS", str(MAX_AUDIO_DURATION_SECONDS)))
    )
    if total_duration > max_duration:
        raise ValueError(
            f"Recording exceeds maximum allowed duration of {int(max_duration)} seconds."
        )

    ssl_extras: dict[str, Any] = {}
    ssl_meta: dict[str, Any] = {}
    try:
        (
            (audio_sha256, preprocessing),
            (
                (ssl_animation_state, ssl_trajectory, ssl_meta, ssl_error),
                (
                    alignment_result,
                    alignment_meta,
                    effective_target_text,
                    detected_passage_payload,
                    unmatched_error,
                    align_reason,
                ),
            ),
            audio_quality,
        ) = await _gather_native_analysis(
            audio_path,
            audio_context,
            audio_tensor,
            sample_rate,
            target_text.strip(),
            total_duration,
            job_id,
            capture_parity=capture_parity,
            auto_detect=auto_detect,
            ssl_analysis_fn=ssl_analysis_fn,
            get_forced_aligner_fn=get_forced_aligner_fn,
            ssl_extras=ssl_extras,
        )
    finally:
        meta_device = ssl_meta.get("device")
        device = (
            meta_device if isinstance(meta_device, str) and meta_device else get_best_torch_device()
        )
        await run_blocking(clear_torch_device_cache, device)

    if unmatched_error:
        raise ValueError(unmatched_error)

    alignment_payload: dict[str, Any] | None = None
    diagnostics_payload: dict[str, Any] = {
        "status": "unavailable",
        "reason": align_reason or "Forced alignment assets are not staged.",
        "categories": [],
        "flagged_count": 0,
    }
    enriched_errors: list[dict[str, Any]] = []
    if alignment_result is not None:
        diagnostics_payload, enriched_errors = await run_blocking(
            lambda: evaluate_pronunciation_diagnostics(
                alignment_result,
                praat_sound=getattr(audio_context, "praat_sound", None),
                tvs_raw=ssl_extras.get("tvs_raw"),
                tvs_11ch=ssl_extras.get("tvs_11ch"),
                bypass_43d=ssl_extras.get("bypass_43d"),
                realization_badges=ssl_extras.get("realization_badges"),
            )
        )
        alignment_payload = serialize_alignment(alignment_result.alignment)

    await send_progress_update(job_id, 0.6, "Extracting prosody metrics...", "prosody")
    vowel_intervals, word_timestamps = extract_aligned_intervals(alignment_result)
    if len(vowel_intervals) < 2:
        try:
            vowel_intervals = await run_blocking(
                extract_acoustic_vowel_intervals,
                audio_tensor,
                sample_rate,
                getattr(audio_context, "praat_sound", None),
            )
        except Exception:
            logger.debug(
                "[analyze] Acoustic vowel interval detection failed; proceeding without nPVI"
            )
            vowel_intervals = []

    prosody_metrics = await run_blocking(
        processor.ProsodyAnalyzer(audio_context).analyze_complete,
        vowel_timestamps=vowel_intervals,
        word_timestamps=word_timestamps,
    )

    await send_progress_update(job_id, 0.9, "Generating feedback...", "feedback")
    feedback = generate_comprehensive_feedback(
        prosody_metrics,
        diagnostics_payload,
        ssl_available=ssl_animation_state is not None,
    )
    parity_stream_id, parity_trace_summary, parity_unavailable_reason = _register_analysis_parity(
        capture_parity=capture_parity,
        ssl_extras=ssl_extras,
        ssl_meta=ssl_meta,
        ssl_animation_state=ssl_animation_state,
        ssl_error=ssl_error,
        view=view,
        side=side,
        audio_sha256=audio_sha256,
        preprocessing=preprocessing,
    )

    result: dict[str, Any] = {
        "target_text": effective_target_text,
        "detected_passage": detected_passage_payload,
        "feedback": feedback,
        "prosody": serialize_prosody(prosody_metrics) if prosody_metrics else None,
        "ssl_animation_state": ssl_animation_state,
        "ssl_trajectory": _serialize_trajectory(ssl_trajectory, ssl_extras),
        "integration_meta": ssl_meta,
        "alignment": alignment_payload,
        "alignment_meta": alignment_meta,
        "errors": enriched_errors,
        "pronunciation_diagnostics": diagnostics_payload,
        "audio_quality": audio_quality,
        "telemetry": {
            "app_version": get_app_version(),
            "app_commit": get_app_commit(),
            "renderer_sha256": get_renderer_sha256(),
            "audio_sha256": audio_sha256,
            "preprocessing": preprocessing,
        },
        "parity_stream_id": parity_stream_id,
        "parity_trace_summary": parity_trace_summary,
        "parity_trace_unavailable_reason": parity_unavailable_reason,
        "success": ssl_animation_state is not None,
        "status": "complete" if ssl_animation_state is not None else "partial",
        "message": "Analysis complete"
        if ssl_animation_state is not None
        else "Partial analysis: articulatory inference failed",
    }
    if ssl_error:
        result["ssl_warning"] = (
            f"Articulatory analysis unavailable: {ssl_error}. Prosody feedback only. "
            f"Diagnostic job: {job_id}"
        )
    return result
