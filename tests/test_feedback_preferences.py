"""Classroom labels, permission defaults, and speaker numbering survive exports."""

import json
from pathlib import Path

import numpy as np
import pytest
from conftest import DummyWavFactory
from fastapi.testclient import TestClient

from app.api import feedback_export
from app.main import app
from app.services import state
from app.services.feedback_preferences import ReportSelections
from app.services.parity_trace import (
    ParityCaptureRecord,
    build_packet_index,
    parity_trace_store,
    sha256_bytes,
)
from app.services.r6_intake import validate_intake_directory


@pytest.fixture(autouse=True)
def isolate_reports(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    parity_trace_store.clear_all()
    monkeypatch.setattr(state, "DATA_DIR", tmp_path)
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path / "reports"))
    monkeypatch.setenv("SPEECH_GUIDER_R6_INTAKE_DIR", str(tmp_path / "intake"))


def test_preferences_persist_choices_and_exclusive_groups(tmp_path: Path) -> None:
    client = TestClient(app)
    initial = client.get("/api/feedback-preferences").json()
    labels = initial["selections"]
    assert labels["speaker_id"] == "spk_001"
    assert labels["not_for_training"] is True
    labels.update(grade="G7", level="B", chatty=True, fluency=["hesitation", "repeat"])
    labels["speaker"].update(gender="female", l1="other", mask=True)
    assert client.put("/api/feedback-preferences", json=labels).status_code == 200
    reloaded = TestClient(app).get("/api/feedback-preferences").json()
    assert reloaded["selections"] == labels
    assert reloaded["next_speaker_number"] == 1
    assert json.loads((tmp_path / "feedback_preferences.json").read_text())["selections"] == labels
    labels["speaker"]["l1"] = ["mandarin", "english"]
    assert client.put("/api/feedback-preferences", json=labels).status_code == 422


@pytest.mark.parametrize("not_for_training", [True, False])
def test_report_collects_full_data_and_applies_training_rule(
    tmp_path: Path, dummy_wav_factory: DummyWavFactory, not_for_training: bool
) -> None:
    wav = dummy_wav_factory(duration=0.1).read_bytes()
    client = TestClient(app)
    stream_id = "analysis-student-form"
    parity_trace_store.put(
        ParityCaptureRecord(
            stream_id=stream_id,
            view="Analysis",
            side="student",
            build={"audio_sha256": sha256_bytes(wav)},
            input_pcm=np.zeros(1600, dtype=np.float32),
            raw_windows=np.zeros((1, 19200), dtype=np.float32),
            committed_11ch=np.zeros((1, 5, 11), dtype=np.float32),
            packets=build_packet_index(1, 1600),
        )
    )
    labels = ReportSelections(
        grade="G8",
        level="B",
        mic="wireless_raw",
        not_for_training=not_for_training,
        finals=["k", "td"],
        missed_contacts=["b"],
        fluency=["pause"],
    ).model_dump()
    labels["speaker"].update(l1="english", gender="male", shy=True)
    payload = {"prompt_id": "custom", "analysis": {"large": "x" * (1024 * 1024 + 1)}}
    response = client.post(
        "/api/export-feedback",
        data={
            "report_json": json.dumps(labels),
            "target_text": "A test.",
            "include_parity_trace": "false",
            "parity_streams_json": json.dumps([{"stream_id": stream_id}]),
            "intake_json": json.dumps({"enabled": True, "permission_training": not_for_training}),
        },
        files={
            "audio": ("take.wav", wav, "audio/wav"),
            "payload_file": ("report.json", json.dumps(payload).encode(), "application/json"),
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    packet = json.loads((Path(result["packet_dir"]) / "interaction.json").read_text())
    assert packet["report_labels"] == labels
    assert packet["payload"] == payload
    assert packet["permission_training"] is not not_for_training
    assert packet["permission_review"] is True
    assert packet["telemetry"]["parity_trace"]["requested"] is True
    assert packet["telemetry"]["parity_trace"]["attached_streams"] == [stream_id]
    assert (Path(result["packet_dir"]) / "r5_parity" / stream_id / "raw_windows.npy").is_file()
    row = json.loads((tmp_path / "intake" / "manifest.jsonl").read_text())
    assert row["report_labels"] == labels
    assert row["permission_training"] is not not_for_training
    assert row["mic_profile"] == "wireless_raw"
    valid, errors, count = validate_intake_directory(tmp_path / "intake")
    assert valid, errors
    assert count == 1
    assert result["preferences"]["selections"]["speaker_id"] == "spk_002"
    assert result["preferences"]["speakers"]["spk_001"] == labels["speaker"]
    assert result["preferences"]["selections"]["finals"] == ["k", "td"]


def test_failed_export_keeps_number_and_reused_speaker_still_advances(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = TestClient(app)
    labels = ReportSelections().model_dump()
    first = client.post("/api/export-feedback", data={"report_json": json.dumps(labels)})
    assert first.status_code == 200
    assert first.json()["r6_intake"] is None
    assert first.json()["preferences"]["selections"]["speaker_id"] == "spk_002"
    second = client.post("/api/export-feedback", data={"report_json": json.dumps(labels)})
    assert second.json()["preferences"]["selections"]["speaker_id"] == "spk_003"

    def fail_packet(**kwargs: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(feedback_export, "_write_feedback_packet", fail_packet)
    failed = client.post("/api/export-feedback", data={"report_json": json.dumps(labels)})
    assert failed.status_code == 500
    assert client.get("/api/feedback-preferences").json()["next_speaker_number"] == 3
    labels["mic"] = "wrong"
    assert (
        client.post("/api/export-feedback", data={"report_json": json.dumps(labels)}).status_code
        == 400
    )


def test_report_dedupes_lists_writes_structured_note_and_rejects_oversize_note() -> None:
    client = TestClient(app)
    labels = ReportSelections(
        grade="G10",
        level="A",
        judgment="weak",
        finals=["k", "k", "td"],
        sounds=["th", "th"],
        fluency=["pause", "pause"],
        missed_contacts=["t", "t"],
        spurious_contacts=["s", "s"],
    ).model_dump()
    assert labels["finals"] == ["k", "td"]
    assert labels["sounds"] == ["th"]
    assert labels["fluency"] == ["pause"]
    assert labels["missed_contacts"] == ["t"]
    assert labels["spurious_contacts"] == ["s"]

    res = client.post(
        "/api/export-feedback",
        data={"report_json": json.dumps(labels), "note": "Check note.txt labels"},
    )
    assert res.status_code == 200
    note_text = (Path(res.json()["packet_dir"]) / "note.txt").read_text(encoding="utf-8")
    assert "Classroom Report:" in note_text
    assert "grade=G10 level=A" in note_text
    assert "judgment=weak" in note_text
    assert "Training: excluded" in note_text

    too_long = client.post(
        "/api/export-feedback",
        data={"note": "x" * 12001},
    )
    assert too_long.status_code == 400
