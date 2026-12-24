"""Audio loading, acoustic fallback, and forced-alignment stages for analysis_pipeline."""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from app.utils.audio import load_audio_tensor
from src.models.ssl_common import DEFAULT_SSL_FEATURE_CONFIG

if TYPE_CHECKING:
    import torch

    from src.audio import processor

logger = logging.getLogger(__name__)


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
    praat_sound: Any | None = None,
) -> list[tuple[float, float]]:
    """Fallback acoustic vowel-nucleus intervals when forced alignment is unavailable."""
    from src.audio.prosody_lab import detect_syllables_and_pcenters

    y = audio_tensor.detach().cpu().numpy().reshape(-1).astype(np.float64)
    if y.size == 0 or sample_rate <= 0:
        return []
    det = detect_syllables_and_pcenters(y, int(sample_rate), sound=praat_sound)
    intervals: list[tuple[float, float]] = []
    for detail in det.get("syllable_details") or []:
        start = max(0.0, float(detail.get("p_center_time", 0.0)))
        dur = max(0.0, float(detail.get("vowel_duration", 0.0)))
        if dur >= 0.025:
            intervals.append((start, start + dur))
    return intervals


def inspect_audio_file_meta(audio_path: str, source_sample_rate: int) -> tuple[str, dict[str, Any]]:
    """Hash the uploaded audio buffer and record preprocessing parameters."""
    import wave

    path = Path(audio_path)
    audio_sha256 = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ""
    channels = 1
    source_sr = (
        int(source_sample_rate)
        if isinstance(source_sample_rate, int | float) and source_sample_rate > 0
        else 16000
    )
    if path.is_file():
        try:
            with wave.open(str(path), "rb") as wf:
                channels = int(wf.getnchannels())
                source_sr = int(wf.getframerate())
        except (OSError, wave.Error, EOFError):
            pass
    return audio_sha256, {
        "source_rate_hz": source_sr,
        "resampled_rate_hz": 16000,
        "downmix": "mean_channels" if channels > 1 else "mono_direct",
        "per_window_normalization": False,
        "trim_offset_samples": 0,
    }


def _align_auto_detect(
    aligner: Any,
    audio_tensor: torch.Tensor,
    sample_rate: int,
    effective_target_text: str,
    total_duration: float,
) -> tuple[Any, str, dict[str, Any] | None, str | None]:
    from src.models.passage_detector import detect_known_passage

    log_probs = aligner.extract_log_probs(audio_tensor, sample_rate)
    assert aligner.ctc_head is not None and aligner.g2p is not None
    match = detect_known_passage(
        log_probs,
        dict(aligner.ctc_head.ipa_to_id),
        dict(aligner.ctc_head.id_to_ipa),
        aligner.g2p,
        blank_id=int(aligner.ctc_head.blank_id),
    )
    resolved_text = effective_target_text
    detected_payload: dict[str, Any] | None = None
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
            "",
            None,
            "Could not match your recording to one of the practice passages. "
            "Please choose a passage or enter a target sentence.",
        )
    res = aligner.align_from_log_probs(log_probs, resolved_text, total_duration)
    return res, resolved_text, detected_payload, None


def _suggest_passage_mismatch(
    aligner: Any,
    res: Any,
    resolved_text: str,
) -> dict[str, Any] | None:
    from src.models.g2p import OfflineEnglishG2P
    from src.models.passage_detector import (
        decode_greedy_ctc_phones,
        detect_known_passage,
        score_text_match,
    )

    if not (
        isinstance(res.log_probs, np.ndarray)
        and res.log_probs.ndim == 2
        and isinstance(getattr(aligner, "g2p", None), OfflineEnglishG2P)
    ):
        return None
    blank_id = int(res.log_probs.shape[1] - 1)
    g2p = aligner.g2p
    assert g2p is not None
    match = detect_known_passage(
        res.log_probs, res.ipa_to_id, res.id_to_ipa, g2p, blank_id=blank_id
    )
    if match is None or match.passage.text.strip() == resolved_text:
        return None
    obs = decode_greedy_ctc_phones(res.log_probs, res.id_to_ipa, blank_id)
    cur_score = score_text_match(obs, resolved_text, res.ipa_to_id, g2p)
    if match.confidence < 0.60 or match.confidence - cur_score < 0.18:
        return None
    return {
        "id": match.passage.id,
        "title": match.passage.title,
        "text": match.passage.text,
        "confidence": round(match.confidence, 3),
        "auto_applied": False,
    }


def _run_alignment_blocking(
    get_forced_aligner_fn: Callable[[], Any],
    audio_tensor: torch.Tensor,
    sample_rate: int,
    effective_target_text: str,
    total_duration: float,
    *,
    auto_detect: bool,
) -> tuple[Any, dict[str, Any], str, dict[str, Any] | None, str | None, str]:
    try:
        aligner = get_forced_aligner_fn()
        if auto_detect:
            res, resolved_text, detected_payload, unmatched = _align_auto_detect(
                aligner, audio_tensor, sample_rate, effective_target_text, total_duration
            )
            if unmatched is not None:
                return (
                    None,
                    {"status": "unavailable"},
                    "",
                    None,
                    unmatched,
                    "No known passage matched the recording.",
                )
        else:
            resolved_text = effective_target_text
            res = aligner.align_with_posteriors(audio_tensor, resolved_text, sample_rate)
            detected_payload = _suggest_passage_mismatch(aligner, res, resolved_text)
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
