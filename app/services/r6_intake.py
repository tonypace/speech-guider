"""Standardized R6 intake directory writer & manifest validator (`r6_data_intake_v1`)."""

from __future__ import annotations

import json
import os
import re
import uuid
import wave
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from threading import RLock
from typing import Any

import numpy as np

from app.services import state
from app.services.parity_trace import npy_bytes, sha256_bytes, sha256_file

DEFAULT_R6_INTAKE_DIR = Path.home() / "Builds and Artifacts" / "r6_data_intake_v1"
INTAKE_SUBDIRS = (
    "wireless_mic_calibration",
    "classroom_drills",
    "teaching_references",
    "usc75_sparse_landmarks",
)
TASK_TO_SUBDIR: dict[str, str] = {
    "G1": "wireless_mic_calibration",
    "G2": "classroom_drills",
    "G3": "teaching_references",
    "G4": "usc75_sparse_landmarks",
}
TASK_IDS = tuple(TASK_TO_SUBDIR.keys())
MIC_PROFILES = ("wireless_nr", "wireless_raw", "wired_raw", "device_builtin")
LISTENER_JUDGMENTS = ("acceptable_as_spoken", "worth_cueing", "uncertain")
HEARD_REALIZATIONS = (
    "released_stop",
    "unreleased_stop",
    "deleted",
    "glottal_only",
    "th_to_s_z",
    "th_to_t_d",
    "sh_to_alveolopalatal",
    "v_to_w",
    "monophthongized",
    "other",
)
ANIMATION_FLAGS = (
    "accurate",
    "over_normalized_to_native",
    "false_contact",
    "missed_closure",
    "silence_flutter",
    "jaw_snap",
)
REQUIRED_MANIFEST_KEYS = (
    "recording_id",
    "task_id",
    "speaker_id",
    "l1_background",
    "mic_profile",
    "sample_rate_hz",
    "audio_relpath",
    "audio_sha256",
    "prompt_id",
    "prompt_text",
    "permission_review",
    "permission_training",
    "recorded_at_utc",
)

_SAFE_TOKEN_RE = re.compile(r"[^A-Za-z0-9_-]+")
_INTAKE_LOCK = RLock()


def resolve_r6_intake_dir() -> Path:
    """Resolve destination folder for R6 intake captures."""
    configured = os.getenv("SPEECH_GUIDER_R6_INTAKE_DIR", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    builds_parent = Path.home() / "Builds and Artifacts"
    if builds_parent.is_dir():
        return DEFAULT_R6_INTAKE_DIR
    return state.DATA_DIR / "r6_data_intake_v1"


def ensure_intake_layout(root: Path) -> Path:
    """Create the standardized R6 intake subdirectories and manifest file if absent."""
    root.mkdir(parents=True, exist_ok=True)
    for subdir in INTAKE_SUBDIRS:
        (root / subdir).mkdir(parents=True, exist_ok=True)
    manifest_path = root / "manifest.jsonl"
    if not manifest_path.exists():
        manifest_path.touch()
    return root


def _ensure_16k_mono_pcm16_wav(audio_bytes: bytes) -> bytes:
    """Return byte-exact 16 kHz mono PCM16 WAV, converting only when needed."""
    try:
        with wave.open(BytesIO(audio_bytes), "rb") as wav:
            if (
                wav.getframerate() == 16000
                and wav.getnchannels() == 1
                and wav.getsampwidth() == 2
                and wav.getcomptype() == "NONE"
            ):
                return audio_bytes
    except (wave.Error, EOFError):
        pass

    import soundfile as sf  # type: ignore[import-untyped]

    from src.audio.processor import resample_audio, to_mono_float32

    try:
        audio_data, sample_rate = sf.read(BytesIO(audio_bytes), dtype="float32")
    except (sf.LibsndfileError, RuntimeError) as exc:
        raise ValueError(f"Could not decode uploaded audio: {exc}") from exc
    mono = to_mono_float32(audio_data)
    resampled = resample_audio(mono, int(sample_rate), 16000)
    out = BytesIO()
    sf.write(out, np.asarray(resampled, dtype=np.float32), 16000, format="WAV", subtype="PCM_16")
    return out.getvalue()


def _sanitize_token(value: str, fallback: str) -> str:
    cleaned = _SAFE_TOKEN_RE.sub("-", value.strip()).strip("-_")
    return cleaned[:48] if cleaned else fallback


def _validate_intake_args(
    *,
    task_id: str,
    speaker_id: str,
    mic_profile: str,
    permission_review: bool,
    permission_training: bool,
    audio_bytes: bytes,
    listener_judgment: str | None,
    heard_realization: str | None,
    animation_flag: str | None,
) -> str:
    if task_id not in TASK_TO_SUBDIR:
        raise ValueError(f"task_id must be one of {TASK_IDS}, got {task_id!r}")
    if mic_profile not in MIC_PROFILES:
        raise ValueError(f"mic_profile must be one of {MIC_PROFILES}, got {mic_profile!r}")
    if type(permission_review) is not bool or type(permission_training) is not bool:
        raise ValueError("permission_review and permission_training must be booleans")
    safe_speaker = _sanitize_token(speaker_id, "")
    if not safe_speaker:
        raise ValueError("speaker_id must be a non-empty pseudonymous identifier")
    if not audio_bytes:
        raise ValueError("audio_bytes cannot be empty")
    if listener_judgment and listener_judgment not in LISTENER_JUDGMENTS:
        raise ValueError(f"Invalid listener_judgment: {listener_judgment!r}")
    if heard_realization and heard_realization not in HEARD_REALIZATIONS:
        raise ValueError(f"Invalid heard_realization: {heard_realization!r}")
    if animation_flag and animation_flag not in ANIMATION_FLAGS:
        raise ValueError(f"Invalid animation_flag: {animation_flag!r}")
    return safe_speaker


def write_intake_capture(
    *,
    task_id: str,
    speaker_id: str,
    l1_background: str,
    mic_profile: str,
    prompt_id: str,
    prompt_text: str,
    permission_review: bool,
    permission_training: bool,
    audio_bytes: bytes,
    committed_11ch: np.ndarray | None = None,
    listener_judgment: str | None = None,
    heard_realization: str | None = None,
    animation_flag: str | None = None,
    listener_note: str | None = None,
    mic_device_label: str | None = None,
    audio_quality: dict[str, Any] | None = None,
    contact_exaggeration: dict[str, Any] | None = None,
    renderer_sha256: str | None = None,
    root: Path | None = None,
    report_labels: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Write audio, optional trace/labels, and append one validated manifest row."""
    safe_speaker = _validate_intake_args(
        task_id=task_id,
        speaker_id=speaker_id,
        mic_profile=mic_profile,
        permission_review=permission_review,
        permission_training=permission_training,
        audio_bytes=audio_bytes,
        listener_judgment=listener_judgment,
        heard_realization=heard_realization,
        animation_flag=animation_flag,
    )
    intake_root = ensure_intake_layout((root or resolve_r6_intake_dir()).expanduser().resolve())
    subdir = intake_root / TASK_TO_SUBDIR[task_id]
    audio_dir = subdir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    now_utc = datetime.now(UTC)
    recording_id = f"{now_utc.strftime('%Y%m%dT%H%M%SZ')}_{task_id.lower()}_{safe_speaker}_{uuid.uuid4().hex[:6]}"
    wav_bytes = _ensure_16k_mono_pcm16_wav(audio_bytes)
    audio_path = audio_dir / f"{recording_id}.wav"
    audio_path.write_bytes(wav_bytes)
    audio_relpath = audio_path.relative_to(intake_root).as_posix()

    trace_relpath: str | None = None
    if committed_11ch is not None:
        arr = np.asarray(committed_11ch, dtype=np.float32)
        if arr.ndim not in (2, 3) or arr.shape[-1] != 11 or not np.isfinite(arr).all():
            raise ValueError("committed_11ch must be finite float32 with trailing dim 11")
        traces_dir = subdir / "traces"
        traces_dir.mkdir(parents=True, exist_ok=True)
        trace_path = traces_dir / f"{recording_id}_committed_11ch.npy"
        trace_path.write_bytes(npy_bytes(arr))
        trace_relpath = trace_path.relative_to(intake_root).as_posix()

    labels_relpath: str | None = None
    has_labels = any(
        (
            listener_judgment,
            heard_realization,
            animation_flag,
            listener_note and listener_note.strip(),
            report_labels is not None,
        )
    )
    if has_labels:
        labels_dir = subdir / "labels"
        labels_dir.mkdir(parents=True, exist_ok=True)
        labels_doc: dict[str, Any] = {
            "recording_id": recording_id,
            "prompt_id": prompt_id,
            "prompt_text": prompt_text,
            "listener_judgment": listener_judgment or None,
            "heard_realization": heard_realization or None,
            "animation_flag": animation_flag or None,
            "note": (listener_note or "").strip(),
            "recorded_at_utc": now_utc.isoformat(),
        }
        if report_labels is not None:
            labels_doc["report_labels"] = report_labels
        labels_path = labels_dir / f"{recording_id}.json"
        labels_path.write_text(
            json.dumps(labels_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        labels_relpath = labels_path.relative_to(intake_root).as_posix()

    manifest_row: dict[str, Any] = {
        "recording_id": recording_id,
        "task_id": task_id,
        "speaker_id": safe_speaker,
        "l1_background": l1_background.strip() or "unspecified",
        "mic_profile": mic_profile,
        "sample_rate_hz": 16000,
        "audio_relpath": audio_relpath,
        "audio_sha256": sha256_bytes(wav_bytes),
        "prompt_id": prompt_id.strip() or "custom",
        "prompt_text": prompt_text,
        "permission_review": permission_review,
        "permission_training": permission_training,
        "recorded_at_utc": now_utc.isoformat(),
    }
    optional_fields = {
        "trace_relpath": trace_relpath,
        "report_labels": report_labels,
        "labels_relpath": labels_relpath,
        "mic_device_label": mic_device_label,
        "audio_quality": audio_quality,
        "contact_exaggeration": contact_exaggeration,
        "renderer_sha256": renderer_sha256,
    }
    manifest_row.update({k: v for k, v in optional_fields.items() if v is not None and v != ""})

    manifest_path = intake_root / "manifest.jsonl"
    with _INTAKE_LOCK, manifest_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(manifest_row, ensure_ascii=False, allow_nan=False) + "\n")

    return {
        "recording_id": recording_id,
        "intake_dir": str(intake_root),
        "audio_relpath": audio_relpath,
        "trace_relpath": trace_relpath,
        "labels_relpath": labels_relpath,
        "manifest_path": str(manifest_path),
    }


def _resolve_relpath(root: Path, relpath: Any) -> Path | None:
    if not isinstance(relpath, str) or not relpath.strip():
        return None
    candidate = (root / relpath).resolve()
    root_resolved = root.resolve()
    if candidate != root_resolved and root_resolved not in candidate.parents:
        return None
    return candidate


def _validate_manifest_audio(resolved_root: Path, row: dict[str, Any], line_no: int) -> list[str]:
    audio_path = _resolve_relpath(resolved_root, row["audio_relpath"])
    if audio_path is None or not audio_path.is_file():
        return [f"Line {line_no}: audio_relpath missing or unsafe: {row['audio_relpath']!r}"]
    errors: list[str] = []
    try:
        with wave.open(str(audio_path), "rb") as wav:
            if wav.getframerate() != 16000 or wav.getnchannels() != 1:
                errors.append(
                    f"Line {line_no}: expected 16kHz mono WAV, got "
                    f"{wav.getframerate()}Hz {wav.getnchannels()}ch"
                )
    except (wave.Error, OSError) as exc:
        errors.append(f"Line {line_no}: unreadable WAV ({exc})")
    if sha256_file(audio_path) != row["audio_sha256"]:
        errors.append(f"Line {line_no}: audio_sha256 mismatch for {row['audio_relpath']}")
    return errors


def _validate_manifest_extras(resolved_root: Path, row: dict[str, Any], line_no: int) -> list[str]:
    errors: list[str] = []
    trace_rel = row.get("trace_relpath")
    if trace_rel is not None:
        trace_path = _resolve_relpath(resolved_root, trace_rel)
        if trace_path is None or not trace_path.is_file():
            errors.append(f"Line {line_no}: missing trace_relpath {trace_rel!r}")
        else:
            try:
                arr = np.load(trace_path, allow_pickle=False)
                if arr.shape[-1] != 11 or not np.isfinite(arr).all():
                    errors.append(f"Line {line_no}: invalid committed_11ch shape/values")
            except (OSError, ValueError) as exc:
                errors.append(f"Line {line_no}: unreadable trace ({exc})")
    labels_rel = row.get("labels_relpath")
    if labels_rel is not None:
        labels_path = _resolve_relpath(resolved_root, labels_rel)
        if labels_path is None or not labels_path.is_file():
            errors.append(f"Line {line_no}: missing labels_relpath {labels_rel!r}")
        else:
            try:
                json.loads(labels_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                errors.append(f"Line {line_no}: invalid labels JSON ({exc})")
    return errors


def _validate_manifest_row(
    resolved_root: Path,
    raw_line: str,
    line_no: int,
    seen_ids: set[str],
) -> list[str]:
    try:
        row = json.loads(raw_line)
    except json.JSONDecodeError as exc:
        return [f"Line {line_no}: invalid JSON ({exc})"]
    if not isinstance(row, dict):
        return [f"Line {line_no}: row must be a JSON object"]
    missing = [k for k in REQUIRED_MANIFEST_KEYS if k not in row]
    if missing:
        return [f"Line {line_no}: missing required keys {missing}"]

    errors: list[str] = []
    rec_id = row["recording_id"]
    if not isinstance(rec_id, str) or not rec_id.strip():
        errors.append(f"Line {line_no}: recording_id must be a non-empty string")
    elif rec_id in seen_ids:
        errors.append(f"Line {line_no}: duplicate recording_id {rec_id!r}")
    else:
        seen_ids.add(rec_id)
    if row["task_id"] not in TASK_IDS:
        errors.append(f"Line {line_no}: invalid task_id {row['task_id']!r}")
    if row["mic_profile"] not in MIC_PROFILES:
        errors.append(f"Line {line_no}: invalid mic_profile {row['mic_profile']!r}")
    if row["sample_rate_hz"] != 16000:
        errors.append(f"Line {line_no}: sample_rate_hz must be 16000")
    if type(row["permission_review"]) is not bool or type(row["permission_training"]) is not bool:
        errors.append(f"Line {line_no}: permission_review and permission_training must be bool")
    errors.extend(_validate_manifest_audio(resolved_root, row, line_no))
    errors.extend(_validate_manifest_extras(resolved_root, row, line_no))
    return errors


def validate_intake_directory(root: Path) -> tuple[bool, list[str], int]:
    """Validate standardized intake directories, manifest schema, WAV format, and SHA-256."""
    resolved_root = root.expanduser().resolve()
    if not resolved_root.is_dir():
        return False, [f"Intake directory does not exist: {resolved_root}"], 0

    errors = [
        f"Missing required subdirectory: {subdir}"
        for subdir in INTAKE_SUBDIRS
        if not (resolved_root / subdir).is_dir()
    ]
    manifest_path = resolved_root / "manifest.jsonl"
    if not manifest_path.is_file():
        errors.append("Missing manifest.jsonl")
        return False, errors, 0

    row_count = 0
    seen_ids: set[str] = set()
    for line_no, raw_line in enumerate(
        manifest_path.read_text(encoding="utf-8").splitlines(), start=1
    ):
        line = raw_line.strip()
        if not line:
            continue
        row_count += 1
        errors.extend(_validate_manifest_row(resolved_root, line, line_no, seen_ids))
    return len(errors) == 0, errors, row_count
