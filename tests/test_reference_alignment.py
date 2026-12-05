"""Reference waveform alignment is cached and remains independent of learner clocks."""

import base64
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app.api import comparison
from app.main import app
from src.models.alignment import SentenceAlignment, SyllableAlignment, WordAlignment
from src.models.diagnostic_passages import DIAGNOSTIC_PASSAGES


def test_prebaked_reference_alignment_uses_exact_audio_and_is_reused(
    dummy_wav_factory: Callable[..., Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    audio = dummy_wav_factory(duration=0.5).read_bytes()
    frame = {
        "lip_aperture": 0.2,
        "lip_protrusion": 0.5,
        "tongue_tip_constriction_location": 0.2,
        "tongue_tip_constriction_degree": 0.5,
        "tongue_body_constriction_location": 0.6,
        "tongue_body_constriction_degree": 0.5,
        "velic_aperture": 0.0,
        "glottal_aperture": 0.5,
        "lateral_tongue_drop": 0.0,
    }
    asset = {
        "audio_base64": base64.b64encode(audio).decode(),
        "audio_duration_seconds": 0.5,
        "audio_format": "wav",
        "audio_sample_rate": 16000,
        "frames": [frame],
        "frame_count": 1,
    }
    monkeypatch.setattr(comparison, "get_prebaked_reference", lambda _: asset)
    word = WordAlignment(
        "work", 0.1, 0.4, [], syllables=[SyllableAlignment(0, ["k"], ["k"], 0.1, 0.4, 0, "clear")]
    )
    align = Mock(return_value=SimpleNamespace(alignment=SentenceAlignment("work", [word], 0.5, 0)))
    monkeypatch.setattr(
        comparison, "get_forced_aligner", lambda: SimpleNamespace(align_with_posteriors=align)
    )
    comparison._align_reference.cache_clear()  # type: ignore[attr-defined]
    try:
        client = TestClient(app)
        plain = client.post("/api/reference-animation", json={"target_text": "work"})
        assert plain.status_code == 200
        assert plain.json()["alignment"] is None
        for _ in range(2):
            response = client.post(
                "/api/reference-animation", json={"target_text": "work", "include_alignment": True}
            )
            assert response.status_code == 200
            result = response.json()
            assert result["audio_base64"] == asset["audio_base64"]
            assert result["alignment"]["words"][0]["start_time"] == 0.1
            assert result["alignment"]["words"][0]["syllables"][0]["end_time"] == 0.4
        assert align.call_count == 1
        tensor, text, rate = align.call_args.args
        assert tensor.numel() == 8000
        assert text == "work" and rate == 16000
        assert align.call_args.kwargs["allow_partial"] is False
    finally:
        comparison._align_reference.cache_clear()  # type: ignore[attr-defined]


def test_reference_alignment_missing_models_preserves_reference_audio(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def missing(*args: object, **kwargs: object) -> dict[str, object]:
        raise FileNotFoundError("Alignment weights unavailable")

    monkeypatch.setattr(comparison, "_align_reference", missing)
    response = TestClient(app).post(
        "/api/reference-animation",
        json={"target_text": DIAGNOSTIC_PASSAGES[0].text, "include_alignment": True},
    )
    assert response.status_code == 200
    assert response.json()["audio_base64"]
    assert response.json()["alignment"] is None
    assert "timing is unavailable" in response.json()["alignment_warning"]
