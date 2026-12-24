"""Regression tests for analysis endpoint failure modes and exception handling."""

from collections.abc import Callable
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
import torch
from fastapi.testclient import TestClient

from app.main import app
from src.audio.processor import AudioContext

client = TestClient(app)


class TestAnalyzeEndpointFailureModes:
    """Tests for analyze_audio endpoint failure handling."""

    def test_missing_target_text_raises_400(self) -> None:
        """Missing target text should return 400 Bad Request."""
        response = client.post(
            "/api/analyze",
            files={"audio": ("test.wav", b"fake_audio_data", "audio/wav")},
            data={"target_text": "   "},
        )
        assert response.status_code == 400
        assert "target sentence" in response.json()["detail"].lower()

    def test_missing_audio_file_raises_422(self) -> None:
        """Missing audio file should return 422 Unprocessable Entity."""
        response = client.post(
            "/api/analyze",
            files={"audio": ("", b"", "application/octet-stream")},
            data={"target_text": "hello world"},
        )
        # FastAPI 0.100+ returns 422 for empty uploads instead of 400
        assert response.status_code == 422

    @patch("app.api.analyze._load_and_preprocess_audio")
    def test_audio_load_value_error_returns_400(
        self, mock_load: MagicMock, dummy_wav_factory: Callable[..., Path]
    ) -> None:
        """Invalid audio ValueError should return 400 Bad Request."""
        mock_load.side_effect = ValueError("Invalid audio format")

        wav_path = dummy_wav_factory(duration=0.5, frequency=440.0)

        with open(wav_path, "rb") as f:
            response = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "hello world"},
            )

        assert response.status_code == 400
        assert "Invalid audio format" in response.json()["detail"]

    @patch("app.api.analyze._load_and_preprocess_audio")
    def test_unexpected_runtime_failure_returns_500(
        self, mock_load: MagicMock, dummy_wav_factory: Callable[..., Path]
    ) -> None:
        """Unexpected runtime failure should return 500 with sanitized error details."""
        mock_load.side_effect = RuntimeError("Internal decoder crash")

        wav_path = dummy_wav_factory(duration=0.5, frequency=440.0)

        with open(wav_path, "rb") as f:
            response = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "hello world"},
            )

        assert response.status_code == 500
        data = response.json()
        assert data["success"] is False
        assert "error" in data
        assert "traceback" not in data
        assert "Internal decoder crash" not in data["error"]

    def test_load_and_preprocess_audio_reuses_audio_context(
        self, dummy_wav_factory: Callable[..., Path]
    ) -> None:
        """Passing an AudioContext must not reopen the audio file on disk."""
        from app.api.analyze import _load_and_preprocess_audio

        wav_path = dummy_wav_factory(duration=0.5, sample_rate=24000, frequency=440.0)
        context = AudioContext(str(wav_path))

        with patch("app.api.analyze.load_audio_tensor") as mock_disk_load:
            tensor, sample_rate = _load_and_preprocess_audio(context)

        mock_disk_load.assert_not_called()
        assert sample_rate == 16000
        assert tensor.dtype == torch.float32
        assert tensor.shape == (8000,)

    @patch("app.api.analyze.get_ssl_predictor")
    def test_ssl_predictor_unavailable_returns_error(self, mock_get_predictor):
        """SSL predictor unavailable should return error (no fallback)."""
        mock_get_predictor.side_effect = FileNotFoundError("SSL checkpoint not found")

        # Verify the SSL path returns None when predictor unavailable
        from app.api.analyze import try_primary_ssl_analysis

        audio_tensor = torch.zeros(16000)  # 1 second of silence
        from app.api.analyze import SSLAnalysisError

        with pytest.raises(SSLAnalysisError, match="SSL checkpoint not found"):
            try_primary_ssl_analysis(audio_tensor, 16000, return_trajectory=True)


class TestSSLAAIToAnimationState:
    """Tests for _ssl_aai_to_animation_state error handling."""

    @patch("app.api.analyze.get_ssl_predictor")
    def test_predictor_not_found_returns_none(self, mock_get_predictor):
        """FileNotFoundError should return None (predictor unavailable)."""
        from app.api.analyze import _ssl_aai_to_animation_state

        mock_get_predictor.side_effect = FileNotFoundError("Checkpoint not found")

        audio_tensor = torch.zeros(16000)
        from app.api.analyze import SSLAnalysisError

        with pytest.raises(SSLAnalysisError):
            _ssl_aai_to_animation_state(audio_tensor, 16000)

    @patch("app.api.analyze.get_ssl_predictor")
    def test_predictor_runtime_error_returns_none(self, mock_get_predictor):
        """RuntimeError should return None (predictor load failure)."""
        from app.api.analyze import _ssl_aai_to_animation_state

        mock_get_predictor.side_effect = RuntimeError("Failed to load model")

        audio_tensor = torch.zeros(16000)
        from app.api.analyze import SSLAnalysisError

        with pytest.raises(SSLAnalysisError):
            _ssl_aai_to_animation_state(audio_tensor, 16000)


class TestAnalysisPipelineExceptions:
    """Tests for _run_analysis_pipeline exception handling."""

    @patch("app.api.analyze._load_and_preprocess_audio")
    @patch("app.api.analyze.get_ssl_predictor")
    def test_unexpected_error_propagates_with_cause(
        self,
        mock_get_predictor: MagicMock,
        mock_load_audio: MagicMock,
        dummy_wav_factory: Callable[..., Path],
    ) -> None:
        """Unexpected errors from _load_and_preprocess_audio should propagate."""
        import asyncio

        from app.api.analyze import _run_analysis_pipeline

        mock_load_audio.side_effect = ValueError("Unexpected audio error")
        wav_path = dummy_wav_factory(duration=0.5, frequency=440.0)

        with pytest.raises(ValueError, match="Unexpected audio error"):
            asyncio.run(_run_analysis_pipeline(str(wav_path), "hello", "job-123"))

        mock_load_audio.assert_called_once()


@pytest.mark.asyncio
async def test_partial_result_retains_diagnostic() -> None:
    from app.api.analyze import SSLAnalysisError, _run_analysis_pipeline

    with (
        patch("src.audio.processor.AudioContext"),
        patch("src.audio.processor.ProsodyAnalyzer") as analyzer,
        patch(
            "app.api.analyze._load_and_preprocess_audio", return_value=(torch.zeros(16000), 16000)
        ),
        patch(
            "app.api.analyze.try_primary_ssl_analysis",
            side_effect=SSLAnalysisError("missing R6 weights"),
        ),
    ):
        analyzer.return_value.analyze_complete.return_value = None
        result = await _run_analysis_pipeline("unused.wav", "hello", "diagnostic-123")
    assert result["success"] is False
    assert result["status"] == "partial"
    assert "missing R6 weights" in result["ssl_warning"]
    assert "diagnostic-123" in result["ssl_warning"]
