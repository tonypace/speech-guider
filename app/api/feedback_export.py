"""Developer feedback packet export & R6 data intake endpoints."""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from app.services import state
from app.services.concurrency import run_blocking
from app.services.feedback_preferences import (
    ReportSelections,
    complete_report,
    load_preferences,
    save_selections,
)
from app.services.parity_trace import (
    get_app_commit,
    get_app_version,
    get_renderer_sha256,
    parity_trace_store,
    sha256_bytes,
    validate_display_trace_text,
    write_decoder_attachments,
)
from app.services.r6_intake import write_intake_capture

router = APIRouter()
logger = logging.getLogger(__name__)

DEFAULT_BUILDS_FEEDBACK_DIR = Path.home() / "Builds and Artifacts" / "speech-guider-feedback"
_SAFE_SEGMENT_RE = re.compile(r"[^a-z0-9_-]+")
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


def resolve_feedback_export_dir() -> Path:
    """Resolve destination folder for 'Send to Developer' packets."""
    configured = os.getenv("SPEECH_GUIDER_FEEDBACK_DIR", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    builds_parent = Path.home() / "Builds and Artifacts"
    if builds_parent.is_dir():
        return DEFAULT_BUILDS_FEEDBACK_DIR
    return state.DATA_DIR / "feedback_exports"


def _attach_parity_streams(
    packet_dir: Path,
    parity_streams: list[dict[str, Any]],
    audio_sha256: str | None,
) -> dict[str, Any]:
    parity_status: dict[str, Any] = {
        "requested": True,
        "attached_streams": [],
        "attached_files": [],
        "missing_reasons": [],
    }
    if not parity_streams:
        parity_status["missing_reasons"].append(
            "No live decoder trace is available for this recording. Re-analyze to capture one."
        )
        return parity_status

    for entry in parity_streams:
        if not isinstance(entry, dict):
            continue
        stream_id = str(entry.get("stream_id") or "").strip()
        if not stream_id:
            reason = str(entry.get("unavailable_reason") or "Missing R5 parity stream ID.")
            parity_status["missing_reasons"].append(reason)
            continue

        record = parity_trace_store.get(stream_id)
        if record is None:
            parity_status["missing_reasons"].append(
                f"Parity stream '{stream_id}' is no longer in memory (re-analyze with parity capture enabled)."
            )
            continue

        display_meta = entry.get("display_meta")
        merged_display = dict(record.build.get("display") or {})
        if isinstance(display_meta, dict):
            merged_display.update(display_meta)
        build = {**record.build, "display": merged_display}
        if audio_sha256 and build.get("audio_sha256") in ("", "unavailable", None):
            build["audio_sha256"] = audio_sha256

        written_files = write_decoder_attachments(
            packet_dir,
            stream_id=record.stream_id,
            build=build,
            input_pcm=record.input_pcm,
            raw_windows=record.raw_windows,
            committed_11ch=record.committed_11ch,
            packets=record.packets,
        )
        parity_status["attached_files"].extend(written_files)

        raw_display = entry.get("display_trace_json")
        if isinstance(raw_display, str) and raw_display.strip():
            try:
                display_bytes = validate_display_trace_text(raw_display, record.stream_id)
                rel_display = f"r5_parity/{record.stream_id}/display_frames.json"
                dest_display = packet_dir / rel_display
                dest_display.parent.mkdir(parents=True, exist_ok=True)
                dest_display.write_bytes(display_bytes)
                parity_status["attached_files"].append(rel_display)
            except (ValueError, json.JSONDecodeError) as exc:
                parity_status["missing_reasons"].append(
                    f"Display trace skipped for '{record.stream_id}': {exc}"
                )

        parity_status["attached_streams"].append(record.stream_id)

    return parity_status


def _write_feedback_packet(
    *,
    tab: str,
    categories: list[str],
    note: str,
    target_text: str,
    payload: dict[str, Any],
    audio_bytes: bytes | None,
    audio_filename: str | None,
    include_parity_trace: bool = False,
    parity_streams: list[dict[str, Any]] | None = None,
    intake_config: dict[str, Any] | None = None,
    report_labels: dict[str, Any] | None = None,
) -> tuple[Path, dict[str, Any], dict[str, Any] | None]:
    intake_result: dict[str, Any] | None = None
    safe_tab = _SAFE_SEGMENT_RE.sub("-", tab.lower()).strip("-") or "app"
    audio_sha256 = sha256_bytes(audio_bytes) if audio_bytes else None

    if isinstance(intake_config, dict) and intake_config.get("enabled") and not audio_bytes:
        raise ValueError("Recorded audio is required when saving to R6 intake.")

    root = resolve_feedback_export_dir()
    root.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    packet_dir = root / f"{ts}_{safe_tab}_{uuid.uuid4().hex[:6]}"
    packet_dir.mkdir(parents=True, exist_ok=True)

    try:
        if audio_bytes:
            ext = Path(audio_filename or "audio.wav").suffix.lower()
            if ext not in {".wav", ".ogg", ".webm", ".mp3", ".m4a"}:
                ext = ".wav"
            (packet_dir / f"audio{ext}").write_bytes(audio_bytes)

        if include_parity_trace:
            parity_status = _attach_parity_streams(packet_dir, parity_streams or [], audio_sha256)
        else:
            parity_status = {
                "requested": False,
                "attached_streams": [],
                "attached_files": [],
                "missing_reasons": [],
            }

        if isinstance(intake_config, dict) and intake_config.get("enabled"):
            assert audio_bytes is not None
            committed_11ch = None
            for entry in parity_streams or []:
                sid = str(entry.get("stream_id") or "").strip() if isinstance(entry, dict) else ""
                rec = parity_trace_store.get(sid) if sid else None
                if rec is not None and rec.side.lower() == "student":
                    committed_11ch = rec.committed_11ch
                    break
            if committed_11ch is None:
                latest_rec = parity_trace_store.latest(safe_tab, "student")
                if latest_rec is not None and latest_rec.build.get("audio_sha256") == audio_sha256:
                    committed_11ch = latest_rec.committed_11ch

            intake_result = write_intake_capture(
                task_id=str(intake_config.get("task_id") or "G2"),
                speaker_id=str(intake_config.get("speaker_id") or ""),
                l1_background=str(intake_config.get("l1_background") or "unspecified"),
                mic_profile=str(intake_config.get("mic_profile") or "device_builtin"),
                prompt_id=str(intake_config.get("prompt_id") or "custom"),
                prompt_text=target_text,
                permission_review=bool(intake_config.get("permission_review", False)),
                permission_training=bool(intake_config.get("permission_training", False)),
                audio_bytes=audio_bytes,
                committed_11ch=committed_11ch,
                listener_judgment=intake_config.get("listener_judgment") or None,
                heard_realization=intake_config.get("heard_realization") or None,
                animation_flag=intake_config.get("animation_flag") or None,
                listener_note=note,
                mic_device_label=str(payload.get("mic_label") or "") or None,
                audio_quality=payload.get("audio_quality")
                if isinstance(payload.get("audio_quality"), dict)
                else None,
                contact_exaggeration=payload.get("contact_exaggeration")
                if isinstance(payload.get("contact_exaggeration"), dict)
                else None,
                renderer_sha256=get_renderer_sha256(),
                report_labels=report_labels,
            )

        telemetry_doc: dict[str, Any] = {
            "app_version": get_app_version(),
            "app_commit": get_app_commit(),
            "renderer_sha256": get_renderer_sha256(),
            "audio_sha256": audio_sha256,
            "contact_exaggeration": payload.get("contact_exaggeration"),
            "playback_rate": payload.get("playback_rate"),
            "parity_trace": parity_status,
        }

        interaction_doc: dict[str, Any] = {
            "exported_at_utc": datetime.now(timezone.utc).isoformat(),
            "tab": safe_tab,
            "categories": categories,
            "note": note,
            "target_text": target_text,
            "telemetry": telemetry_doc,
            "payload": payload,
        }
        if intake_result is not None:
            interaction_doc["r6_intake"] = intake_result
        if report_labels is not None:
            interaction_doc["report_labels"] = report_labels
            interaction_doc["permission_review"] = True
            interaction_doc["permission_training"] = not report_labels["not_for_training"]

        (packet_dir / "interaction.json").write_text(
            json.dumps(interaction_doc, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        note_lines = [
            f"Exported: {interaction_doc['exported_at_utc']}",
            f"Tab: {safe_tab}",
            f"Categories: {', '.join(categories) if categories else '(none)'}",
            f"Target Text: {target_text}",
        ]
        if report_labels is not None:
            spk = report_labels.get("speaker") or {}
            traits = [name for name in ("mask", "shy", "distant") if spk.get(name)]
            speech_parts: list[str] = []
            if report_labels.get("judgment"):
                speech_parts.append(f"judgment={report_labels['judgment']}")
            if report_labels.get("atonal"):
                speech_parts.append("atonal")
            if report_labels.get("metronome"):
                speech_parts.append("metronome")
            if report_labels.get("finals"):
                speech_parts.append("finals=" + ",".join(report_labels["finals"]))
            if report_labels.get("sounds"):
                speech_parts.append("sounds=" + ",".join(report_labels["sounds"]))
            if report_labels.get("fluency"):
                speech_parts.append("fluency=" + ",".join(report_labels["fluency"]))
            anim_parts: list[str] = []
            if report_labels.get("missed_contacts"):
                anim_parts.append("missed=" + ",".join(report_labels["missed_contacts"]))
            if report_labels.get("spurious_contacts"):
                anim_parts.append("spurious=" + ",".join(report_labels["spurious_contacts"]))
            if report_labels.get("lat_flutter"):
                anim_parts.append("lat_flutter")
            if report_labels.get("animation_other"):
                anim_parts.append("other")
            if report_labels.get("animation_note"):
                anim_parts.append(f"note={report_labels['animation_note']}")
            note_lines.extend(
                [
                    "",
                    "Classroom Report:",
                    f"Class: grade={report_labels.get('grade') or '(none)'} level={report_labels.get('level') or '(none)'} chatty={bool(report_labels.get('chatty'))}",
                    f"Speaker: {report_labels.get('speaker_id')} gender={spk.get('gender') or '(none)'} l1={spk.get('l1') or 'mandarin'} traits={','.join(traits) or '(none)'}",
                    f"Speech: {'; '.join(speech_parts) or '(none)'}",
                    f"Mic: {report_labels.get('mic')}",
                    f"Animation: {'; '.join(anim_parts) or '(none)'}",
                    f"Training: {'excluded' if report_labels.get('not_for_training', True) else 'allowed'}",
                ]
            )
        note_lines.extend(
            [
                "",
                "Note:",
                note.strip() or "(none)",
            ]
        )
        if include_parity_trace:
            note_lines.extend(["", "R5 Parity Trace:"])
            if parity_status["attached_files"]:
                note_lines.append("Attached: " + ", ".join(parity_status["attached_files"]))
            if parity_status["missing_reasons"]:
                note_lines.append("Unavailable: " + "; ".join(parity_status["missing_reasons"]))
        if intake_result is not None:
            note_lines.extend(["", f"R6 Intake Recording ID: {intake_result['recording_id']}"])

        (packet_dir / "note.txt").write_text("\n".join(note_lines) + "\n", encoding="utf-8")
    except Exception:
        shutil.rmtree(packet_dir, ignore_errors=True)
        raise
    return packet_dir, parity_status, intake_result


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
    if parity_streams_file is not None:
        raw_streams = await parity_streams_file.read(MAX_PARITY_UPLOAD_BYTES + 1)
        if len(raw_streams) > MAX_PARITY_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Parity trace exceeds the 32 MB limit.")
        try:
            parity_streams_json = raw_streams.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise HTTPException(status_code=400, detail="Parity trace must be UTF-8 JSON.") from exc

    if payload_file is not None:
        raw_payload = await payload_file.read(MAX_PAYLOAD_UPLOAD_BYTES + 1)
        if len(raw_payload) > MAX_PAYLOAD_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Report data exceeds the 64 MB limit.")
        try:
            payload_json = raw_payload.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise HTTPException(status_code=400, detail="Report data must be UTF-8 JSON.") from exc

    report: ReportSelections | None = None
    if report_json.strip():
        try:
            report = ReportSelections.model_validate_json(report_json)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail="Invalid report selections.") from exc

    try:
        parsed_categories = json.loads(categories)
        if not isinstance(parsed_categories, list):
            parsed_categories = []
        cat_list = [str(item) for item in parsed_categories if str(item).strip()]
    except json.JSONDecodeError:
        cat_list = []

    try:
        parsed_payload = json.loads(payload_json)
        if not isinstance(parsed_payload, dict):
            parsed_payload = {"raw": parsed_payload}
    except json.JSONDecodeError as exc:
        if payload_file is not None:
            raise HTTPException(status_code=400, detail="Invalid report data JSON.") from exc
        parsed_payload = {}

    try:
        parsed_streams = json.loads(parity_streams_json)
        if not isinstance(parsed_streams, list):
            parsed_streams = []
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid parity trace JSON.") from exc

    parsed_intake: dict[str, Any] | None = None
    if intake_json.strip():
        try:
            raw_intake = json.loads(intake_json)
            if isinstance(raw_intake, dict):
                parsed_intake = raw_intake
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid intake_json: {exc}") from exc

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
