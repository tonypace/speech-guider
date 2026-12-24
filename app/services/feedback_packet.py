"""Feedback packet assembly, parity attachment, and classroom report formatting."""

from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.services import state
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

_SAFE_SEGMENT_RE = re.compile(r"[^a-z0-9_-]+")
DEFAULT_BUILDS_FEEDBACK_DIR = Path.home() / "Builds and Artifacts" / "speech-guider-feedback"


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
            reason = str(entry.get("unavailable_reason") or "Missing R6 parity stream ID.")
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
                rel_display = f"r6_parity/{record.stream_id}/display_frames.json"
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


def _format_report_label_lines(report_labels: dict[str, Any]) -> list[str]:
    spk = report_labels.get("speaker") or {}
    traits = [name for name in ("mask", "shy", "distant") if spk.get(name)]
    speech_parts = [
        *(f"{k}={report_labels[k]}" for k in ("judgment",) if report_labels.get(k)),
        *(k for k in ("atonal", "metronome") if report_labels.get(k)),
        *(
            f"{k}={','.join(report_labels[k])}"
            for k in ("finals", "sounds", "fluency")
            if report_labels.get(k)
        ),
    ]
    anim_parts = [
        *(
            f"{label}={','.join(report_labels[k])}"
            for label, k in (("missed", "missed_contacts"), ("spurious", "spurious_contacts"))
            if report_labels.get(k)
        ),
        *(k for k in ("lat_flutter",) if report_labels.get(k)),
        *(["other"] if report_labels.get("animation_other") else []),
        *(
            [f"note={report_labels['animation_note']}"]
            if report_labels.get("animation_note")
            else []
        ),
    ]
    return [
        "",
        "Classroom Report:",
        f"Class: grade={report_labels.get('grade') or '(none)'} level={report_labels.get('level') or '(none)'} chatty={bool(report_labels.get('chatty'))}",
        f"Speaker: {report_labels.get('speaker_id')} gender={spk.get('gender') or '(none)'} l1={spk.get('l1') or 'mandarin'} traits={','.join(traits) or '(none)'}",
        f"Speech: {'; '.join(speech_parts) or '(none)'}",
        f"Mic: {report_labels.get('mic')}",
        f"Animation: {'; '.join(anim_parts) or '(none)'}",
        f"Training: {'excluded' if report_labels.get('not_for_training', True) else 'allowed'}",
    ]


def _resolve_intake_trace(
    parity_streams: list[dict[str, Any]] | None,
    safe_tab: str,
    audio_sha256: str | None,
) -> Any:
    for entry in parity_streams or []:
        sid = str(entry.get("stream_id") or "").strip() if isinstance(entry, dict) else ""
        rec = parity_trace_store.get(sid) if sid else None
        if rec is not None and rec.side.lower() == "student":
            return rec.committed_11ch
    latest_rec = parity_trace_store.latest(safe_tab, "student")
    if latest_rec is not None and latest_rec.build.get("audio_sha256") == audio_sha256:
        return latest_rec.committed_11ch
    return None


def _write_packet_note(
    packet_dir: Path,
    *,
    exported_at_utc: str,
    safe_tab: str,
    categories: list[str],
    target_text: str,
    note: str,
    report_labels: dict[str, Any] | None,
    include_parity_trace: bool,
    parity_status: dict[str, Any],
    intake_result: dict[str, Any] | None,
) -> None:
    note_lines = [
        f"Exported: {exported_at_utc}",
        f"Tab: {safe_tab}",
        f"Categories: {', '.join(categories) if categories else '(none)'}",
        f"Target Text: {target_text}",
    ]
    if report_labels is not None:
        note_lines.extend(_format_report_label_lines(report_labels))
    note_lines.extend(["", "Note:", note.strip() or "(none)"])
    if include_parity_trace:
        note_lines.extend(["", "R6 Parity Trace:"])
        if parity_status["attached_files"]:
            note_lines.append("Attached: " + ", ".join(parity_status["attached_files"]))
        if parity_status["missing_reasons"]:
            note_lines.append("Unavailable: " + "; ".join(parity_status["missing_reasons"]))
    if intake_result is not None:
        note_lines.extend(["", f"R6 Intake Recording ID: {intake_result['recording_id']}"])
    (packet_dir / "note.txt").write_text("\n".join(note_lines) + "\n", encoding="utf-8")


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
    ts = datetime.now(UTC).strftime("%Y%m%d_%H%M%S")
    packet_dir = root / f"{ts}_{safe_tab}_{uuid.uuid4().hex[:6]}"
    packet_dir.mkdir(parents=True, exist_ok=True)

    try:
        if audio_bytes:
            ext = Path(audio_filename or "audio.wav").suffix.lower()
            if ext not in {".wav", ".ogg", ".webm", ".mp3", ".m4a"}:
                ext = ".wav"
            (packet_dir / f"audio{ext}").write_bytes(audio_bytes)

        parity_status = (
            _attach_parity_streams(packet_dir, parity_streams or [], audio_sha256)
            if include_parity_trace
            else {
                "requested": False,
                "attached_streams": [],
                "attached_files": [],
                "missing_reasons": [],
            }
        )

        if isinstance(intake_config, dict) and intake_config.get("enabled"):
            assert audio_bytes is not None
            audio_quality = payload.get("audio_quality")
            contact_exagg = payload.get("contact_exaggeration")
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
                committed_11ch=_resolve_intake_trace(parity_streams, safe_tab, audio_sha256),
                listener_judgment=intake_config.get("listener_judgment") or None,
                heard_realization=intake_config.get("heard_realization") or None,
                animation_flag=intake_config.get("animation_flag") or None,
                listener_note=note,
                mic_device_label=str(payload.get("mic_label") or "") or None,
                audio_quality=audio_quality if isinstance(audio_quality, dict) else None,
                contact_exaggeration=contact_exagg if isinstance(contact_exagg, dict) else None,
                renderer_sha256=get_renderer_sha256(),
                report_labels=report_labels,
            )

        exported_at_utc = datetime.now(UTC).isoformat()
        interaction_doc: dict[str, Any] = {
            "exported_at_utc": exported_at_utc,
            "tab": safe_tab,
            "categories": categories,
            "note": note,
            "target_text": target_text,
            "telemetry": {
                "app_version": get_app_version(),
                "app_commit": get_app_commit(),
                "renderer_sha256": get_renderer_sha256(),
                "audio_sha256": audio_sha256,
                "contact_exaggeration": payload.get("contact_exaggeration"),
                "playback_rate": payload.get("playback_rate"),
                "parity_trace": parity_status,
            },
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
        _write_packet_note(
            packet_dir,
            exported_at_utc=exported_at_utc,
            safe_tab=safe_tab,
            categories=categories,
            target_text=target_text,
            note=note,
            report_labels=report_labels,
            include_parity_trace=include_parity_trace,
            parity_status=parity_status,
            intake_result=intake_result,
        )
    except Exception:
        shutil.rmtree(packet_dir, ignore_errors=True)
        raise
    return packet_dir, parity_status, intake_result
