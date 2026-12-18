import io
import json
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import state
from src.audio.reference_tts import OmniVoiceTTSProvider


def _wav(seconds: int) -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(bytes(seconds * 32000))
    return output.getvalue()


def test_full_take_persists_with_exact_model_and_cues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(state, "DATA_DIR", tmp_path)
    metadata = {
        "title": "Recovery",
        "source": "Teacher",
        "phrases": ["Same", "Same"],
        "cues": [{"start": 0, "end": 2}, {"start": 250, "end": 300}],
        "finish": "complete",
        "learner": "Student 1",
        "windows": {"1": {"start": 262, "end": 305}},
        "assisted": [{"start": 3, "end": 9}],
        "marks": [{"cue": 1, "time": 299, "kind": "Teacher"}],
    }
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/library",
            data={"metadata": json.dumps(metadata)},
            files={"model": ("model.wav", _wav(300)), "take": ("take.wav", _wav(305))},
        )
        assert response.status_code == 201, response.text
        item = response.json()
    with TestClient(app) as client:
        assert client.get("/api/speech-teacher/library").json() == [item]
        item_path = f"/api/speech-teacher/library/{item['id']}"
        assert client.get(f"{item_path}/take", headers={"Range": "bytes=0-11"}).status_code == 206
        assert client.get(f"{item_path}/model").content == _wav(300)
        assert client.delete(item_path).status_code == 204
        assert not client.get("/api/speech-teacher/library").json()
        assert client.get(f"{item_path}/take").status_code == 404


def test_bad_cues_do_not_publish_record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(state, "DATA_DIR", tmp_path)
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/library",
            data={
                "metadata": json.dumps(
                    {
                        "title": "Bad guide",
                        "source": "Teacher",
                        "phrases": ["One", "Two"],
                        "cues": [{"start": 0, "end": 2}, {"start": 1, "end": 3}],
                    }
                )
            },
            files={"model": ("model.wav", _wav(3))},
        )
        assert response.status_code == 422
        assert client.get("/api/speech-teacher/library").json() == []


def test_generation_keeps_voice_and_places_pause_on_exact_sample(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    calls: list[tuple[str, str | None]] = []

    def fake_chunk(
        provider: OmniVoiceTTSProvider,
        text: str,
        out_wav: str,
        *,
        ref_wav: str | None = None,
        **kwargs: object,
    ) -> None:
        calls.append((text, ref_wav))
        with wave.open(out_wav, "wb") as audio:
            audio.setnchannels(1)
            audio.setsampwidth(2)
            audio.setframerate(16000)
            audio.writeframes(b"\x00\x20" * 16000)

    monkeypatch.setattr(OmniVoiceTTSProvider, "_synthesize_chunk", fake_chunk)
    asset = tmp_path / "model"
    asset.touch()
    for key in ("OMNIVOICE_TTS_PATH", "OMNIVOICE_MODEL_PATH", "OMNIVOICE_CODEC_PATH"):
        monkeypatch.setenv(key, str(asset))
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/generate", json={"phrases": ["First", "Second"], "pauses": [2, 0]}
        )
    assert response.status_code == 200, response.text
    assert response.headers["x-speech-cues"] == "0:16000,48000:64000"
    assert [text for text, _ in calls] == ["First", "Second"]
    assert calls[0][1] is None and calls[1][1] is not None
    with wave.open(io.BytesIO(response.content)) as audio:
        assert audio.getnframes() == 64000


def test_measurement_retains_clip_lengths_when_alignment_is_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.services import model_cache

    def missing_aligner() -> None:
        raise FileNotFoundError("No staged alignment assets")

    monkeypatch.setattr(model_cache, "get_forced_aligner", missing_aligner)
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/measure",
            data={"phrase": "Please take a seat."},
            files={"model": ("model.wav", _wav(2)), "learner": ("take.wav", _wav(3))},
        )
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["learner_seconds"] == 3
    assert report["model_seconds"] == 2
    assert report["learner_pitch_change_st"] is None and not report["candidates"]
    assert "alignment unavailable" in report["alignment"]
