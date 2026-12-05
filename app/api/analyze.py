"""Main analysis endpoints and compatibility facade for pronunciation evaluation."""

from __future__ import annotations

import asyncio
import logging
import os
from typing import TYPE_CHECKING, Any, cast

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.api.settings import load_settings
from app.api.sse import create_job_id
from app.services.analysis_pipeline import (
    MAX_AUDIO_DURATION_SECONDS as MAX_AUDIO_DURATION_SECONDS,
)
from app.services.analysis_pipeline import (
    load_and_preprocess_audio as _service_load_and_preprocess_audio,
)
from app.services.analysis_pipeline import (
    run_analysis_pipeline as _service_run_analysis_pipeline,
)
from app.services.analysis_serialization import (
    extract_aligned_intervals as _extract_aligned_intervals,
)
from app.services.analysis_serialization import (
    generate_comprehensive_feedback as _service_generate_comprehensive_feedback,
)
from app.services.analysis_serialization import (
    serialize_alignment as _serialize_alignment,
)
from app.services.analysis_serialization import (
    serialize_prosody as serialize_prosody,
)
from app.services.concurrency import (
    BUSY_MESSAGE,
    await_owned,
    is_server_busy,
    run_blocking,
    run_with_semaphore,
)
from app.services.jobs import claim_job, fail_pending_job, finish_job
from app.services.parity_trace import parity_trace_store
from app.services.ssl_inference import (
    SSLAnalysisError as SSLAnalysisError,
)
from app.services.ssl_inference import (
    run_ssl_prediction,
)
from app.services.ssl_inference import (
    try_primary_ssl_analysis as _service_try_primary_ssl_analysis,
)
from app.utils.audio import (
    AudioConversionError,
    cleanup_temp_file,
    load_audio_tensor,
    save_upload_to_temp,
)
from src.models.diagnostic_passages import list_classroom_drills, list_diagnostic_passages
from src.services.model_cache import get_forced_aligner, get_ssl_predictor

if TYPE_CHECKING:
    import torch

    from src.audio import processor

router = APIRouter()
logger = logging.getLogger(__name__)


def _ssl_aai_to_animation_state(
    audio_tensor: torch.Tensor,
    sample_rate: int,
    return_trajectory: bool = False,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    extras_out: dict[str, Any] | None = None,
    capture_parity: bool = False,
) -> dict[str, float] | tuple[dict[str, float], list[dict[str, float]], dict[str, Any]]:
    """Convert audio to animation state via the active SSL AAI predictor."""
    result = run_ssl_prediction(
        audio_tensor,
        sample_rate,
        return_trajectory=return_trajectory,
        contact_enabled=contact_enabled,
        hinter_options=hinter_options,
        extras_out=extras_out,
        capture_parity=capture_parity,
        predictor_loader=get_ssl_predictor,
    )
    animation_state = cast("dict[str, float]", result["animation_state"])
    if return_trajectory:
        frames = cast("list[dict[str, float]]", result["frames"] or [])
        metadata = cast("dict[str, Any]", result["metadata"])
        return animation_state, frames, metadata
    return animation_state


def try_primary_ssl_analysis(
    audio_tensor: torch.Tensor,
    sample_rate: int,
    return_trajectory: bool = False,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    extras_out: dict[str, Any] | None = None,
    capture_parity: bool = False,
) -> tuple[dict[str, float], list[dict[str, float]] | None, dict[str, Any]]:
    """Run the primary SSL AAI analysis path using the module's predictor loader."""
    return _service_try_primary_ssl_analysis(
        audio_tensor,
        sample_rate,
        return_trajectory=return_trajectory,
        contact_enabled=contact_enabled,
        hinter_options=hinter_options,
        extras_out=extras_out,
        capture_parity=capture_parity,
        predictor_loader=get_ssl_predictor,
    )


def _load_and_preprocess_audio(
    audio_source: str | processor.AudioContext,
) -> tuple[torch.Tensor, int]:
    """Load and preprocess audio for SSL analysis, reusing an existing AudioContext."""
    return _service_load_and_preprocess_audio(
        audio_source,
        load_tensor_fn=load_audio_tensor,
    )


def _generate_comprehensive_feedback(
    prosody_metrics: processor.ProsodyMetrics | None,
    diagnostics_payload: dict[str, Any] | None = None,
    *,
    ssl_available: bool = True,
    contact_augmentation: str | None = None,
) -> str:
    """Delegate student-facing feedback generation to analysis_serialization."""
    return _service_generate_comprehensive_feedback(
        prosody_metrics,
        diagnostics_payload=diagnostics_payload,
        ssl_available=ssl_available,
        contact_augmentation=contact_augmentation,
    )


async def _run_analysis_pipeline(
    audio_path: str,
    target_text: str,
    job_id: str,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    capture_parity: bool = False,
    view: str = "Analysis",
    side: str = "student",
    auto_detect: bool = False,
) -> dict[str, Any]:
    """Run the 4-step pipeline while preserving patchable hooks on `app.api.analyze`."""
    max_duration = float(
        os.getenv("SPEECH_GUIDER_MAX_AUDIO_SECONDS", str(MAX_AUDIO_DURATION_SECONDS))
    )
    return await _service_run_analysis_pipeline(
        audio_path,
        target_text,
        job_id,
        contact_enabled=contact_enabled,
        hinter_options=hinter_options,
        capture_parity=capture_parity,
        view=view,
        side=side,
        auto_detect=auto_detect,
        load_audio_fn=_load_and_preprocess_audio,
        ssl_analysis_fn=try_primary_ssl_analysis,
        get_forced_aligner_fn=get_forced_aligner,
        max_audio_duration_seconds=max_duration,
    )


class ParityClearRequest(BaseModel):
    """Optional view/side filter when clearing active parity captures."""

    view: str | None = None
    side: str | None = None


@router.get("/api/diagnostic-passages")
async def get_diagnostic_passages() -> JSONResponse:
    """Return curated diagnostic reading passages and G2 classroom drills."""
    return JSONResponse(
        content={
            "passages": list_diagnostic_passages(),
            "classroom_drills": list_classroom_drills(),
        }
    )


@router.post("/api/parity-trace/clear")
async def clear_parity_trace(request: ParityClearRequest | None = None) -> JSONResponse:
    """Clear ephemeral server-side R5 parity captures for a view/side or all slots."""
    view = request.view if request is not None else None
    side = request.side if request is not None else None
    cleared = parity_trace_store.clear(view=view, side=side)
    return JSONResponse(content={"cleared": True, "removed": cleared})


@router.post("/api/analyze")
async def analyze_audio(
    audio: UploadFile = File(..., description="Audio file to analyze"),
    target_text: str = Form(default="", description="Target sentence to practice"),
    job_id: str | None = Form(default=None, description="Optional reserved analysis job ID"),
    capture_parity: bool | None = Form(
        default=None, description="Override automatic decoder capture"
    ),
    view: str = Form(default="Analysis", description="UI view requesting analysis"),
    side: str = Form(default="student", description="Renderer side requesting analysis"),
    auto_detect: bool = Form(
        default=False, description="Auto-detect spoken passage from known practice texts"
    ),
) -> JSONResponse:
    """Main analysis endpoint performing articulatory and prosody analysis."""
    if not auto_detect and not target_text.strip():
        fail_pending_job(job_id, "Please enter the target sentence.")
        raise HTTPException(status_code=400, detail="Please enter the target sentence.")

    if not audio.filename:
        fail_pending_job(job_id, "Please upload an audio file.")
        raise HTTPException(status_code=400, detail="Please upload an audio file.")

    if is_server_busy():
        fail_pending_job(job_id, BUSY_MESSAGE)
        raise HTTPException(status_code=503, detail=BUSY_MESSAGE)

    job = claim_job(job_id or create_job_id())
    temp_path: str | None = None
    try:
        temp_path = await save_upload_to_temp(audio)
        settings = await run_blocking(load_settings)
        hinter_options = settings.hinter_options()
        resolved_capture = capture_parity if isinstance(capture_parity, bool) else True
        resolved_view = view if isinstance(view, str) and view.strip() else "Analysis"
        resolved_side = side if isinstance(side, str) and side.strip() else "student"
        result = await run_with_semaphore(
            _run_analysis_pipeline(
                temp_path,
                target_text,
                job.job_id,
                settings.contact_enabled,
                hinter_options,
                resolved_capture,
                resolved_view,
                resolved_side,
                auto_detect,
            )
        )
        result["job_id"] = job.job_id
        response = JSONResponse(content=result)
        finish_job(
            job,
            "complete" if result["success"] else "failed",
            result.get("message", "Analysis complete"),
        )
        return response
    except asyncio.CancelledError:
        finish_job(job, "cancelled", "Analysis request cancelled")
        raise
    except AudioConversionError as exc:
        status_code = 413 if "maximum size" in str(exc).lower() else 400
        finish_job(job, "failed", str(exc))
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except ValueError as exc:
        finish_job(job, "failed", str(exc))
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException as exc:
        finish_job(job, "failed", str(exc.detail or "Analysis could not be started"))
        raise
    except Exception:
        logger.exception("Analysis failed for job %s", job.job_id)
        finish_job(job, "failed", "Analysis failed. Please try another recording.")
        return JSONResponse(
            content={
                "success": False,
                "error": "Analysis failed. Please try another recording.",
                "job_id": job.job_id,
            },
            status_code=500,
        )
    finally:
        if temp_path is not None:
            await await_owned(asyncio.create_task(asyncio.to_thread(cleanup_temp_file, temp_path)))


__all__ = [
    "MAX_AUDIO_DURATION_SECONDS",
    "ParityClearRequest",
    "SSLAnalysisError",
    "_extract_aligned_intervals",
    "_generate_comprehensive_feedback",
    "_load_and_preprocess_audio",
    "_run_analysis_pipeline",
    "_serialize_alignment",
    "_ssl_aai_to_animation_state",
    "analyze_audio",
    "cleanup_temp_file",
    "clear_parity_trace",
    "get_diagnostic_passages",
    "get_forced_aligner",
    "get_ssl_predictor",
    "load_audio_tensor",
    "router",
    "save_upload_to_temp",
    "serialize_prosody",
    "try_primary_ssl_analysis",
]
