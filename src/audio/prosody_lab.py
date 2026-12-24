"""Prosody Lab analysis helpers using hybrid acoustic P-center & Parselmouth prosody."""

from __future__ import annotations

import base64
import io
import logging
import uuid
from typing import Any

import numpy as np
import parselmouth
from scipy.io import wavfile as scipy_wavfile
from scipy.signal import resample_poly

from src.audio.prosody_syllables import (
    _bandpass_filter as _bandpass_filter,
)
from src.audio.prosody_syllables import (
    _build_praat_pitch as _build_praat_pitch,
)
from src.audio.prosody_syllables import (
    _compute_rms_db_envelope as _compute_rms_db_envelope,
)
from src.audio.prosody_syllables import (
    _compute_vocalic_npvi as _compute_vocalic_npvi,
)
from src.audio.prosody_syllables import (
    _framed_energy as _framed_energy,
)
from src.audio.prosody_syllables import (
    _heuristic_pause_spans as _heuristic_pause_spans,
)
from src.audio.prosody_syllables import (
    _normalize_prominences as _normalize_prominences,
)
from src.audio.prosody_syllables import (
    detect_syllables_and_pcenters as detect_syllables_and_pcenters,
)
from src.audio.prosody_text import (
    _find_vowel_runs as _find_vowel_runs,
)
from src.audio.prosody_text import (
    _split_onset_and_rhyme as _split_onset_and_rhyme,
)
from src.audio.prosody_text import (
    _split_word_into_syllables as _split_word_into_syllables,
)
from src.audio.prosody_text import (
    _synthesize_fallback_prosody_wav as _synthesize_fallback_prosody_wav,
)
from src.audio.prosody_text import (
    build_prosody_phrase_from_text_and_analysis as build_prosody_phrase_from_text_and_analysis,
)
from src.audio.prosody_text import (
    syllabify_english_text as syllabify_english_text,
)
from src.audio.reference_tts import OmniVoiceTTSProvider

try:
    import soundfile as sf
except ImportError:  # pragma: no cover - fallback for minimal environments
    sf = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def _hz_to_midi_value(frequency: float) -> float:
    return float(69.0 + 12.0 * np.log2(frequency / 440.0))


def _midi_to_note_name(midi: float) -> str:
    rounded = int(round(midi))
    note = _NOTE_NAMES[((rounded % 12) + 12) % 12]
    octave = rounded // 12 - 1
    return f"{note}{octave}"


def _hz_to_note_name(frequency: float) -> str:
    return _midi_to_note_name(_hz_to_midi_value(frequency))


def _compute_pitch_track(
    y: np.ndarray,
    sr: int,
    sound: parselmouth.Sound | None = None,
    pitch: parselmouth.Pitch | None = None,
) -> dict[str, Any]:
    """Compute pitch contour from Praat autocorrelation pitch and quantize into musical note data."""
    if y.size == 0 or sr <= 0:
        return {
            "pitch_track": [],
            "mean_f0_hz": 0.0,
            "mean_midi": None,
            "mean_note": None,
            "pitch_range_hz": 0.0,
            "pitch_range_st": None,
        }

    if sound is None:
        sound = parselmouth.Sound(y.astype(np.float64), sampling_frequency=float(sr))
    if pitch is None:
        pitch = _build_praat_pitch(sound)

    selected = pitch.selected_array
    f0 = np.asarray(selected["frequency"], dtype=np.float64)
    strength = np.asarray(selected["strength"], dtype=np.float64)
    times = np.asarray(pitch.xs(), dtype=np.float64)

    pitch_track: list[dict[str, Any]] = []
    voiced_f0_list: list[float] = []
    voiced_midi_list: list[float] = []

    for idx, t in enumerate(times):
        raw_f0 = float(f0[idx]) if idx < len(f0) else 0.0
        voiced = bool(np.isfinite(raw_f0) and raw_f0 > 0.0)
        f0_v: float | None = raw_f0 if voiced else None
        midi_v: float | None = None
        note: str | None = None
        cents_offset: float | None = None
        if f0_v is not None:
            midi_v = _hz_to_midi_value(f0_v)
            note = _midi_to_note_name(midi_v)
            cents_offset = round(float((midi_v - round(midi_v)) * 100.0), 2)
            voiced_f0_list.append(f0_v)
            voiced_midi_list.append(midi_v)

        conf = (
            float(np.clip(strength[idx], 0.0, 1.0))
            if (voiced and idx < len(strength) and np.isfinite(strength[idx]))
            else 0.0
        )
        pitch_track.append(
            {
                "time": float(t),
                "f0_hz": f0_v,
                "midi": midi_v,
                "note": note,
                "cents_offset": cents_offset,
                "confidence": conf,
                "voiced": voiced,
            }
        )

    voiced_f0 = np.asarray(voiced_f0_list, dtype=np.float64)
    voiced_midi = np.asarray(voiced_midi_list, dtype=np.float64)
    mean_f0 = float(np.mean(voiced_f0)) if voiced_f0.size else 0.0
    mean_midi = float(np.mean(voiced_midi)) if voiced_midi.size else None
    mean_note = _hz_to_note_name(mean_f0) if mean_f0 > 0.0 else None
    if voiced_midi.size >= 2:
        pitch_range_st: float | None = round(
            float(np.percentile(voiced_midi, 95) - np.percentile(voiced_midi, 5)), 2
        )
    elif voiced_midi.size == 1:
        pitch_range_st = 0.0
    else:
        pitch_range_st = None

    return {
        "pitch_track": pitch_track,
        "mean_f0_hz": mean_f0,
        "mean_midi": mean_midi,
        "mean_note": mean_note,
        "pitch_range_hz": float(np.max(voiced_f0) - np.min(voiced_f0)) if voiced_f0.size else 0.0,
        "pitch_range_st": pitch_range_st,
    }


def _collect_confident_midis_in_windows(
    pitch_track: list[dict[str, Any]],
    windows: list[tuple[float, float]] | None = None,
) -> list[float]:
    midis: list[float] = []
    for pt in pitch_track:
        if not pt.get("voiced"):
            continue
        midi_val = pt.get("midi")
        conf_val = float(pt.get("confidence", 0.0) or 0.0)
        if midi_val is None or conf_val < 0.55:
            continue
        if windows is not None:
            t_val = float(pt.get("time", -1.0))
            if not any(lo <= t_val <= hi for lo, hi in windows):
                continue
        midis.append(float(midi_val))
    return midis


def _compute_vowel_pitch_range_st(
    pitch_track: list[dict[str, Any]],
    syllable_details: list[dict[str, Any]],
) -> float | None:
    """Compute outlier-resistant semitone range from confident voiced vowel frames."""
    vowel_windows = [
        (
            float(d.get("p_center_time", 0.0)) - 0.015,
            float(d.get("p_center_time", 0.0)) + float(d.get("vowel_duration", 0.0)) + 0.015,
        )
        for d in syllable_details
    ]
    midis = _collect_confident_midis_in_windows(pitch_track, vowel_windows) if vowel_windows else []
    if len(midis) < 2:
        syl_midis = [
            _hz_to_midi_value(float(d["f0_hz"]))
            for d in syllable_details
            if d.get("f0_hz") is not None and float(d["f0_hz"]) > 0.0
        ]
        if len(syl_midis) >= 2:
            midis = syl_midis
    if len(midis) < 2:
        midis = _collect_confident_midis_in_windows(pitch_track, windows=None)
    if not midis:
        return None
    if len(midis) == 1:
        return 0.0

    arr = np.asarray(midis, dtype=np.float64)
    inliers = arr[np.abs(arr - float(np.median(arr))) <= 10.0]
    if inliers.size < 2:
        inliers = arr
    return round(float(np.percentile(inliers, 90) - np.percentile(inliers, 10)), 2)


def _normalize_mono_resampled(y: np.ndarray, sr: int, target_sr: int) -> tuple[np.ndarray, int]:
    if y.ndim > 1:
        y = np.mean(y, axis=1)
    if y.dtype.kind in {"i", "u"}:
        y = y / float(np.iinfo(y.dtype).max)
    mono = np.asarray(y, dtype=np.float32)
    if sr != target_sr:
        mono = np.asarray(resample_poly(mono, target_sr, sr), dtype=np.float32)
        sr = target_sr
    return mono, int(sr)


def _decode_audio_source(
    audio_source: str | bytes | io.BytesIO, sample_rate: int
) -> tuple[np.ndarray, int]:
    """Decode audio from a filepath, raw bytes, or BytesIO into a mono float32 array."""
    source_obj: str | io.BytesIO = (
        io.BytesIO(audio_source) if isinstance(audio_source, bytes) else audio_source
    )
    if sf is not None:
        try:
            if isinstance(source_obj, io.BytesIO):
                source_obj.seek(0)
            y, sr = sf.read(source_obj, always_2d=False)
            return _normalize_mono_resampled(np.asarray(y, dtype=np.float32), int(sr), sample_rate)
        except (ValueError, RuntimeError) as e:
            logger.warning("[_decode_audio_source] soundfile load failed: %s, trying scipy", e)

    if isinstance(source_obj, io.BytesIO):
        source_obj.seek(0)
    try:
        sr, y = scipy_wavfile.read(source_obj)
    except Exception as exc:
        raise ValueError(f"Could not read audio file: {exc}") from exc
    return _normalize_mono_resampled(y, int(sr), sample_rate)


def _load_audio_samples(audio_path: str, sample_rate: int) -> tuple[np.ndarray, int]:
    """Load audio from path using soundfile or scipy fallback."""
    return _decode_audio_source(audio_path, sample_rate)


def _analyze_prosody_waveform(samples: np.ndarray, sample_rate: int) -> dict[str, Any]:
    """Analyze an in-memory waveform for Prosody Lab visualization."""
    if samples.size == 0 or sample_rate <= 0:
        raise ValueError("Audio file is empty")

    pitch_y, pitch_sr = _normalize_mono_resampled(samples, int(sample_rate), 22050)
    recording_id = uuid.uuid4().hex
    sound = parselmouth.Sound(pitch_y.astype(np.float64), sampling_frequency=float(pitch_sr))
    praat_pitch = _build_praat_pitch(sound)
    pitch = _compute_pitch_track(pitch_y, pitch_sr, sound=sound, pitch=praat_pitch)
    syllable_data = detect_syllables_and_pcenters(pitch_y, pitch_sr, sound=sound, pitch=praat_pitch)
    markers = syllable_data["nuclei_times"]
    p_centers = syllable_data["p_center_times"] or markers
    syllable_details = syllable_data["syllable_details"]
    pause_spans = _heuristic_pause_spans(pitch_y, pitch_sr)

    syllable_count = len(markers)
    total_duration = len(pitch_y) / pitch_sr if pitch_sr else 0.0
    pause_duration = sum(segment["duration"] for segment in pause_spans)
    speaking_duration = max(0.05, total_duration - pause_duration)
    rhythm_balance = max(
        0.0, min(1.0, 1.0 - (pause_duration / total_duration if total_duration else 0.0))
    )
    vowel_pitch_range_st = _compute_vowel_pitch_range_st(pitch["pitch_track"], syllable_details)
    if vowel_pitch_range_st is None:
        vowel_pitch_range_st = pitch["pitch_range_st"]

    summary = {
        "duration_seconds": float(total_duration),
        "syllable_count": int(syllable_count),
        "pause_count": int(len(pause_spans)),
        "rhythm_balance": float(rhythm_balance),
        "mean_f0_hz": float(pitch["mean_f0_hz"]),
        "mean_midi": pitch["mean_midi"],
        "mean_note": pitch["mean_note"],
        "pitch_range_st": vowel_pitch_range_st,
        "stress_contrast": syllable_data["stress_contrast"],
        "speech_rate": round(float(syllable_count / total_duration), 2)
        if total_duration > 0.05
        else None,
        "articulation_rate": round(float(syllable_count / speaking_duration), 2)
        if total_duration > 0.05
        else None,
        "npvi": _compute_vocalic_npvi(syllable_data["vowel_durations"]),
    }

    return {
        "recording_id": recording_id,
        "summary": summary,
        "pitch_track": pitch["pitch_track"],
        "syllable_onsets": markers,
        "syllable_p_centers": p_centers,
        "syllable_details": syllable_details,
        "pause_spans": pause_spans,
        "raw_feedback": "",
        "analysis_source": "heuristic",
    }


def analyze_prosody_recording(audio_path: str) -> dict[str, Any]:
    """Analyze a recording for Prosody Lab visualization."""
    pitch_y, pitch_sr = _load_audio_samples(audio_path, 22050)
    return _analyze_prosody_waveform(pitch_y, pitch_sr)


def generate_prosody_reference(target_text: str) -> dict[str, Any]:
    """Synthesize reference audio for target_text, analyze prosody in memory, and build a beat-aligned phrase."""
    clean_text = target_text.strip()
    if not clean_text:
        raise ValueError("Target sentence cannot be empty")

    try:
        ref_audio = OmniVoiceTTSProvider().synthesize(clean_text, output_sample_rate=16000)
        audio_bytes = ref_audio.audio_bytes
        mime_type = "audio/ogg" if ref_audio.format == "ogg" else "audio/wav"
        synthesis_source = "omnivoice"
    except (ValueError, FileNotFoundError, RuntimeError) as exc:
        logger.info("[generate_prosody_reference] Using synthetic prosody fallback: %s", exc)
        audio_bytes = _synthesize_fallback_prosody_wav(clean_text, sample_rate=16000)
        mime_type = "audio/wav"
        synthesis_source = "synthetic_fallback"

    samples, sr = _decode_audio_source(audio_bytes, 22050)
    analysis = _analyze_prosody_waveform(samples, sr)
    phrase = build_prosody_phrase_from_text_and_analysis(clean_text, analysis)

    return {
        "target_text": clean_text,
        "audio_base64": base64.b64encode(audio_bytes).decode("ascii"),
        "mime_type": mime_type,
        "phrase": phrase,
        "analysis": analysis,
        "synthesis_source": synthesis_source,
    }
