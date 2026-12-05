"""End-to-end pronunciation and prosody analysis pipeline orchestration."""

from __future__ import annotations

import asyncio
import logging
import math
import os
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from app.api.sse import send_progress_update
from app.services.analysis_serialization import (
    extract_aligned_intervals,
    generate_comprehensive_feedback,
    serialize_alignment,
    serialize_prosody,
)
from app.services.concurrency import run_blocking
from app.services.parity_trace import (
    compute_audio_quality_telemetry,
    get_app_commit,
    get_app_version,
    get_renderer_sha256,
    parity_trace_store,
    sha256_file,
)
from app.services.ssl_inference import SSLAnalysisError, try_primary_ssl_analysis
from app.utils.audio import load_audio_tensor
from src.models.ssl_common import (
    DEFAULT_SSL_FEATURE_CONFIG,
    clear_torch_device_cache,
    get_best_torch_device,
)
from src.services.model_cache import get_forced_aligner

if TYPE_CHECKING:
    import torch

    from src.audio import processor

logger = logging.getLogger(__name__)
MAX_AUDIO_DURATION_SECONDS = 120.0


def load_and_preprocess_audio(
    audio_source: str | processor.AudioContext,
    *,
    load_tensor_fn: Callable[[str, int], tuple[torch.Tensor, int]] = load_audio_tensor,
) -> tuple[torch.Tensor, int]:
    """Load and preprocess audio for SSL analysis, reusing an existing AudioContext."""
    import torch

    from src.audio import processor

    if isinstance(audio_source, processor.AudioContext):
        return (
            torch.from_numpy(audio_source.get_downsampled_tensor()).float(),
            audio_source.target_sample_rate,
        )
    return load_tensor_fn(audio_source, DEFAULT_SSL_FEATURE_CONFIG.sample_rate)


def extract_acoustic_vowel_intervals(
    audio_tensor: torch.Tensor,
    sample_rate: int,
    praat_sound: Any = None,
) -> list[tuple[float, float]]:
    """Estimate non-overlapping acoustic vowel (onset, offset) intervals via P-center detection."""
    import parselmouth

    from src.audio.prosody_lab import detect_syllables_and_pcenters

    samples = np.asarray(audio_tensor.detach().cpu().numpy(), dtype=np.float64).reshape(-1)
    if samples.size == 0 or sample_rate <= 0:
        return []
    sound = praat_sound if isinstance(praat_sound, parselmouth.Sound) else None
    detection = detect_syllables_and_pcenters(samples, sample_rate, sound=sound)
    intervals: list[tuple[float, float]] = []
    prev_end = 0.0
    for detail in detection.get("syllable_details", []):
        onset = float(detail.get("p_center_time", 0.0))
        duration = float(detail.get("vowel_duration", 0.0))
        offset = onset + duration
        if not (math.isfinite(onset) and math.isfinite(offset)) or onset < 0.0 or duration <= 0.0:
            continue
        if onset < prev_end:
            onset = prev_end
        if offset <= onset:
            continue
        intervals.append((onset, offset))
        prev_end = offset
    return intervals if len(intervals) >= 2 else []


def inspect_audio_file_meta(audio_path: str, fallback_sr: int) -> tuple[str, dict[str, Any]]:
    """Compute SHA-256 and preprocessing metadata from the staged WAV file."""
    path = Path(audio_path)
    if not path.is_file():
        return "unavailable", {
            "source_rate_hz": int(fallback_sr),
            "resampled_rate_hz": 16000,
            "downmix": "mono_direct",
            "per_window_normalization": False,
            "trim_offset_samples": 0,
        }
    audio_sha256 = sha256_file(path)
    import soundfile as sf

    try:
        info = sf.info(str(path))
        source_sr = int(info.samplerate)
        channels = int(info.channels)
    except (OSError, RuntimeError, ValueError):
        source_sr = int(fallback_sr)
        channels = 1
    return audio_sha256, {
        "source_rate_hz": source_sr,
        "resampled_rate_hz": 16000,
        "downmix": "mean_channels" if channels > 1 else "mono_direct",
        "per_window_normalization": False,
        "trim_offset_samples": 0,
    }


async def run_analysis_pipeline(
    audio_path: str,
    target_text: str,
    job_id: str,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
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
    from src.models.g2p import OfflineEnglishG2P
    from src.models.passage_detector import (
        decode_greedy_ctc_phones,
        detect_known_passage,
        score_text_match,
    )
    from src.models.pronunciation_diagnostics import evaluate_pronunciation_diagnostics

    await send_progress_update(job_id, 0.1, "Loading audio file...", "load_audio")
    audio_context = await run_blocking(processor.AudioContext, audio_path)

    await send_progress_update(
        job_id,
        0.3,
        "Detecting passage & analyzing pronunciation..."
        if auto_detect
        else "Analyzing pronunciation...",
        "pronunciation",
    )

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

    ssl_animation_state: dict[str, float] | None = None
    ssl_trajectory: list[dict[str, float]] | None = None
    ssl_meta: dict[str, Any] = {}
    ssl_extras: dict[str, Any] = {}
    ssl_error: str | None = None

    effective_target_text = target_text.strip()
    detected_passage_payload: dict[str, Any] | None = None
    alignment_result = None
    alignment_payload: dict[str, Any] | None = None
    alignment_meta: dict[str, Any] = {"status": "unavailable"}
    diagnostics_payload: dict[str, Any] = {
        "status": "unavailable",
        "reason": "Forced alignment assets are not staged.",
        "categories": [],
        "flagged_count": 0,
    }
    enriched_errors: list[dict[str, Any]] = []

    def _run_ssl_blocking() -> tuple[
        dict[str, float] | None,
        list[dict[str, float]] | None,
        dict[str, Any],
        str | None,
    ]:
        try:
            anim, traj, meta = ssl_analysis_fn(
                audio_tensor,
                sample_rate,
                True,
                contact_enabled,
                hinter_options,
                ssl_extras,
                capture_parity,
            )
            return anim, traj, meta, None
        except SSLAnalysisError as exc:
            logger.warning("[analyze] SSL AAI analysis failed: %s", exc)
            return None, None, {}, str(exc)
        except Exception as exc:
            logger.exception("Unexpected SSL analysis error for job %s", job_id)
            return None, None, {}, f"Unexpected SSL analysis error: {exc}"

    def _run_alignment_blocking() -> tuple[
        Any,
        dict[str, Any],
        str,
        dict[str, Any] | None,
        str | None,
        str,
    ]:
        try:
            aligner = get_forced_aligner_fn()
            resolved_text = effective_target_text
            detected_payload: dict[str, Any] | None = None
            if auto_detect:
                log_probs = aligner.extract_log_probs(audio_tensor, sample_rate)
                assert aligner.ctc_head is not None and aligner.g2p is not None
                ipa_to_id = dict(aligner.ctc_head.ipa_to_id)
                id_to_ipa = dict(aligner.ctc_head.id_to_ipa)
                blank_id = int(aligner.ctc_head.blank_id)
                match = detect_known_passage(
                    log_probs,
                    ipa_to_id,
                    id_to_ipa,
                    aligner.g2p,
                    blank_id=blank_id,
                )
                if match is not None:
                    resolved_text = match.passage.text
                    detected_payload = {
                        "id": match.passage.id,
                        "title": match.passage.title,
                        "text": match.passage.text,
                        "confidence": round(match.confidence, 3),
                        "auto_applied": True,
                    }
                elif not resolved_text:
                    return (
                        None,
                        {"status": "unavailable"},
                        "",
                        None,
                        "Could not match your recording to one of the practice passages. "
                        "Please choose a passage or enter a target sentence.",
                        "No known passage matched the recording.",
                    )
                res = aligner.align_from_log_probs(log_probs, resolved_text, total_duration)
            else:
                res = aligner.align_with_posteriors(audio_tensor, resolved_text, sample_rate)
                if (
                    isinstance(res.log_probs, np.ndarray)
                    and res.log_probs.ndim == 2
                    and isinstance(getattr(aligner, "g2p", None), OfflineEnglishG2P)
                ):
                    blank_id = int(res.log_probs.shape[1] - 1)
                    g2p = aligner.g2p
                    assert g2p is not None
                    match = detect_known_passage(
                        res.log_probs,
                        res.ipa_to_id,
                        res.id_to_ipa,
                        g2p,
                        blank_id=blank_id,
                    )
                    if match is not None and match.passage.text.strip() != resolved_text:
                        obs = decode_greedy_ctc_phones(res.log_probs, res.id_to_ipa, blank_id)
                        cur_score = score_text_match(obs, resolved_text, res.ipa_to_id, g2p)
                        if match.confidence >= 0.60 and match.confidence - cur_score >= 0.18:
                            detected_payload = {
                                "id": match.passage.id,
                                "title": match.passage.title,
                                "text": match.passage.text,
                                "confidence": round(match.confidence, 3),
                                "auto_applied": False,
                            }
            meta = {
                "status": "available",
                "model": "mhubert-147-ipa-ctc-v1",
                "word_count": len(res.alignment.words),
            }
            return res, meta, resolved_text, detected_payload, None, ""
        except FileNotFoundError as exc:
            logger.info("[analyze] Forced alignment unavailable (assets missing): %s", exc)
            return (
                None,
                {"status": "unavailable"},
                effective_target_text,
                None,
                None,
                "mHuBERT-147 forced alignment assets are not staged.",
            )
        except Exception as exc:
            logger.warning(
                "[analyze] Forced alignment failed; falling back to acoustic prosody: %s", exc
            )
            return (
                None,
                {"status": "unavailable"},
                effective_target_text,
                None,
                None,
                "Forced alignment did not complete for this clip.",
            )

    async def _run_native_models() -> tuple[
        tuple[dict[str, float] | None, list[dict[str, float]] | None, dict[str, Any], str | None],
        tuple[Any, dict[str, Any], str, dict[str, Any] | None, str | None, str],
    ]:
        ssl_result = await run_blocking(_run_ssl_blocking)
        align_result = await run_blocking(_run_alignment_blocking)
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
        ) = await asyncio.gather(meta_task, native_task, quality_task)
    except BaseException:
        for task in (meta_task, native_task, quality_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(meta_task, native_task, quality_task, return_exceptions=True)
        raise
    finally:
        meta_device = ssl_meta.get("device")
        device = (
            meta_device if isinstance(meta_device, str) and meta_device else get_best_torch_device()
        )
        await run_blocking(clear_torch_device_cache, device)

    if unmatched_error:
        raise ValueError(unmatched_error)

    if alignment_result is not None:
        diagnostics_payload, enriched_errors = await run_blocking(
            lambda: evaluate_pronunciation_diagnostics(
                alignment_result,
                praat_sound=getattr(audio_context, "praat_sound", None),
                tvs_raw=ssl_extras.get("tvs_raw"),
                tvs_11ch=ssl_extras.get("tvs_11ch"),
                bypass_43d=ssl_extras.get("bypass_43d"),
                labiodental_retraction=ssl_extras.get("labiodental_retraction"),
                r5_badges=ssl_extras.get("r5_badges"),
            )
        )
        alignment_payload = serialize_alignment(alignment_result.alignment)
    elif align_reason:
        diagnostics_payload["reason"] = align_reason

    await send_progress_update(job_id, 0.6, "Extracting prosody metrics...", "prosody")
    prosody_analyzer = processor.ProsodyAnalyzer(audio_context)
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
        prosody_analyzer.analyze_complete,
        vowel_timestamps=vowel_intervals,
        word_timestamps=word_timestamps,
    )

    await send_progress_update(job_id, 0.9, "Generating feedback...", "feedback")
    feedback = generate_comprehensive_feedback(
        prosody_metrics,
        diagnostics_payload,
        ssl_available=ssl_animation_state is not None,
        contact_augmentation=ssl_meta.get("contact_augmentation"),
    )

    serialized_trajectory: dict[str, Any] | None = None
    if ssl_trajectory:
        center_samples = ssl_extras.get("center_samples") or [
            idx * 320 + 160 for idx in range(len(ssl_trajectory))
        ]
        serialized_trajectory = {
            "frame_rate": DEFAULT_SSL_FEATURE_CONFIG.frame_rate,
            "frame_count": len(ssl_trajectory),
            "center_samples": center_samples,
            "frames": ssl_trajectory,
        }

    telemetry_meta: dict[str, Any] = {
        "app_version": get_app_version(),
        "app_commit": get_app_commit(),
        "renderer_sha256": get_renderer_sha256(),
        "audio_sha256": audio_sha256,
        "preprocessing": preprocessing,
    }

    parity_stream_id: str | None = None
    parity_trace_summary: dict[str, Any] | None = None
    parity_unavailable_reason: str | None = None
    if capture_parity:
        parity_capture = ssl_extras.get("parity_capture")
        if isinstance(parity_capture, dict):
            parity_stream_id, parity_trace_summary = parity_trace_store.register_capture(
                view=view,
                side=side,
                parity_capture=parity_capture,
                audio_sha256=audio_sha256,
                preprocessing=preprocessing,
                display={"hint_model": None, "playback_rate": 1.0, "reference_source": None},
            )
        else:
            model_ver = ssl_meta.get("model_version", "unknown")
            parity_unavailable_reason = (
                f"Active articulatory model is {model_ver}, not R5."
                if ssl_animation_state is not None
                else (ssl_error or "Articulatory inference did not complete.")
            )

    result: dict[str, Any] = {
        "target_text": effective_target_text,
        "detected_passage": detected_passage_payload,
        "feedback": feedback,
        "prosody": serialize_prosody(prosody_metrics) if prosody_metrics else None,
        "ssl_animation_state": ssl_animation_state,
        "ssl_trajectory": serialized_trajectory,
        "integration_meta": ssl_meta,
        "alignment": alignment_payload,
        "alignment_meta": alignment_meta,
        "errors": enriched_errors,
        "pronunciation_diagnostics": diagnostics_payload,
        "audio_quality": audio_quality,
        "telemetry": telemetry_meta,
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
