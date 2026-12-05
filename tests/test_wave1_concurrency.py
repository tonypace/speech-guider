"""Regression tests for Wave 1 backend concurrency, cancellation, and SSE expiry."""

from __future__ import annotations

import asyncio
import io
import json
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException, UploadFile

from app.api.analyze import analyze_audio
from app.api.sse import progress_generator
from app.services import concurrency, jobs
from src.services.commands import run_command
from src.services.model_cache import get_ssl_cache_identity


@pytest.mark.asyncio
async def test_run_with_semaphore_cancels_remaining_stages_while_draining_active_worker() -> None:
    started = threading.Event()
    release = threading.Event()
    second_stage_ran = False

    def stage1() -> None:
        started.set()
        assert release.wait(timeout=5)

    async def workflow() -> None:
        nonlocal second_stage_ran
        await concurrency.run_blocking(stage1)
        second_stage_ran = True

    task = asyncio.create_task(concurrency.run_with_semaphore(workflow()))
    while not started.is_set():
        await asyncio.sleep(0.001)

    task.cancel()
    await asyncio.sleep(0.01)
    assert concurrency.is_server_busy()
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert not second_stage_ran
    assert not concurrency.is_server_busy()


def test_run_command_honors_cancel_event() -> None:
    cancel = threading.Event()

    def trigger_cancel() -> None:
        time.sleep(0.1)
        cancel.set()

    t = threading.Thread(target=trigger_cancel, daemon=True)
    t.start()
    with pytest.raises(InterruptedError):
        run_command(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            timeout=10,
            cancel_event=cancel,
        )
    t.join(timeout=2)


@pytest.mark.asyncio
async def test_analyze_rejects_503_before_saving_upload_and_fails_pending_job() -> None:
    jobs._jobs.clear()
    try:
        job = jobs.create_job()
        upload_mock = AsyncMock(side_effect=AssertionError("save_upload_to_temp must not run"))
        acquired = concurrency._inference_lock.acquire(blocking=False)
        assert acquired
        try:
            with patch("app.api.analyze.save_upload_to_temp", upload_mock):
                with pytest.raises(HTTPException) as exc:
                    await analyze_audio(
                        UploadFile(file=io.BytesIO(b"x"), filename="test.wav"),
                        target_text="hello",
                        job_id=job.job_id,
                    )
            assert exc.value.status_code == 503
            assert jobs.get_job(job.job_id).status == "failed"
            assert not upload_mock.called
        finally:
            concurrency._inference_lock.release()
    finally:
        jobs._jobs.clear()


@pytest.mark.asyncio
async def test_analyze_rejects_over_duration_audio(
    dummy_wav_factory: Callable[..., Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    wav_path: Path = dummy_wav_factory("long.wav", duration=1.0, sample_rate=16000)
    monkeypatch.setenv("SPEECH_GUIDER_MAX_AUDIO_SECONDS", "0.2")
    with (
        patch("app.api.analyze.save_upload_to_temp", AsyncMock(return_value=str(wav_path))),
        patch("app.api.analyze.cleanup_temp_file"),
    ):
        with pytest.raises(HTTPException) as exc:
            await analyze_audio(
                UploadFile(file=io.BytesIO(b"wav"), filename="long.wav"),
                target_text="hello",
                job_id=None,
            )
    assert exc.value.status_code == 400
    assert "maximum allowed duration" in str(exc.value.detail).lower()


@pytest.mark.asyncio
async def test_progress_generator_expires_abandoned_running_job(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs._jobs.clear()
    try:
        monkeypatch.setattr(jobs, "MAX_RUNNING_JOB_TTL_SECONDS", 0.05)
        job = jobs.create_job()
        jobs.claim_job(job.job_id)
        stream = progress_generator(job.job_id, after=1)
        first = await anext(stream)
        assert first["event"] == "progress"
        await asyncio.sleep(0.08)

        async def _timeout(coro: object, timeout: float | None = None) -> object:
            close = getattr(coro, "close", None)
            if callable(close):
                close()
            raise TimeoutError

        with patch("app.api.sse.asyncio.wait_for", side_effect=_timeout):
            event = await anext(stream)
        assert event["event"] == "expired"
        assert json.loads(event["data"])["job_id"] == job.job_id
        await stream.aclose()
    finally:
        jobs._jobs.clear()


def test_ssl_cache_identity_does_not_hold_model_lock_during_stat(tmp_path: Path) -> None:
    from src.services import model_cache

    locked_during_stat = False

    def inspect_lock(path: Path) -> dict[str, object]:
        nonlocal locked_during_stat
        locked_during_stat = model_cache._model_lock.locked()
        return {"path": str(path)}

    with (
        patch("src.services.model_cache.resolve_ssl_model_version", return_value="r5"),
        patch("src.audio.reference_tts.file_identity", side_effect=inspect_lock),
    ):
        get_ssl_cache_identity()
    assert not locked_during_stat
