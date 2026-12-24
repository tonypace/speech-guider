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


def test_generation_appends_trailing_pause_without_moving_last_cue_end(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def fake_chunk(
        provider: OmniVoiceTTSProvider,
        text: str,
        out_wav: str,
        *,
        ref_wav: str | None = None,
        **kwargs: object,
    ) -> None:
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
            "/api/speech-teacher/generate",
            json={"phrases": ["First", "Last"], "pauses": [1.0, 2.5]},
        )
    assert response.status_code == 200, response.text
    assert response.headers["x-speech-cues"] == "0:16000,32000:48000"
    with wave.open(io.BytesIO(response.content)) as audio:
        assert audio.getnframes() == 88000


def test_generation_rejects_empty_chunk_immediately(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    calls: list[str] = []

    def empty_chunk(
        provider: OmniVoiceTTSProvider,
        text: str,
        out_wav: str,
        *,
        ref_wav: str | None = None,
        **kwargs: object,
    ) -> None:
        calls.append(text)
        with wave.open(out_wav, "wb") as audio:
            audio.setnchannels(1)
            audio.setsampwidth(2)
            audio.setframerate(16000)
            audio.writeframes(b"")

    monkeypatch.setattr(OmniVoiceTTSProvider, "_synthesize_chunk", empty_chunk)
    asset = tmp_path / "model"
    asset.touch()
    for key in ("OMNIVOICE_TTS_PATH", "OMNIVOICE_MODEL_PATH", "OMNIVOICE_CODEC_PATH"):
        monkeypatch.setenv(key, str(asset))
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/generate",
            json={"phrases": ["Empty", "Never reached"], "pauses": [0.5, 0.0]},
        )
    assert response.status_code == 422
    assert calls == ["Empty"]


def test_library_put_updates_in_place_and_returns_404_when_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(state, "DATA_DIR", tmp_path)
    base_meta = {
        "title": "Draft take",
        "source": "Teacher",
        "phrases": ["Hello world"],
        "cues": [{"start": 0, "end": 2}],
        "finish": "complete",
        "learner": "A",
        "windows": {"0": {"start": 0, "end": 2}},
        "marks": [],
    }
    with TestClient(app) as client:
        created = client.post(
            "/api/speech-teacher/library",
            data={"metadata": json.dumps(base_meta)},
            files={"model": ("model.wav", _wav(2)), "take": ("take.wav", _wav(3))},
        )
        assert created.status_code == 201, created.text
        item = created.json()

        updated_meta = {
            **base_meta,
            "title": "Updated take",
            "learner": "B",
            "marks": [{"cue": 0, "time": 1.2, "kind": "Teacher", "note": "Good pacing"}],
            "measurements": {
                "0": {
                    "clip": {"start": 0.1, "end": 1.9},
                    "evidence": {
                        "model_seconds": 2.0,
                        "learner_seconds": 1.8,
                        "learner_pitch_change_st": -1.2,
                        "model_pitch_change_st": -1.0,
                        "alignment": "ok",
                        "candidates": [],
                    },
                }
            },
        }
        updated = client.put(
            f"/api/speech-teacher/library/{item['id']}",
            data={"metadata": json.dumps(updated_meta)},
        )
        assert updated.status_code == 200, updated.text
        updated_item = updated.json()
        assert updated_item["id"] == item["id"]
        assert updated_item["title"] == "Updated take"
        assert updated_item["learner"] == "B"
        assert len(updated_item["marks"]) == 1
        assert "0" in updated_item["measurements"]
        # Only one record exists on disk and audio bytes are intact.
        assert client.get("/api/speech-teacher/library").json() == [updated_item]
        assert client.get(f"/api/speech-teacher/library/{item['id']}/take").content == _wav(3)
        missing = client.put(
            "/api/speech-teacher/library/00000000-0000-0000-0000-000000000000",
            data={"metadata": json.dumps(updated_meta)},
        )
        assert missing.status_code == 404


def test_measurement_degrades_gracefully_when_aligner_g2p_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    from src.services import model_cache

    monkeypatch.setattr(model_cache, "get_forced_aligner", lambda: SimpleNamespace(g2p=None))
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
    assert "alignment unavailable" in report["alignment"]


def test_measurement_ignores_degenerate_zero_length_learner_speech(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    import numpy as np

    from src.services import model_cache

    phone = SimpleNamespace(phoneme="a", start_time=0.5, end_time=0.5)
    word = SimpleNamespace(word="a", phonemes=[phone], not_reached=False)
    alignment = SimpleNamespace(
        alignment=SimpleNamespace(words=[word]),
        ipa_to_id={"a": 0},
        frame_step_s=0.02,
    )

    class FakeAligner:
        g2p = SimpleNamespace(text_to_words=lambda _text: [SimpleNamespace(phonemes=["a"])])

        def extract_log_probs(self, _audio: object, _rate: int) -> np.ndarray:
            return np.zeros((100, 2), dtype=np.float32)

        def align_from_log_probs(
            self, _log_probs: np.ndarray, _text: str, _dur: float
        ) -> SimpleNamespace:
            return alignment

    monkeypatch.setattr(model_cache, "get_forced_aligner", lambda: FakeAligner())
    monkeypatch.setattr(
        "src.models.pronunciation_diagnostics.evaluate_pronunciation_diagnostics",
        lambda _result: ({}, []),
    )
    with TestClient(app) as client:
        response = client.post(
            "/api/speech-teacher/measure",
            data={"phrase": "a"},
            files={"model": ("model.wav", _wav(2)), "learner": ("take.wav", _wav(2))},
        )
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["learner_speech"] is None


def test_library_put_guide_removes_stale_take_wav(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(state, "DATA_DIR", tmp_path)
    base_meta = {
        "title": "Take to guide",
        "source": "Teacher",
        "phrases": ["Hello world"],
        "cues": [{"start": 0, "end": 2}],
        "finish": "complete",
        "learner": "A",
        "windows": {"0": {"start": 0, "end": 2}},
        "marks": [],
    }
    with TestClient(app) as client:
        created = client.post(
            "/api/speech-teacher/library",
            data={"metadata": json.dumps(base_meta)},
            files={"model": ("model.wav", _wav(2)), "take": ("take.wav", _wav(3))},
        )
        assert created.status_code == 201, created.text
        item = created.json()
        take_file = tmp_path / "speech-teacher" / item["id"] / "take.wav"
        assert take_file.is_file()

        guide_meta = {
            "title": "Converted guide",
            "source": "Teacher",
            "phrases": ["Hello world"],
            "cues": [{"start": 0, "end": 2}],
            "finish": "guide",
        }
        updated = client.put(
            f"/api/speech-teacher/library/{item['id']}",
            data={"metadata": json.dumps(guide_meta)},
        )
        assert updated.status_code == 200, updated.text
        assert not take_file.exists()
