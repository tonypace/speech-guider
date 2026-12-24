"""Developer feedback packet export & R6 data intake endpoints."""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from app.services.concurrency import run_blocking
from app.services.feedback_packet import (
    DEFAULT_BUILDS_FEEDBACK_DIR as DEFAULT_BUILDS_FEEDBACK_DIR,
)
from app.services.feedback_packet import (
    _write_feedback_packet as _write_feedback_packet,
)
from app.services.feedback_packet import (
    resolve_feedback_export_dir as resolve_feedback_export_dir,
)
from app.services.feedback_preferences import (
    ReportSelections,
    complete_report,
    load_preferences,
    save_selections,
)
from app.services.parity_trace import (
    get_renderer_sha256,
    parity_trace_store,
)
from app.services.r6_intake import write_intake_capture

router = APIRouter()
logger = logging.getLogger(__name__)

MAX_PARITY_UPLOAD_BYTES = 32 * 1024 * 1024
MAX_PAYLOAD_UPLOAD_BYTES = 64 * 1024 * 1024
MAX_AUDIO_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_NOTE_LENGTH = 12000


@router.get("/api/feedback-preferences")
async def feedback_preferences() -> dict[str, Any]:
    return (await run_blocking(load_preferences)).model_dump()


@router.put("/api/feedback-preferences")
async def update_feedback_preferences(selections: ReportSelections) -> dict[str, Any]:
    try:
        return (await run_blocking(save_selections, selections)).model_dump()
    except OSError as exc:
        logger.exception("Could not retain report selections")
        raise HTTPException(status_code=500, detail="Could not retain report selections.") from exc


async def _read_utf8_upload(
    upload: UploadFile | None, fallback: str, max_bytes: int, label: str
) -> str:
    if upload is None:
        return fallback
    raw = await upload.read(max_bytes + 1)
    if len(raw) > max_bytes:
        limit_mb = max_bytes // (1024 * 1024)
        raise HTTPException(status_code=413, detail=f"{label} exceeds the {limit_mb} MB limit.")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"{label} must be UTF-8 JSON.") from exc


def _parse_export_inputs(
    categories: str,
    payload_json: str,
    parity_streams_json: str,
    intake_json: str,
    *,
    strict_payload: bool,
) -> tuple[list[str], dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    try:
        parsed_cats = json.loads(categories)
        cat_list = (
            [str(item) for item in parsed_cats if str(item).strip()]
            if isinstance(parsed_cats, list)
            else []
        )
    except json.JSONDecodeError:
        cat_list = []

    try:
        raw_payload = json.loads(payload_json)
        parsed_payload = raw_payload if isinstance(raw_payload, dict) else {"raw": raw_payload}
    except json.JSONDecodeError as exc:
        if strict_payload:
            raise HTTPException(status_code=400, detail="Invalid report data JSON.") from exc
        parsed_payload = {}

    try:
        raw_streams = json.loads(parity_streams_json)
        parsed_streams = raw_streams if isinstance(raw_streams, list) else []
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid parity trace JSON.") from exc

    parsed_intake: dict[str, Any] | None = None
    if intake_json.strip():
        try:
            raw_intake = json.loads(intake_json)
            parsed_intake = raw_intake if isinstance(raw_intake, dict) else None
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid intake_json: {exc}") from exc
    return cat_list, parsed_payload, parsed_streams, parsed_intake


@router.post("/api/export-feedback")
async def export_developer_feedback(
    tab: str = Form(default="analysis"),
    categories: str = Form(default="[]"),
    note: str = Form(default=""),
    target_text: str = Form(default=""),
    payload_json: str = Form(default="{}"),
    audio: UploadFile | None = File(default=None),
    include_parity_trace: bool = Form(default=False),
    parity_streams_json: str = Form(default="[]"),
    parity_streams_file: UploadFile | None = File(default=None),
    intake_json: str = Form(default=""),
    report_json: str = Form(default=""),
    payload_file: UploadFile | None = File(default=None),
) -> JSONResponse:
    """Save an interaction packet (audio + JSON + note + optional parity/intake) to Builds."""
    if len(note) > MAX_NOTE_LENGTH:
        raise HTTPException(
            status_code=400, detail=f"Note exceeds the {MAX_NOTE_LENGTH}-character limit."
        )
    parity_streams_json = await _read_utf8_upload(
        parity_streams_file, parity_streams_json, MAX_PARITY_UPLOAD_BYTES, "Parity trace"
    )
    payload_json = await _read_utf8_upload(
        payload_file, payload_json, MAX_PAYLOAD_UPLOAD_BYTES, "Report data"
    )
    report: ReportSelections | None = None
    if report_json.strip():
        try:
            report = ReportSelections.model_validate_json(report_json)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail="Invalid report selections.") from exc

    cat_list, parsed_payload, parsed_streams, parsed_intake = _parse_export_inputs(
        categories,
        payload_json,
        parity_streams_json,
        intake_json,
        strict_payload=payload_file is not None,
    )

    audio_bytes: bytes | None = None
    audio_filename: str | None = None
    if audio is not None and audio.filename:
        audio_bytes = await audio.read(MAX_AUDIO_UPLOAD_BYTES + 1)
        if len(audio_bytes) > MAX_AUDIO_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Audio recording exceeds the 50 MB limit.")
        audio_filename = audio.filename

    if report is not None:
        # The simple form owns permissions; legacy intake fields cannot override them.
        include_parity_trace = True
        parsed_intake = {
            "enabled": bool(audio_bytes),
            "speaker_id": report.speaker_id,
            "l1_background": report.speaker.l1,
            "mic_profile": report.mic,
            "prompt_id": str(parsed_payload.get("prompt_id") or "custom"),
            "permission_review": True,
            "permission_training": not report.not_for_training,
        }

    try:
        packet_dir, parity_status, intake_result = await run_blocking(
            _write_feedback_packet,
            tab=tab,
            categories=cat_list,
            note=note,
            target_text=target_text,
            payload=parsed_payload,
            audio_bytes=audio_bytes,
            audio_filename=audio_filename,
            include_parity_trace=include_parity_trace,
            parity_streams=parsed_streams,
            intake_config=parsed_intake,
            report_labels=report.model_dump() if report is not None else None,
        )
        preferences = await run_blocking(complete_report, report) if report is not None else None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed to export developer feedback packet")
        raise HTTPException(
            status_code=500, detail=f"Could not save feedback packet: {exc}"
        ) from exc

    return JSONResponse(
        content={
            "success": True,
            "packet_dir": str(packet_dir),
            "folder_name": packet_dir.name,
            "parity_trace": parity_status,
            "r6_intake": intake_result,
            "preferences": preferences.model_dump() if preferences is not None else None,
        }
    )


@router.post("/api/r6-intake")
async def export_r6_intake(
    audio: UploadFile = File(...),
    task_id: str = Form(default="G2"),
    speaker_id: str = Form(...),
    l1_background: str = Form(default="unspecified"),
    mic_profile: str = Form(default="device_builtin"),
    prompt_id: str = Form(default="custom"),
    prompt_text: str = Form(default=""),
    permission_review: bool = Form(default=True),
    permission_training: bool = Form(default=False),
    listener_judgment: str = Form(default=""),
    heard_realization: str = Form(default=""),
    animation_flag: str = Form(default=""),
    listener_note: str = Form(default=""),
    stream_id: str = Form(default=""),
) -> JSONResponse:
    """Save one standardized R6 intake sample and append to `manifest.jsonl`."""
    audio_bytes = await audio.read(MAX_AUDIO_UPLOAD_BYTES + 1)
    if len(audio_bytes) > MAX_AUDIO_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded audio exceeds the 50 MB limit.")
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio is empty.")

    committed_11ch = None
    if stream_id.strip():
        rec = parity_trace_store.get(stream_id.strip())
        if rec is not None:
            committed_11ch = rec.committed_11ch

    try:
        result = await run_blocking(
            write_intake_capture,
            task_id=task_id,
            speaker_id=speaker_id,
            l1_background=l1_background,
            mic_profile=mic_profile,
            prompt_id=prompt_id,
            prompt_text=prompt_text,
            permission_review=permission_review,
            permission_training=permission_training,
            audio_bytes=audio_bytes,
            committed_11ch=committed_11ch,
            listener_judgment=listener_judgment or None,
            heard_realization=heard_realization or None,
            animation_flag=animation_flag or None,
            listener_note=listener_note,
            renderer_sha256=get_renderer_sha256(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed to write R6 intake capture")
        raise HTTPException(
            status_code=500, detail=f"Could not save R6 intake capture: {exc}"
        ) from exc

    return JSONResponse(content={"success": True, **result})
