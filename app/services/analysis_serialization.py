"""Serialization and student-facing feedback formatting for analysis responses."""

from __future__ import annotations

import logging
from html import escape
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from src.audio import processor

logger = logging.getLogger(__name__)


def _get_pitch_range_label() -> str:
    """Return a student-friendly pitch range label."""
    return "measured pitch range"


def _get_pitch_range_coaching() -> str:
    """Describe pitch range in student-friendly language."""
    return "How much your voice went up and down during this clip."


def _get_mean_pitch_label(mean_f0_hz: float) -> str:
    """Return a student-friendly mean pitch label."""
    if mean_f0_hz < 150:
        return "low voice"
    if mean_f0_hz <= 220:
        return "middle voice"
    return "high voice"


def _get_mean_pitch_coaching() -> str:
    """Return coaching text for mean pitch."""
    return "Your average speaking pitch in this recording."


def _get_npvi_label(npvi: float | None) -> str:
    """Return a neutral duration-variability label for nPVI."""
    if npvi is None:
        return "unavailable"
    return "speech rhythm"


def _get_npvi_coaching(npvi: float | None) -> str:
    """Return coaching text for nPVI."""
    if npvi is None:
        return "Say a longer sentence to check your rhythm."
    return "Shows how much vowel lengths varied between syllables (not a grade)."


def _build_npvi_bar_html(npvi: float | None) -> str:
    """Build a learner-friendly nPVI indicator using Tailwind utility classes."""
    if npvi is None:
        return (
            '<div class="mt-1.5 inline-flex items-center rounded-full bg-gray-100 '
            'px-3 py-1 text-xs font-medium text-gray-600">'
            "Not enough syllables detected for rhythm metric"
            "</div>"
        )
    label = _get_npvi_label(npvi)
    coaching = _get_npvi_coaching(npvi)
    width_pct = max(4.0, min(100.0, float(npvi)))
    return (
        '<div class="mt-1.5 flex items-center gap-2">'
        '<div class="h-2 flex-1 overflow-hidden rounded bg-gray-200">'
        f'<div class="h-full rounded bg-slate-500" style="width:{width_pct:.0f}%"></div>'
        "</div>"
        f'<span class="text-xs font-semibold text-gray-600">{label} — {coaching}</span>'
        "</div>"
    )


def _voice_quality_payload(vq: processor.VoiceQuality | None) -> dict[str, float] | None:
    """Serialize voice quality to dict if any metric is non-zero."""
    if vq is None:
        return None
    payload = {
        "jitter_local": vq.jitter_local,
        "shimmer_local": vq.shimmer_local,
        "cpps": vq.cpps,
        "spectral_tilt": vq.spectral_tilt,
    }
    return payload if any(payload.values()) else None


def serialize_prosody(prosody: processor.ProsodyMetrics | None) -> dict[str, Any]:
    """Convert ProsodyMetrics to dict."""
    pitch = prosody.pitch if prosody else None
    rhythm = prosody.rhythm if prosody else None
    stress = prosody.stress if prosody else None
    vq = prosody.voice_quality if prosody else None

    pitch_mean = pitch.mean_f0 if pitch else 0.0
    pitch_range = pitch.f0_range if pitch else 0.0
    pitch_var = pitch.std_f0 if pitch else 0.0
    npvi = rhythm.npvi if rhythm else None

    return {
        "pitch_mean": pitch_mean,
        "pitch_range": pitch_range,
        "pitch_variability": pitch_var,
        "npvi": npvi,
        "rhythm_status": rhythm.classification if rhythm else "insufficient_data",
        "rhythm_interval_type": "vowel_duration",
        "stress_pattern": stress.primary_stress_word if stress else None,
        "pitch_range_semitones": pitch.range_semitones if pitch else 0.0,
        "pitch_range_label": _get_pitch_range_label(),
        "pitch_range_coaching": _get_pitch_range_coaching(),
        "mean_pitch_label": _get_mean_pitch_label(pitch_mean),
        "mean_pitch_coaching": _get_mean_pitch_coaching(),
        "npvi_label": _get_npvi_label(npvi),
        "npvi_color": "gray",
        "npvi_coaching": _get_npvi_coaching(npvi),
        "npvi_bar_html": _build_npvi_bar_html(npvi),
        "voice_quality": _voice_quality_payload(vq),
    }


def extract_aligned_intervals(
    alignment_result: Any,
) -> tuple[list[tuple[float, float]], list[tuple[str, float, float]]]:
    """Extract strictly non-overlapping vowel intervals and word spans from alignment."""
    if alignment_result is None or not getattr(alignment_result, "alignment", None):
        return [], []
    vowel_intervals: list[tuple[float, float]] = []
    word_timestamps: list[tuple[str, float, float]] = []
    reached_phones: list[tuple[Any, Any]] = []
    for word in alignment_result.alignment.words:
        if getattr(word, "not_reached", False):
            continue
        if word.end_time > word.start_time:
            word_timestamps.append((word.word, word.start_time, word.end_time))
        for ph in word.phonemes:
            if ph.end_time > ph.start_time:
                reached_phones.append((word, ph))

    # CTC emits single-frame vowel spikes separated by blanks; expand midpoints
    # across adjacent blank gaps so nPVI reflects acoustic vowel durations.
    prev_end = 0.0
    for idx, (word, ph) in enumerate(reached_phones):
        if not ph.is_vowel:
            continue
        s = float(ph.start_time)
        e = float(ph.end_time)
        if idx > 0:
            prev_ph_end = float(reached_phones[idx - 1][1].end_time)
            gap_l = max(0.0, s - prev_ph_end)
            left = s - (gap_l / 2.0 if gap_l <= 0.20 else min(0.05, gap_l / 2.0))
        else:
            left = s
        if idx + 1 < len(reached_phones):
            next_ph_start = float(reached_phones[idx + 1][1].start_time)
            gap_r = max(0.0, next_ph_start - e)
            right = e + (gap_r / 2.0 if gap_r <= 0.20 else min(0.08, gap_r / 2.0))
        else:
            right = max(e, float(word.end_time))
        start_t = max(prev_end, left)
        end_t = max(start_t + 0.02, right) if idx + 1 == len(reached_phones) else right
        if end_t > start_t:
            vowel_intervals.append((start_t, end_t))
            prev_end = end_t
    return vowel_intervals, word_timestamps


def serialize_alignment(sentence_alignment: Any) -> dict[str, Any]:
    """Serialize SentenceAlignment into the UI Speech Diff payload."""
    return {
        "total_duration": sentence_alignment.total_duration,
        "overall_score": round(float(sentence_alignment.overall_score), 3),
        "words": [
            {
                "word": w.word,
                "start_time": w.start_time,
                "end_time": w.end_time,
                "not_reached": bool(getattr(w, "not_reached", False)),
                "syllables": [
                    {
                        "syllable_index": s.syllable_index,
                        "phonemes_target": s.phonemes_target,
                        "phonemes_predicted": s.phonemes_predicted,
                        "start_time": s.start_time,
                        "end_time": s.end_time,
                        "score": s.score,
                        "severity": s.severity,
                        "phoneme_severities": list(getattr(s, "phoneme_severities", []) or []),
                    }
                    for s in getattr(w, "syllables", [])
                ],
                "phonemes": [
                    {
                        "phoneme": p.phoneme,
                        "start_time": p.start_time,
                        "end_time": p.end_time,
                        "score": round(float(p.score), 3),
                        "is_error": p.is_error,
                        "predicted_phoneme": p.predicted_phoneme,
                        "is_vowel": p.is_vowel,
                        "severity": getattr(p, "severity", "clear"),
                    }
                    for p in w.phonemes
                ],
            }
            for w in sentence_alignment.words
        ],
    }


def generate_comprehensive_feedback(
    prosody_metrics: processor.ProsodyMetrics | None,
    diagnostics_payload: dict[str, Any] | None = None,
    *,
    ssl_available: bool = True,
    contact_augmentation: str | None = None,
) -> str:
    """Generate comprehensive student-facing HTML feedback directly from structured flags."""
    sections: list[str] = []

    if not ssl_available:
        headline = "Mouth animation unavailable; prosody feedback only"
    elif contact_augmentation == "enabled":
        headline = "Your mouth movement was captured (tongue contact enhanced)"
    else:
        headline = "Your mouth movement was captured"

    if diagnostics_payload and diagnostics_payload.get("status") == "available":
        flagged = int(diagnostics_payload.get("flagged_count", 0))
        cue_note = (
            f"{flagged} sound(s) to listen to again below."
            if flagged > 0
            else "No practice points stood out — click any word above to listen."
        )
        sections.append(f"<strong>Pronunciation:</strong> {headline} — {cue_note}")
    else:
        sections.append(f"<strong>Pronunciation:</strong> {headline}")

    if prosody_metrics:
        sections.append("<br><strong>Prosody:</strong>")
        if prosody_metrics.pitch:
            f0_range = prosody_metrics.pitch.f0_range
            f0_mean = prosody_metrics.pitch.mean_f0
            sections.append(
                f"- Voice movement: {_get_pitch_range_label()} — "
                f"{_get_pitch_range_coaching()} ({f0_range:.1f} Hz)"
            )
            sections.append(
                f"- Average pitch: {_get_mean_pitch_label(f0_mean)} — "
                f"{_get_mean_pitch_coaching()} ({f0_mean:.1f} Hz)"
            )
        if prosody_metrics.stress and prosody_metrics.stress.primary_stress_word:
            safe_word = escape(str(prosody_metrics.stress.primary_stress_word))
            sections.append(f"- Strongest word: <strong>{safe_word}</strong>")
        if prosody_metrics.rhythm:
            npvi = prosody_metrics.rhythm.npvi
            sections.append(
                "- Rhythm: not enough syllables yet"
                if npvi is None
                else f"- Rhythm (nPVI {npvi:.2f})"
            )
            sections.append(f"  {_get_npvi_label(npvi)} — {_get_npvi_coaching(npvi)}")
            sections.append(_build_npvi_bar_html(npvi))

    if contact_augmentation == "unavailable" and ssl_available:
        result = "<br>".join(sections)
        result += (
            '<br><span class="text-xs text-amber-700">'
            "Tongue contact enhancement unavailable; using standard model."
            "</span>"
        )
        return result
    return "<br>".join(sections)
