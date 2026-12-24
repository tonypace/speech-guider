"""End-to-end HTTP contract tests for backend pipelines consumed by the frontend.

Only neural tensor forward passes and external TTS synthesis are stubbed; all FastAPI
routes, Praat prosody, R6 13-channel canonical conversion, pronunciation diagnostics,
parity trace serialization, comparison caching, and feedback export run for real.
"""

from __future__ import annotations

import io
import json
import wave
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import torch
from fastapi.testclient import TestClient

from app.main import app
from app.services.parity_trace import build_packet_index, parity_trace_store
from src.audio.reference_tts import ReferenceAudio
from src.models.alignment import (
    AlignmentResult,
    PhonemeAlignment,
    PronunciationError,
    SentenceAlignment,
    SyllableAlignment,
    WordAlignment,
)
from src.services.comparison_cache import ComparisonCache

REQUIRED_R6_FRAME_KEYS = {
    "lip_aperture",
    "lip_protrusion",
    "labiodental_retraction",
    "tongue_tip_constriction_location",
    "tongue_tip_constriction_degree",
    "tongue_tip_pitch",
    "tongue_blade_constriction_location",
    "tongue_blade_constriction_degree",
    "tongue_body_constriction_location",
    "tongue_body_constriction_degree",
    "velic_aperture",
    "glottal_aperture",
    "lateral_tongue_drop",
    "sibilance",
}


def _make_wav_bytes(duration_s: float = 1.0, sample_rate: int = 16000) -> bytes:
    n = int(round(duration_s * sample_rate))
    t = np.arange(n, dtype=np.float64) / sample_rate
    # Modulated voiced signal so Praat pitch + syllable energy find real variation.
    env = 0.25 + 0.55 * (0.5 * (1.0 - np.cos(2.0 * np.pi * 3.0 * t)))
    freq = 165.0 + 45.0 * np.sin(2.0 * np.pi * 1.5 * t)
    phase = 2.0 * np.pi * np.cumsum(freq) / sample_rate
    pcm16 = np.clip(env * np.sin(phase) * 32767.0, -32768, 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm16.tobytes())
    return buf.getvalue()


class _StubR6Predictor:
    device = "cpu"
    badges = None

    def predict_with_metadata(
        self, audio_tensor: torch.Tensor, sample_rate: int, capture_parity: bool = False
    ) -> dict[str, Any]:
        del sample_rate
        n_samples = int(audio_tensor.numel())
        n_frames = max(5, n_samples // 320)
        n_hops = max(1, (n_frames + 4) // 5)
        t = torch.linspace(0.15, 0.85, n_frames)
        tvs_13ch = torch.stack([(t + i * 0.03) % 1.0 for i in range(13)], dim=1)
        out: dict[str, Any] = {
            "tvs_13ch": tvs_13ch,
            "sibilance": torch.linspace(0.0, 0.7, n_frames),
            "center_samples": torch.arange(n_frames, dtype=torch.long) * 320 + 160,
            "metadata": {
                "model_version": "r6",
                "backend": "stub_r6",
                "frame_count": n_frames,
            },
        }
        if capture_parity:
            out["parity_capture"] = {
                "runtime": {"backend": "stub_r6", "precision": "fp32"},
                "trunk_sha256": "0" * 64,
                "input_pcm": np.zeros(n_hops * 1600, dtype=np.float32),
                "raw_windows": np.zeros((n_hops, 19200), dtype=np.float32),
                "committed_11ch": np.zeros((n_hops, 5, 11), dtype=np.float32),
                "packets": build_packet_index(n_hops, n_hops * 1600),
            }
        return out


class _StubAligner:
    def align_with_posteriors(
        self,
        audio_tensor: torch.Tensor,
        text: str,
        sample_rate: int = 16000,
        allow_partial: bool = False,
    ) -> AlignmentResult:
        del allow_partial
        dur = max(0.4, float(audio_tensor.numel()) / sample_rate)
        words = [
            WordAlignment(
                word="Think",
                start_time=0.05,
                end_time=min(0.45, dur * 0.5),
                phonemes=[
                    PhonemeAlignment("θ", 0.05, 0.15, -5.2, True, "s", False, False, "red"),
                    PhonemeAlignment("ɪ", 0.15, 0.30, -0.4, False, "ɪ", True, True, "clear"),
                    PhonemeAlignment("ŋ", 0.30, 0.45, -0.3, False, "ŋ", False, True, "clear"),
                ],
                syllables=[
                    SyllableAlignment(
                        syllable_index=0,
                        phonemes_target=["θ", "ɪ", "ŋ"],
                        phonemes_predicted=["s", "ɪ", "ŋ"],
                        start_time=0.05,
                        end_time=min(0.45, dur * 0.5),
                        score=-1.9,
                        severity="red",
                        phoneme_severities=["red", "clear", "clear"],
                    )
                ],
            ),
            WordAlignment(
                word="today",
                start_time=min(0.50, dur * 0.55),
                end_time=dur,
                phonemes=[
                    PhonemeAlignment("t", 0.50, 0.62, -0.2, False, "t", False, False, "clear"),
                    PhonemeAlignment("ə", 0.62, 0.78, -0.2, False, "ə", True, True, "clear"),
                    PhonemeAlignment("d", 0.78, 0.95, -0.2, False, "d", False, True, "clear"),
                ],
                syllables=[
                    SyllableAlignment(
                        syllable_index=0,
                        phonemes_target=["t", "ə", "d"],
                        phonemes_predicted=["t", "ə", "d"],
                        start_time=min(0.50, dur * 0.55),
                        end_time=dur,
                        score=-0.2,
                        severity="clear",
                        phoneme_severities=["clear", "clear", "clear"],
                    )
                ],
            ),
        ]
        n_frames = max(1, int(audio_tensor.numel()) // 320)
        return AlignmentResult(
            errors=[PronunciationError("substitution", "θ", "s", "Think")],
            alignment=SentenceAlignment(
                text=text, words=words, total_duration=dur, overall_score=-1.1
            ),
            log_probs=np.zeros((n_frames, 46), dtype=np.float32),
            ipa_to_id={},
            id_to_ipa={},
        )


def test_analyze_to_feedback_export_contract(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    feedback_dir = tmp_path / "feedback"
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(feedback_dir))
    monkeypatch.setenv("SPEECH_GUIDER_R6_INTAKE_DIR", str(tmp_path / "intake"))
    monkeypatch.setattr("app.api.analyze.get_ssl_predictor", _StubR6Predictor)
    monkeypatch.setattr("app.services.ssl_inference.get_ssl_predictor", _StubR6Predictor)
    monkeypatch.setattr("app.api.analyze.get_forced_aligner", _StubAligner)
    parity_trace_store.clear()

    client = TestClient(app)
    job_resp = client.post("/api/analysis-jobs")
    assert job_resp.status_code == 201
    job_id = job_resp.json()["job_id"]

    wav_bytes = _make_wav_bytes(duration_s=1.0)
    resp = client.post(
        "/api/analyze",
        files={"audio": ("student.wav", wav_bytes, "audio/wav")},
        data={
            "target_text": "Think today",
            "job_id": job_id,
            "capture_parity": "true",
            "view": "Analysis",
            "side": "student",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["job_id"] == job_id

    traj = body["ssl_trajectory"]
    assert traj["frame_rate"] == 50
    assert traj["frame_count"] == len(traj["frames"]) > 0
    for frame in traj["frames"]:
        assert REQUIRED_R6_FRAME_KEYS.issubset(frame.keys())
        for key in REQUIRED_R6_FRAME_KEYS:
            val = frame[key]
            assert isinstance(val, int | float) and np.isfinite(val) and 0.0 <= val <= 1.0

    assert len(body["alignment"]["words"]) == 2
    assert len(body["alignment"]["words"][0]["syllables"]) == 1
    assert "pitch_range" in body["prosody"]
    assert "categories" in body["pronunciation_diagnostics"]
    stream_id = body["parity_stream_id"]
    assert isinstance(stream_id, str) and stream_id

    export_resp = client.post(
        "/api/export-feedback",
        files={
            "audio": ("analysis_recording.wav", wav_bytes, "audio/wav"),
            "payload_file": (
                "payload.json",
                json.dumps({"analysis": body}).encode("utf-8"),
                "application/json",
            ),
            "parity_streams_file": (
                "parity.json",
                json.dumps([{"stream_id": stream_id}]).encode("utf-8"),
                "application/json",
            ),
        },
        data={
            "tab": "analysis",
            "target_text": "Think today",
            "note": "contract check",
            "include_parity_trace": "true",
        },
    )
    assert export_resp.status_code == 200
    export_body = export_resp.json()
    assert export_body["success"] is True
    packet_dir = Path(export_body["packet_dir"])
    assert (packet_dir / "interaction.json").is_file()
    assert (packet_dir / "r6_parity" / stream_id / "build.json").is_file()


def test_reference_animation_contract_and_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    wav_bytes = _make_wav_bytes(duration_s=0.8)

    class _StubTTS:
        def synthesize(self, text: str, output_sample_rate: int = 8000) -> ReferenceAudio:
            del text, output_sample_rate
            return ReferenceAudio(
                audio_bytes=wav_bytes,
                sample_rate=16000,
                duration_seconds=0.8,
                format="wav",
            )

        def cache_identity(self) -> dict[str, str]:
            return {"provider": "stub_tts", "version": "1"}

    cache = ComparisonCache(max_entries=8, default_ttl_seconds=60, use_temp_files=False)
    monkeypatch.setattr("app.api.comparison.get_comparison_cache", lambda: cache)
    monkeypatch.setattr("app.api.comparison.TTSProviderFactory.create", lambda _name: _StubTTS())
    monkeypatch.setattr("app.api.comparison.get_ssl_cache_identity", lambda: {"model": "stub_r6"})
    monkeypatch.setattr("app.api.comparison.get_ssl_predictor", _StubR6Predictor)
    monkeypatch.setattr("app.services.ssl_inference.get_ssl_predictor", _StubR6Predictor)
    monkeypatch.setattr("app.api.comparison.get_forced_aligner", _StubAligner)
    monkeypatch.setattr("app.api.comparison.get_prebaked_reference", lambda _text: None)
    del tmp_path

    client = TestClient(app)
    payload = {
        "target_text": "Fresh contract probe sentence.",
        "include_alignment": True,
        "capture_parity": True,
        "view": "Comparison",
    }
    first = client.post("/api/reference-animation", json=payload)
    assert first.status_code == 200
    body1 = first.json()
    assert body1["cached"] is False
    assert body1["audio_base64"]
    assert body1["audio_format"] == "wav"
    assert body1["frame_rate"] == 50
    assert body1["frame_count"] == len(body1["frames"]) > 0
    assert body1["parity_stream_id"]
    assert len(body1["alignment"]["words"]) == 2
    for frame in body1["frames"]:
        assert REQUIRED_R6_FRAME_KEYS.issubset(frame.keys())
        assert all(0.0 <= float(frame[k]) <= 1.0 for k in REQUIRED_R6_FRAME_KEYS)

    second = client.post("/api/reference-animation", json=payload)
    assert second.status_code == 200
    body2 = second.json()
    assert body2["cached"] is True
    assert body2["frame_count"] == body1["frame_count"]


def test_prosody_lab_analyze_and_reference_contract() -> None:
    client = TestClient(app)
    wav_bytes = _make_wav_bytes(duration_s=1.4, sample_rate=16000)

    analyze_resp = client.post(
        "/api/prosody-lab/analyze",
        files={"audio": ("prosody.wav", wav_bytes, "audio/wav")},
    )
    assert analyze_resp.status_code == 200
    body = analyze_resp.json()
    assert body["recording_id"]
    assert body["success"] is True
    summary = body["summary"]
    for key in ("duration_seconds", "syllable_count", "npvi", "pitch_range_st", "stress_contrast"):
        assert key in summary
    assert isinstance(body["pitch_track"], list) and len(body["pitch_track"]) > 0
    assert isinstance(body["syllable_onsets"], list)
    assert isinstance(body["syllable_p_centers"], list)
    assert isinstance(body["syllable_details"], list)

    ref_resp = client.post(
        "/api/prosody-lab/reference",
        json={"target_text": "We need clear rhythm today."},
    )
    assert ref_resp.status_code == 200
    ref_body = ref_resp.json()
    assert ref_body["audio_base64"]
    syllables = ref_body["phrase"]["syllables"]
    assert len(syllables) > 0
    for key in ("preDur", "pitchST", "isGhost", "isFinal"):
        assert key in syllables[0]
