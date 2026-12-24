"""Tests for R6 parity trace capture, audio quality telemetry, and R6 intake export."""

from __future__ import annotations

import json
import wave
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.parity_trace import (
    PARITY_SCHEMA,
    ParityCaptureRecord,
    ParityTraceStore,
    allocate_stream_id,
    build_packet_index,
    compute_audio_quality_telemetry,
    decoder_attachments,
    parity_trace_store,
    sha256_bytes,
    validate_display_trace_text,
)
from app.services.r6_intake import (
    ensure_intake_layout,
    validate_intake_directory,
    write_intake_capture,
)


def _make_pcm16_wav_bytes(samples: np.ndarray, sample_rate: int = 16000) -> bytes:
    pcm16 = np.clip(np.round(samples * 32767.0), -32768, 32767).astype("<i2")
    out = BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm16.tobytes())
    return out.getvalue()


def test_parity_trace_packet_clock_serialization_and_store() -> None:
    pcm = np.zeros(3200, dtype=np.float32)
    windows = np.zeros((2, 19200), dtype=np.float32)
    committed = np.zeros((2, 5, 11), dtype=np.float32)
    packets = build_packet_index(2, len(pcm))
    assert len(packets) == 2
    assert packets[0]["center_samples"] == [160, 480, 800, 1120, 1440]
    assert packets[1]["valid"] == [True, True, True, True, True]

    stream_id = allocate_stream_id("Analysis", "student")
    files = decoder_attachments(
        stream_id=stream_id,
        build={"view": "Analysis", "side": "student"},
        input_pcm=pcm,
        raw_windows=windows,
        committed_11ch=committed,
        packets=packets,
    )
    assert f"r6_parity/{stream_id}/build.json" in files
    assert f"r6_parity/{stream_id}/input_pcm.npy" in files
    assert f"r6_parity/{stream_id}/raw_windows.npy" in files
    assert f"r6_parity/{stream_id}/committed_11ch.npy" in files
    assert f"r6_parity/{stream_id}/packet_index.json" in files

    bad_packets = [dict(packets[0]), dict(packets[1])]
    bad_packets[1]["center_samples"] = [c + 1 for c in bad_packets[1]["center_samples"]]
    with pytest.raises(ValueError, match="ordered R6 centers"):
        decoder_attachments(
            stream_id=stream_id,
            build={},
            input_pcm=pcm,
            raw_windows=windows,
            committed_11ch=committed,
            packets=bad_packets,
        )

    store = ParityTraceStore(max_streams=2)
    rec1 = ParityCaptureRecord(
        stream_id="analysis-student-1",
        view="Analysis",
        side="student",
        build={},
        input_pcm=pcm,
        raw_windows=windows,
        committed_11ch=committed,
        packets=packets,
    )
    rec2 = ParityCaptureRecord(
        stream_id="analysis-student-2",
        view="Analysis",
        side="student",
        build={},
        input_pcm=pcm,
        raw_windows=windows,
        committed_11ch=committed,
        packets=packets,
    )
    store.put(rec1)
    store.put(rec2)
    assert store.get("analysis-student-1") is None
    assert store.latest("Analysis", "student") is rec2
    assert store.clear(view="Analysis", side="student") == 1
    assert store.latest("Analysis", "student") is None


def test_display_trace_validation_and_audio_quality_telemetry() -> None:
    good_trace = json.dumps(
        {
            "schema": PARITY_SCHEMA,
            "stream_id": "analysis-student-abc",
            "view": "Analysis",
            "side": "student",
            "dropped_frames": 0,
            "frames": [
                {
                    "audio_time_s": 0.01,
                    "playback_rate": 0.5,
                    "selection": {
                        "left_center_sample": 160,
                        "right_center_sample": 160,
                        "alpha": 0.0,
                    },
                    "svg_input_9ch": [0.5] * 9,
                }
            ],
        }
    )
    validated = validate_display_trace_text(good_trace, "analysis-student-abc")
    assert b"analysis-student-abc" in validated

    with pytest.raises(ValueError, match="match the decoder stream"):
        validate_display_trace_text(good_trace, "other-stream")

    # Audio with digital-zero NR-gated frames and one clipped spike
    samples = np.zeros(16000, dtype=np.float32)
    samples[3200:6400] = 0.1
    samples[6400:6405] = 1.0
    quality = compute_audio_quality_telemetry(samples, 16000)
    assert quality["num_samples"] == 16000
    assert quality["clipping_detected"] is True
    assert quality["clipped_samples"] == 5
    assert quality["near_zero_frame_fraction"] > 0.5


def test_r6_intake_writer_and_validator(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_R6_INTAKE_DIR", str(tmp_path))
    intake_root = ensure_intake_layout(tmp_path)
    wav_bytes = _make_pcm16_wav_bytes(np.linspace(-0.2, 0.2, 4800, dtype=np.float32), 16000)
    committed = np.zeros((3, 5, 11), dtype=np.float32)

    written = write_intake_capture(
        task_id="G2",
        speaker_id="spk_mandarin_01",
        l1_background="Mandarin",
        mic_profile="wireless_nr",
        prompt_id="g2_block_a_codas",
        prompt_text="I walk to work as it's only a short trip.",
        permission_review=True,
        permission_training=False,
        audio_bytes=wav_bytes,
        committed_11ch=committed,
        listener_judgment="worth_cueing",
        heard_realization="deleted",
        animation_flag="missed_closure",
        listener_note="Silent /k/ in walk",
        root=intake_root,
    )
    assert written["trace_relpath"] is not None
    assert written["labels_relpath"] is not None
    # Exact 16 kHz mono PCM16 WAV must preserve exact bytes & SHA-256
    saved_audio = intake_root / written["audio_relpath"]
    assert sha256_bytes(saved_audio.read_bytes()) == sha256_bytes(wav_bytes)

    valid, errors, count = validate_intake_directory(intake_root)
    assert valid, errors
    assert count == 1

    # Tamper WAV bytes -> validator must catch SHA-256 mismatch
    saved_audio.write_bytes(b"corrupted")
    valid_after, errors_after, _ = validate_intake_directory(intake_root)
    assert not valid_after
    assert any("sha256" in err.lower() for err in errors_after)


def test_diagnostic_passages_include_g2_classroom_drills_and_export_handles_missing_parity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path))
    parity_trace_store.clear_all()
    client = TestClient(app)

    passages_resp = client.get("/api/diagnostic-passages")
    assert passages_resp.status_code == 200
    body = passages_resp.json()
    assert len(body["passages"]) == 7
    assert len(body["classroom_drills"]) == 4
    assert body["classroom_drills"][0]["id"] == "g2_block_a_codas"

    wav_bytes = _make_pcm16_wav_bytes(np.zeros(1600, dtype=np.float32), 16000)
    resp = client.post(
        "/api/export-feedback",
        data={
            "tab": "analysis",
            "categories": json.dumps(["Bad animation"]),
            "note": "Marked at 0.50s",
            "target_text": "Think about this thing.",
            "payload_json": json.dumps(
                {
                    "contact_exaggeration": {"enabled": False, "showContactHighlight": False},
                    "playback_rate": 0.5,
                }
            ),
            "include_parity_trace": "true",
            "parity_streams_json": "[]",
        },
        files={"audio": ("analysis_recording.wav", wav_bytes, "audio/wav")},
    )
    assert resp.status_code == 200
    export_body = resp.json()
    assert export_body["parity_trace"]["requested"] is True
    assert export_body["parity_trace"]["missing_reasons"]
    packet_dir = Path(export_body["packet_dir"])
    assert (packet_dir / "audio.wav").read_bytes() == wav_bytes
    note_text = (packet_dir / "note.txt").read_text(encoding="utf-8")
    assert "Unavailable:" in note_text
    interaction = json.loads((packet_dir / "interaction.json").read_text(encoding="utf-8"))
    assert interaction["telemetry"]["contact_exaggeration"]["enabled"] is False
    assert interaction["telemetry"]["renderer_sha256"]


def test_large_parity_file_exports_without_multipart_text_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path))
    parity_trace_store.clear_all()
    stream_id = allocate_stream_id("Analysis", "student")
    parity_trace_store.put(
        ParityCaptureRecord(
            stream_id=stream_id,
            view="Analysis",
            side="student",
            build={},
            input_pcm=np.zeros(1600, dtype=np.float32),
            raw_windows=np.zeros((1, 19200), dtype=np.float32),
            committed_11ch=np.zeros((1, 5, 11), dtype=np.float32),
            packets=build_packet_index(1, 1600),
        )
    )
    frame = {
        "selection": {"left_center_sample": 160, "right_center_sample": 160, "alpha": 0},
        "svg_input_9ch": [0.5] * 9,
        "geometry": {"tongue_path": "M 12.345 67.890 " * 100},
    }
    display = {"schema": PARITY_SCHEMA, "stream_id": stream_id, "frames": [frame] * 1200}
    streams = json.dumps([{"stream_id": stream_id, "display_trace_json": json.dumps(display)}])
    assert len(streams.encode()) > 1024 * 1024
    client = TestClient(app)
    try:
        response = client.post(
            "/api/export-feedback",
            data={"include_parity_trace": "true"},
            files={"parity_streams_file": ("parity_streams.json", streams, "application/json")},
        )
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["parity_trace"]["missing_reasons"] == []
        packet = Path(result["packet_dir"])
        saved = json.loads((packet / "r6_parity" / stream_id / "display_frames.json").read_text())
        assert saved == display
        assert (packet / "r6_parity" / stream_id / "committed_11ch.npy").is_file()
    finally:
        parity_trace_store.clear_all()


@pytest.mark.parametrize("content", [b"not json", b"\xff"])
def test_parity_file_rejects_invalid_json(
    content: bytes, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path))
    response = TestClient(app).post(
        "/api/export-feedback",
        files={"parity_streams_file": ("parity_streams.json", content, "application/json")},
    )
    assert response.status_code == 400
    assert not list(tmp_path.iterdir())


def test_parity_file_rejects_oversize_upload(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path))
    monkeypatch.setattr("app.api.feedback_export.MAX_PARITY_UPLOAD_BYTES", 16)
    response = TestClient(app).post(
        "/api/export-feedback",
        files={"parity_streams_file": ("parity_streams.json", b" " * 17, "application/json")},
    )
    assert response.status_code == 413
    assert not list(tmp_path.iterdir())


def test_r6_intake_rejects_corrupt_audio_with_400_and_oversize_with_413(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_R6_INTAKE_DIR", str(tmp_path / "r6"))
    client = TestClient(app)

    corrupt = client.post(
        "/api/r6-intake",
        data={"speaker_id": "spk_001"},
        files={"audio": ("bad.webm", b"not-valid-audio-data", "audio/webm")},
    )
    assert corrupt.status_code == 400
    assert "Could not decode uploaded audio" in corrupt.json()["detail"]

    monkeypatch.setattr("app.api.feedback_export.MAX_AUDIO_UPLOAD_BYTES", 16)
    oversize = client.post(
        "/api/r6-intake",
        data={"speaker_id": "spk_001"},
        files={"audio": ("big.wav", b"x" * 17, "audio/wav")},
    )
    assert oversize.status_code == 413


def test_export_feedback_cleans_up_packet_and_skips_intake_manifest_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    feedback_dir = tmp_path / "feedback"
    intake_dir = tmp_path / "r6"
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(feedback_dir))
    monkeypatch.setenv("SPEECH_GUIDER_R6_INTAKE_DIR", str(intake_dir))

    wav_bytes = _make_pcm16_wav_bytes(np.zeros(1600, dtype=np.float32))
    stream_id = allocate_stream_id("Analysis", "student")
    # Invalid raw_windows shape inside ParityCaptureRecord causes _attach_parity_streams to fail
    parity_trace_store.put(
        ParityCaptureRecord(
            stream_id=stream_id,
            view="Analysis",
            side="student",
            build={"view": "Analysis", "side": "student"},
            input_pcm=np.zeros(1600, dtype=np.float32),
            raw_windows=np.zeros((1, 10), dtype=np.float32),
            committed_11ch=np.zeros((1, 5, 11), dtype=np.float32),
            packets=build_packet_index(1, 1600),
        )
    )
    try:
        resp = TestClient(app).post(
            "/api/export-feedback",
            data={
                "tab": "analysis",
                "include_parity_trace": "true",
                "parity_streams_json": json.dumps([{"stream_id": stream_id}]),
                "intake_json": json.dumps({"enabled": True, "speaker_id": "spk_999"}),
            },
            files={"audio": ("take.wav", wav_bytes, "audio/wav")},
        )
    finally:
        parity_trace_store.clear_all()

    assert resp.status_code == 400
    assert not feedback_dir.exists() or not list(feedback_dir.iterdir())
    manifest = intake_dir / "manifest.jsonl"
    assert not manifest.exists() or manifest.read_text(encoding="utf-8").strip() == ""


def test_write_decoder_attachments_matches_in_memory_serialization(tmp_path: Path) -> None:
    from app.services.parity_trace import write_decoder_attachments

    pcm = np.linspace(-0.2, 0.2, 1600, dtype=np.float32)
    windows = np.zeros((1, 19200), dtype=np.float32)
    committed = np.ones((1, 5, 11), dtype=np.float32)
    packets = build_packet_index(1, 1600)
    build = {"view": "Analysis", "side": "student"}

    mem_files = decoder_attachments(
        stream_id="analysis-student-eq",
        build=build,
        input_pcm=pcm,
        raw_windows=windows,
        committed_11ch=committed,
        packets=packets,
    )
    written_rel = write_decoder_attachments(
        tmp_path,
        stream_id="analysis-student-eq",
        build=build,
        input_pcm=pcm,
        raw_windows=windows,
        committed_11ch=committed,
        packets=packets,
    )
    assert set(written_rel) == set(mem_files.keys())
    for rel, expected_bytes in mem_files.items():
        assert (tmp_path / rel).read_bytes() == expected_bytes
