"""Tests for Prosody Lab analysis helpers and hybrid acoustic P-center syllable detection."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
import pytest
from fastapi.testclient import TestClient
from numpy.typing import NDArray
from scipy.signal import butter, sosfiltfilt

from app.main import app
from src.audio.prosody_lab import (
    _compute_vowel_pitch_range_st,
    _load_audio_samples,
    analyze_prosody_recording,
    build_prosody_phrase_from_text_and_analysis,
    detect_syllables_and_pcenters,
    generate_prosody_reference,
    syllabify_english_text,
)


def _synthesize_test_utterance(
    sr: int,
    vowel_specs: list[tuple[float, float, float]],
    sibilant_bursts: list[tuple[float, float]] | None = None,
    amplitudes: list[float] | None = None,
) -> NDArray[np.int16]:
    """Build multi-syllable voiced waveform with optional unvoiced sibilant bursts."""
    total_dur = max(t + d for t, d, _ in vowel_specs) + 0.35
    n_samples = int(round(total_dur * sr))
    y = np.zeros(n_samples, dtype=np.float64)
    rng = np.random.default_rng(42)

    for idx, (start_t, dur_t, f0) in enumerate(vowel_specs):
        s_idx = int(round(start_t * sr))
        n_v = int(round(dur_t * sr))
        t_vec = np.arange(n_v, dtype=np.float64) / sr
        sig = np.zeros(n_v, dtype=np.float64)
        for h in range(1, 16):
            if h * f0 >= 3200.0:
                break
            sig += (1.0 / (h**0.65)) * np.sin(2.0 * np.pi * h * f0 * t_vec)
        sos = butter(3, [450.0 / (0.5 * sr), 2200.0 / (0.5 * sr)], btype="bandpass", output="sos")
        sig = sosfiltfilt(sos, sig)
        sig /= max(float(np.max(np.abs(sig))), 1e-6)
        env = np.ones(n_v, dtype=np.float64)
        atk = min(int(0.018 * sr), n_v // 3)
        rel = min(int(0.025 * sr), n_v // 3)
        if atk > 1:
            env[:atk] = 0.5 * (1.0 - np.cos(np.pi * np.arange(atk) / atk))
        if rel > 1:
            env[-rel:] = 0.5 * (1.0 + np.cos(np.pi * np.arange(rel) / rel))
        amp = amplitudes[idx] if amplitudes else 0.65
        y[s_idx : s_idx + n_v] += amp * sig * env

    for b_start, b_dur in sibilant_bursts or []:
        b_idx = int(round(b_start * sr))
        n_b = int(round(b_dur * sr))
        noise = rng.standard_normal(n_b)
        sos_s = butter(
            4, [4200.0 / (0.5 * sr), 7500.0 / (0.5 * sr)], btype="bandpass", output="sos"
        )
        sib = sosfiltfilt(sos_s, noise)
        sib /= max(float(np.max(np.abs(sib))), 1e-6)
        y[b_idx : b_idx + n_b] += 0.55 * sib

    y = np.clip(y, -0.98, 0.98)
    return (y * 32767.0).astype(np.int16)


def test_analyze_prosody_recording_returns_summary(
    dummy_wav_factory: Callable[..., Path],
    create_dummy_wav: Callable[..., tuple[int, NDArray[np.int16]]],
) -> None:
    sample_rate = 44100
    _, tone = create_dummy_wav(
        duration=0.4, sample_rate=sample_rate, frequency=220.0, amplitude=0.4
    )
    silence = np.zeros(int(sample_rate * 0.2), dtype=np.int16)
    audio_path = dummy_wav_factory(
        "sample.wav",
        sample_rate=sample_rate,
        waveform=np.concatenate([tone, silence, tone]),
    )

    result = analyze_prosody_recording(str(audio_path))

    assert result["recording_id"]
    assert result["analysis_source"] == "heuristic"
    assert result["summary"]["syllable_count"] == 2
    assert result["summary"]["pause_count"] > 0
    assert result["summary"]["rhythm_balance"] > 0
    assert result["summary"]["mean_f0_hz"] > 0
    assert result["summary"]["speech_rate"] is not None
    assert result["summary"]["articulation_rate"] is not None
    assert result["summary"]["npvi"] is not None
    assert len(result["pitch_track"]) > 0
    assert isinstance(result["syllable_onsets"], list)
    assert len(result["syllable_p_centers"]) == 2
    assert len(result["syllable_details"]) == 2


def test_silent_recording_has_no_syllables_or_speech_rate(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    path = dummy_wav_factory(duration=1.0, amplitude=0.0)
    result = analyze_prosody_recording(str(path))
    assert result["syllable_onsets"] == []
    assert result["syllable_details"] == []
    assert result["summary"]["syllable_count"] == 0
    assert result["summary"]["speech_rate"] == 0.0
    assert result["summary"]["articulation_rate"] == 0.0


def test_prosody_rejects_recording_shorter_than_pitch_window(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    client = TestClient(app)
    for duration, expected_status in [(0.046, 400), (0.047, 200)]:
        path = dummy_wav_factory(duration=duration, frequency=220.0)
        with path.open("rb") as audio_file:
            response = client.post(
                "/api/prosody-lab/analyze",
                files={"audio": ("short.wav", audio_file, "audio/wav")},
            )
        assert response.status_code == expected_status
        if expected_status == 400:
            assert "too short" in response.json()["detail"].lower()


def test_hybrid_pcenter_detector_ignores_unvoiced_sibilant_bursts(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    sample_rate = 22050
    waveform = _synthesize_test_utterance(
        sample_rate,
        vowel_specs=[
            (0.22, 0.18, 130.0),
            (0.55, 0.06, 118.0),
            (0.76, 0.21, 145.0),
            (1.15, 0.19, 135.0),
        ],
        sibilant_bursts=[
            (0.14, 0.08),
            (0.68, 0.08),
            (1.06, 0.09),
            (1.38, 0.09),
        ],
    )
    audio_path = dummy_wav_factory(
        "sibilant_phrase.wav", sample_rate=sample_rate, waveform=waveform
    )

    result = analyze_prosody_recording(str(audio_path))

    assert result["summary"]["syllable_count"] == 4
    assert len(result["syllable_details"]) == 4
    # First syllable has a pre-beat sibilant burst at 0.12s before vowel at 0.22s
    first_detail = result["syllable_details"][0]
    assert 0.20 <= first_detail["p_center_time"] <= 0.25
    assert first_detail["pre_duration"] > 0.02


def test_detect_syllables_and_pcenters_handles_empty_input() -> None:
    empty = detect_syllables_and_pcenters(np.array([], dtype=np.float32), 22050)
    assert empty["nuclei_times"] == []
    assert empty["p_center_times"] == []
    assert empty["syllable_details"] == []


def test_syllabify_english_text_splits_words_and_marks_function_words() -> None:
    items = syllabify_english_text("We need to focus on the core... problems first.")
    texts = [item["text"] for item in items]
    assert texts == [
        "We",
        "need",
        "to",
        "fo-",
        "cus",
        "on",
        "the",
        "core...",
        "prob-",
        "lems",
        "first",
    ]
    assert items[0]["is_function_word"] is True
    assert items[1]["is_function_word"] is False
    assert items[3]["pre"] == "f"
    assert items[3]["vowel"] == "o"
    assert items[7]["has_pause_after"] is True
    assert items[-1]["has_pause_after"] is True


def test_generate_prosody_reference_uses_synthetic_fallback_and_builds_phrase(
    monkeypatch: object,
) -> None:
    import os

    monkeypatch.delenv("OMNIVOICE_TTS_PATH", raising=False)  # type: ignore[attr-defined]
    os.environ.pop("OMNIVOICE_TTS_PATH", None)

    result = generate_prosody_reference("We need to focus on the core... problems first")
    assert result["synthesis_source"] == "synthetic_fallback"
    assert result["mime_type"] == "audio/wav"
    assert len(result["audio_base64"]) > 100
    phrase = result["phrase"]
    assert phrase["id"] == "custom"
    assert phrase["bpm"] == 88
    assert phrase["pauseGate"] is not None
    assert len(phrase["feet"]) >= 2
    assert len(phrase["syllables"]) == 11
    for idx, syl in enumerate(phrase["syllables"]):
        assert syl["index"] == idx
        assert "beat" in syl
        assert "dur" in syl
        assert "pre" in syl
        assert "vowel" in syl
        assert "isGhost" in syl
        assert "isFinal" in syl


def test_prosody_lab_reference_endpoint_returns_custom_phrase(
    monkeypatch: object,
) -> None:
    monkeypatch.delenv("OMNIVOICE_TTS_PATH", raising=False)  # type: ignore[attr-defined]
    client = TestClient(app)
    response = client.post(
        "/api/prosody-lab/reference",
        json={"target_text": "I said fifteen percent, not fifty."},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["target_text"] == "I said fifteen percent, not fifty."
    assert payload["synthesis_source"] in {"omnivoice", "synthetic_fallback"}
    assert payload["phrase"]["id"] == "custom"
    assert len(payload["phrase"]["syllables"]) == 9
    assert payload["analysis"]["summary"]["syllable_count"] >= 1


def test_prosody_lab_analyze_endpoint_accepts_wav(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    wav_path = dummy_wav_factory("prosody_endpoint.wav", duration=0.5, frequency=220.0)
    client = TestClient(app)
    with open(wav_path, "rb") as audio_file:
        response = client.post(
            "/api/prosody-lab/analyze",
            files={"audio": ("sample.wav", audio_file, "audio/wav")},
        )
    assert response.status_code == 200
    payload = response.json()
    assert payload["success"] is True
    assert payload["recording_id"]
    assert payload["summary"]["duration_seconds"] > 0
    assert isinstance(payload["pitch_track"], list)
    assert isinstance(payload["syllable_onsets"], list)


def test_prosody_lab_analyze_endpoint_maps_conversion_and_size_errors(
    monkeypatch: object,
) -> None:
    from app.utils.audio import AudioConversionError

    client = TestClient(app)

    async def raise_conversion(_upload: object) -> str:
        raise AudioConversionError("Could not convert .mp3 audio.")

    monkeypatch.setattr("app.api.prosody_lab.save_upload_to_temp", raise_conversion)  # type: ignore[attr-defined]
    bad_resp = client.post(
        "/api/prosody-lab/analyze",
        files={"audio": ("bad.mp3", b"not-audio", "audio/mpeg")},
    )
    assert bad_resp.status_code == 400
    assert "convert" in bad_resp.json()["detail"].lower()

    async def raise_oversized(_upload: object) -> str:
        raise AudioConversionError("Uploaded file exceeds maximum size of 25 MB.")

    monkeypatch.setattr("app.api.prosody_lab.save_upload_to_temp", raise_oversized)  # type: ignore[attr-defined]
    big_resp = client.post(
        "/api/prosody-lab/analyze",
        files={"audio": ("big.wav", b"0" * 16, "audio/wav")},
    )
    assert big_resp.status_code == 413
    assert "maximum size" in big_resp.json()["detail"].lower()


def test_build_prosody_phrase_handles_long_sentences_monotonically() -> None:
    long_text = (
        "Every Thursday morning, our dedicated engineering team reviews complicated "
        "pronunciation recordings carefully before sharing practical rhythm feedback."
    )
    phrase = build_prosody_phrase_from_text_and_analysis(long_text, {"syllable_details": []})
    syllables = phrase["syllables"]
    assert len(syllables) >= 40
    beats = [float(s["beat"]) for s in syllables]
    assert all(0.16 <= b <= 3.86 for b in beats)
    assert all(beats[i] <= beats[i + 1] for i in range(len(beats) - 1))


def test_monotone_monotimed_recording_reports_flat_stress_and_narrow_pitch(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    sr = 22050
    waveform = _synthesize_test_utterance(
        sr,
        vowel_specs=[
            (0.20, 0.14, 150.0),
            (0.50, 0.14, 150.0),
            (0.80, 0.14, 150.0),
            (1.10, 0.14, 150.0),
        ],
        amplitudes=[0.55, 0.55, 0.55, 0.55],
    )
    path = dummy_wav_factory("monotone.wav", sample_rate=sr, waveform=waveform)
    result = analyze_prosody_recording(str(path))

    assert result["summary"]["syllable_count"] == 4
    assert result["summary"]["stress_contrast"] is not None
    assert result["summary"]["stress_contrast"] < 0.25
    assert result["summary"]["pitch_range_st"] is not None
    assert result["summary"]["pitch_range_st"] < 1.5
    assert all(0.40 <= d["prominence"] <= 0.60 for d in result["syllable_details"])
    assert not any(d["is_stressed"] for d in result["syllable_details"])


def test_expressive_stress_timed_recording_reports_strong_contrast(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    sr = 22050
    waveform = _synthesize_test_utterance(
        sr,
        vowel_specs=[
            (0.18, 0.06, 115.0),
            (0.38, 0.22, 185.0),
            (0.76, 0.06, 115.0),
            (0.96, 0.22, 185.0),
        ],
        amplitudes=[0.20, 0.85, 0.20, 0.85],
    )
    path = dummy_wav_factory("expressive.wav", sample_rate=sr, waveform=waveform)
    result = analyze_prosody_recording(str(path))

    assert result["summary"]["syllable_count"] == 4
    assert result["summary"]["stress_contrast"] is not None
    assert result["summary"]["stress_contrast"] >= 0.50
    assert result["summary"]["pitch_range_st"] is not None
    assert result["summary"]["pitch_range_st"] >= 4.0
    details = result["syllable_details"]
    assert details[0]["is_stressed"] is False
    assert details[1]["is_stressed"] is True
    assert details[2]["is_stressed"] is False
    assert details[3]["is_stressed"] is True


def test_vowel_pitch_range_rejects_creak_and_octave_jump_outliers() -> None:
    syllable_details = [
        {"p_center_time": 0.20, "vowel_duration": 0.14, "f0_hz": 165.0},
        {"p_center_time": 0.55, "vowel_duration": 0.14, "f0_hz": 166.0},
        {"p_center_time": 0.90, "vowel_duration": 0.14, "f0_hz": 164.0},
    ]
    pitch_track = [
        # Outside vowel / low-confidence spikes & octave jump
        {"time": 0.05, "midi": 76.0, "confidence": 0.35, "voiced": True},
        {"time": 0.22, "midi": 52.0, "confidence": 0.85, "voiced": True},
        {"time": 0.26, "midi": 52.2, "confidence": 0.88, "voiced": True},
        {"time": 0.30, "midi": 36.0, "confidence": 0.90, "voiced": True},  # octave jump > 10 st
        {"time": 0.58, "midi": 52.4, "confidence": 0.86, "voiced": True},
        {"time": 0.62, "midi": 52.1, "confidence": 0.84, "voiced": True},
        {"time": 0.78, "midi": 74.0, "confidence": 0.42, "voiced": True},  # unvoiced/creak edge
        {"time": 0.92, "midi": 51.9, "confidence": 0.87, "voiced": True},
        {"time": 0.96, "midi": 52.3, "confidence": 0.85, "voiced": True},
    ]
    pitch_range = _compute_vowel_pitch_range_st(pitch_track, syllable_details)
    assert pitch_range is not None
    assert pitch_range < 1.5


def test_stress_contrast_ignores_single_clipped_outlier(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    sr = 22050
    specs = [(0.18 + i * 0.24, 0.14, 150.0) for i in range(9)] + [(2.34, 0.06, 150.0)]
    amps = [0.55] * 9 + [0.18]
    waveform = _synthesize_test_utterance(sr, vowel_specs=specs, amplitudes=amps)
    path = dummy_wav_factory("single_outlier.wav", sample_rate=sr, waveform=waveform)
    result = analyze_prosody_recording(str(path))

    assert result["summary"]["syllable_count"] == 10
    assert result["summary"]["stress_contrast"] is not None
    assert result["summary"]["stress_contrast"] < 0.25


class TestSoundfileFallback:
    """Tests for soundfile optional dependency fallback paths."""

    def test_soundfile_none_uses_scipy_fallback(
        self, dummy_wav_factory: Callable[..., Path]
    ) -> None:
        sample_rate = 16000
        wav_path = dummy_wav_factory(duration=0.1, sample_rate=sample_rate, frequency=440.0)
        with patch("src.audio.prosody_lab.sf", None):
            y, sr = _load_audio_samples(str(wav_path), sample_rate)
        assert len(y) > 0
        assert sr == sample_rate

    def test_soundfile_load_failure_falls_back(
        self, dummy_wav_factory: Callable[..., Path]
    ) -> None:
        sample_rate = 16000
        wav_path = dummy_wav_factory(duration=0.1, sample_rate=sample_rate, frequency=440.0)
        mock_sf = MagicMock()
        mock_sf.read.side_effect = ValueError("Corrupted file")
        with patch("src.audio.prosody_lab.sf", mock_sf):
            y, sr = _load_audio_samples(str(wav_path), sample_rate)
        assert len(y) > 0
        assert sr == sample_rate


class TestEmptyAudioHandling:
    """Tests for empty audio error handling in prosody analysis."""

    def test_empty_audio_raises_valueerror(self, dummy_wav_factory: Callable[..., Path]) -> None:
        audio_path = dummy_wav_factory(
            "empty.wav", sample_rate=16000, waveform=np.array([], dtype=np.int16)
        )
        with pytest.raises(ValueError, match="Audio file is empty"):
            analyze_prosody_recording(str(audio_path))
