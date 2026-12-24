"""R6 Apple Silicon parity trace capture, validation, and audio-quality telemetry."""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import RLock
from typing import Any

import numpy as np

from app.version import APP_VERSION
from src.services.commands import run_command

PARITY_SCHEMA = "speech_guider_r6_parity_report_v1"
PARITY_CHANNELS_11 = (
    "LP",
    "LA",
    "TTCL",
    "TTCD",
    "TBCL",
    "TBCD",
    "VEL",
    "GLO",
    "LAT",
    "BLCL",
    "BLCD",
)
SVG_CHANNELS_9 = PARITY_CHANNELS_11[:9]
STREAM_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
_SAFE_SLUG_RE = re.compile(r"[^a-z0-9-]+")
PROJECT_ROOT = Path(__file__).resolve().parents[2]
RENDERER_PATH = PROJECT_ROOT / "static" / "js" / "svg_articulatory_renderer.js"

_ARTIFACT_CACHE: dict[str, tuple[Any, dict[str, Any]]] = {}
_ARTIFACT_CACHE_LOCK = RLock()


def sha256_bytes(data: bytes) -> str:
    """Return lowercase hex SHA-256 digest of an in-memory buffer."""
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    """Return lowercase hex SHA-256 digest of a file."""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def artifact_manifest(path: Path | None) -> dict[str, Any] | None:
    """Return file sha256 or sorted relative-file sha256 manifest for a model package."""
    if path is None or not path.exists():
        return None
    resolved = path.resolve()
    cache_key = str(resolved)

    if resolved.is_dir():
        files = sorted((p for p in resolved.rglob("*") if p.is_file()), key=lambda p: p.as_posix())
        fingerprint = tuple(
            (p.relative_to(resolved).as_posix(), st.st_mtime_ns, st.st_size)
            for p in files
            for st in (p.stat(),)
        )
        with _ARTIFACT_CACHE_LOCK:
            cached = _ARTIFACT_CACHE.get(cache_key)
            if cached is not None and cached[0] == fingerprint:
                return dict(cached[1])
        manifest: dict[str, Any] = {
            "name": resolved.name,
            "files": {p.relative_to(resolved).as_posix(): sha256_file(p) for p in files},
        }
        with _ARTIFACT_CACHE_LOCK:
            _ARTIFACT_CACHE[cache_key] = (fingerprint, manifest)
        return dict(manifest)

    st = resolved.stat()
    file_fp = (st.st_mtime_ns, st.st_size)
    with _ARTIFACT_CACHE_LOCK:
        cached = _ARTIFACT_CACHE.get(cache_key)
        if cached is not None and cached[0] == file_fp:
            return dict(cached[1])
    manifest = {"name": resolved.name, "sha256": sha256_file(resolved)}
    with _ARTIFACT_CACHE_LOCK:
        _ARTIFACT_CACHE[cache_key] = (file_fp, manifest)
    return dict(manifest)


@lru_cache(maxsize=1)
def get_renderer_sha256() -> str:
    """Return SHA-256 of the shipped SVG articulatory renderer."""
    if not RENDERER_PATH.is_file():
        return "unavailable"
    return sha256_file(RENDERER_PATH)


def get_app_version() -> str:
    """Return packaged Speech Guider application version."""
    return os.getenv("SPEECH_GUIDER_VERSION", "").strip() or APP_VERSION


@lru_cache(maxsize=1)
def get_app_commit() -> str:
    """Return short git commit or SPEECH_GUIDER_COMMIT override."""
    configured = os.getenv("SPEECH_GUIDER_COMMIT", "").strip()
    if configured:
        return configured
    # Never invoke macOS /usr/bin/git shim in frozen builds or non-git trees (triggers CLT prompt).
    if getattr(sys, "frozen", False) or not (PROJECT_ROOT / ".git").exists():
        return "unknown"
    try:
        proc = run_command(
            ["git", "-C", str(PROJECT_ROOT), "rev-parse", "--short", "HEAD"],
            timeout=2,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return "unknown"


def allocate_stream_id(view: str, side: str) -> str:
    """Allocate a filesystem-safe parity stream ID for one (view, side) pass."""
    v = _SAFE_SLUG_RE.sub("-", view.strip().lower()).strip("-") or "app"
    s = _SAFE_SLUG_RE.sub("-", side.strip().lower()).strip("-") or "student"
    prefix = f"{v[:24]}-{s[:24]}".strip("-")
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def build_packet_index(num_hops: int, pcm_len: int) -> list[dict[str, Any]]:
    """Build ordered R6 packet_index entries matching the 19,200/1,600/320 contract."""
    packets: list[dict[str, Any]] = []
    for hop in range(num_hops):
        received = (hop + 2) * 1600
        left = received - 19200
        centers = [(hop * 5 + j) * 320 + 160 for j in range(5)]
        packets.append(
            {
                "packet_index": hop,
                "window_start_sample": left,
                "received_samples": received,
                "pad_left": max(0, -left),
                "pad_right": max(0, received - pcm_len),
                "center_samples": centers,
                "valid": [center < pcm_len for center in centers],
            }
        )
    return packets


def json_bytes(value: Any) -> bytes:
    """Serialize JSON cleanly without NaN/Inf."""
    return (json.dumps(value, indent=2, allow_nan=False) + "\n").encode("utf-8")


def npy_bytes(value: np.ndarray) -> bytes:
    """Serialize a NumPy array without pickle."""
    out = BytesIO()
    np.save(out, value, allow_pickle=False)
    return out.getvalue()


def _f32_array(name: str, value: np.ndarray, shape: tuple[int | None, ...]) -> np.ndarray:
    arr = np.asarray(value)
    if arr.dtype != np.float32 or arr.ndim != len(shape) or not np.isfinite(arr).all():
        raise ValueError(f"{name} must be finite float32 with shape {shape}")
    for limit, size in zip(shape, arr.shape, strict=True):
        if limit is not None and size != limit:
            raise ValueError(f"{name} must have shape {shape}")
    return arr


def _as_sample_index(value: Any, minimum: int = 0) -> int:
    if type(value) is not int or value < minimum:
        raise ValueError("Invalid audio sample index")
    return value


def _validate_decoder_stream(
    *,
    stream_id: str,
    build: dict[str, Any],
    input_pcm: np.ndarray,
    raw_windows: np.ndarray,
    committed_11ch: np.ndarray,
    packets: list[dict[str, Any]],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, Any]]:
    """Validate one R6 parity capture stream and return typed arrays + build metadata."""
    if not STREAM_ID_RE.fullmatch(stream_id):
        raise ValueError("stream_id must be a short filesystem-safe identifier")
    pcm = _f32_array("input_pcm", input_pcm, (None,))
    windows = _f32_array("raw_windows", raw_windows, (None, 19200))
    outputs = _f32_array("committed_11ch", committed_11ch, (len(windows), 5, 11))
    if len(pcm) == 0 or len(windows) == 0 or len(packets) != len(windows):
        raise ValueError("Need PCM and one packet index entry per captured hop")
    last_packet = -1
    for packet in packets:
        index = _as_sample_index(packet["packet_index"])
        if index <= last_packet:
            raise ValueError("Packet indices must be unique and increasing within the stream")
        last_packet = index
        _as_sample_index(packet["window_start_sample"], -19200)
        _as_sample_index(packet["received_samples"])
        padding_left = _as_sample_index(packet["pad_left"])
        padding_right = _as_sample_index(packet["pad_right"])
        if padding_left + padding_right > 19200:
            raise ValueError("Padding exceeds the R6 model window")
        centers = packet["center_samples"]
        valid = packet["valid"]
        expected_centers = [(index * 5 + j) * 320 + 160 for j in range(5)]
        if (
            len(centers) != 5
            or len(valid) != 5
            or not all(type(x) is bool for x in valid)
            or not all(type(x) is int and x >= 0 for x in centers)
            or centers != expected_centers
            or valid != [x < len(pcm) for x in centers]
        ):
            raise ValueError("Each packet needs five ordered R6 centers and their valid-tail mask")

    metadata = {
        **build,
        "schema": PARITY_SCHEMA,
        "stream_id": stream_id,
        "sample_rate_hz": 16000,
        "frame_rate_hz": 50,
        "channels": list(PARITY_CHANNELS_11),
    }
    return pcm, windows, outputs, metadata


def decoder_attachments(
    *,
    stream_id: str,
    build: dict[str, Any],
    input_pcm: np.ndarray,
    raw_windows: np.ndarray,
    committed_11ch: np.ndarray,
    packets: list[dict[str, Any]],
) -> dict[str, bytes]:
    """Validate and serialize one parity capture stream into archive-relative byte files."""
    pcm, windows, outputs, metadata = _validate_decoder_stream(
        stream_id=stream_id,
        build=build,
        input_pcm=input_pcm,
        raw_windows=raw_windows,
        committed_11ch=committed_11ch,
        packets=packets,
    )
    prefix = f"r6_parity/{stream_id}"
    return {
        f"{prefix}/build.json": json_bytes(metadata),
        f"{prefix}/input_pcm.npy": npy_bytes(pcm),
        f"{prefix}/raw_windows.npy": npy_bytes(windows),
        f"{prefix}/committed_11ch.npy": npy_bytes(outputs),
        f"{prefix}/packet_index.json": json_bytes(packets),
    }


def write_decoder_attachments(
    packet_dir: Path,
    *,
    stream_id: str,
    build: dict[str, Any],
    input_pcm: np.ndarray,
    raw_windows: np.ndarray,
    committed_11ch: np.ndarray,
    packets: list[dict[str, Any]],
) -> list[str]:
    """Validate and write one parity capture stream directly to disk without NPY RAM copies."""
    pcm, windows, outputs, metadata = _validate_decoder_stream(
        stream_id=stream_id,
        build=build,
        input_pcm=input_pcm,
        raw_windows=raw_windows,
        committed_11ch=committed_11ch,
        packets=packets,
    )
    prefix = f"r6_parity/{stream_id}"
    stream_dir = packet_dir / prefix
    stream_dir.mkdir(parents=True, exist_ok=True)
    (stream_dir / "build.json").write_bytes(json_bytes(metadata))
    np.save(stream_dir / "input_pcm.npy", pcm, allow_pickle=False)
    np.save(stream_dir / "raw_windows.npy", windows, allow_pickle=False)
    np.save(stream_dir / "committed_11ch.npy", outputs, allow_pickle=False)
    (stream_dir / "packet_index.json").write_bytes(json_bytes(packets))
    return [
        f"{prefix}/build.json",
        f"{prefix}/input_pcm.npy",
        f"{prefix}/raw_windows.npy",
        f"{prefix}/committed_11ch.npy",
        f"{prefix}/packet_index.json",
    ]


def validate_display_trace_text(raw_text: str, expected_stream_id: str) -> bytes:
    """Validate browser display_frames.json payload and return normalized UTF-8 bytes."""
    trace = json.loads(raw_text)
    if not isinstance(trace, dict):
        raise ValueError("Display trace must be a JSON object")
    if trace.get("schema") != PARITY_SCHEMA or trace.get("stream_id") != expected_stream_id:
        raise ValueError("Display attachment must match the decoder stream")
    frames = trace.get("frames")
    if not isinstance(frames, list):
        raise ValueError("Display trace frames must be a list")
    for entry in frames:
        if not isinstance(entry, dict):
            raise ValueError("Display trace frame entry must be an object")
        selection = entry.get("selection")
        if not isinstance(selection, dict):
            raise ValueError("Display trace frame missing selection")
        left = selection.get("left_center_sample")
        right = selection.get("right_center_sample")
        alpha = selection.get("alpha")
        if (
            isinstance(left, bool)
            or not isinstance(left, int)
            or isinstance(right, bool)
            or not isinstance(right, int)
            or left < 0
            or left > right
            or isinstance(alpha, bool)
            or not isinstance(alpha, int | float)
            or not np.isfinite(alpha)
            or alpha < 0
            or alpha > 1
        ):
            raise ValueError("Invalid display trace selection")
        values = entry.get("svg_input_9ch")
        if (
            not isinstance(values, list)
            or len(values) != 9
            or any(
                isinstance(v, bool) or not isinstance(v, int | float) or not np.isfinite(v)
                for v in values
            )
        ):
            raise ValueError("Expected nine finite SVG input values per display frame")
    return json_bytes(trace)


def compute_audio_quality_telemetry(pcm: np.ndarray, sample_rate: int = 16000) -> dict[str, Any]:
    """Compute zero-PCC audio quality diagnostics (clipping, RMS, NR noise floor)."""
    arr = np.asarray(pcm, dtype=np.float32).reshape(-1)
    num_samples = int(arr.size)
    if num_samples == 0 or sample_rate <= 0:
        return {
            "duration_s": 0.0,
            "num_samples": 0,
            "sample_rate_hz": int(sample_rate),
            "peak_abs": 0.0,
            "clipped_samples": 0,
            "clipping_detected": False,
            "rms_dbfs": -120.0,
            "noise_floor_p10_dbfs": -120.0,
            "near_zero_frame_fraction": 1.0,
        }

    abs_arr = np.abs(arr)
    peak_abs = float(np.max(abs_arr))
    clipped_samples = int(np.sum(abs_arr >= 0.999))
    rms = float(np.sqrt(np.mean(np.square(arr, dtype=np.float64))))
    rms_dbfs = float(max(-120.0, 20.0 * np.log10(max(rms, 1e-6))))

    frame_len = max(1, int(round(0.02 * sample_rate)))
    trimmed_len = (num_samples // frame_len) * frame_len
    if trimmed_len > 0:
        frames = arr[:trimmed_len].reshape(-1, frame_len)
        frame_rms = np.sqrt(np.mean(np.square(frames, dtype=np.float64), axis=1))
        frame_dbfs = np.maximum(-120.0, 20.0 * np.log10(np.maximum(frame_rms, 1e-6)))
        noise_floor_p10_dbfs = float(np.percentile(frame_dbfs, 10))
        near_zero_frame_fraction = float(np.mean(frame_dbfs < -70.0))
    else:
        noise_floor_p10_dbfs = rms_dbfs
        near_zero_frame_fraction = 1.0 if rms_dbfs < -70.0 else 0.0

    return {
        "duration_s": round(num_samples / float(sample_rate), 4),
        "num_samples": num_samples,
        "sample_rate_hz": int(sample_rate),
        "peak_abs": round(peak_abs, 6),
        "clipped_samples": clipped_samples,
        "clipping_detected": clipped_samples > 0,
        "rms_dbfs": round(rms_dbfs, 2),
        "noise_floor_p10_dbfs": round(noise_floor_p10_dbfs, 2),
        "near_zero_frame_fraction": round(near_zero_frame_fraction, 4),
    }


@dataclass
class ParityCaptureRecord:
    """In-memory parity capture for the active recording in a view/side slot."""

    stream_id: str
    view: str
    side: str
    build: dict[str, Any]
    input_pcm: np.ndarray
    raw_windows: np.ndarray
    committed_11ch: np.ndarray
    packets: list[dict[str, Any]]
    created_at_utc: str = field(default_factory=lambda: datetime.now(UTC).isoformat())


class ParityTraceStore:
    """Bounded ephemeral store keeping only active parity streams per (view, side)."""

    def __init__(self, max_streams: int = 4) -> None:
        self._max_streams = max(1, max_streams)
        self._lock = RLock()
        self._records: dict[str, ParityCaptureRecord] = {}
        self._latest_by_slot: dict[tuple[str, str], str] = {}

    def put(self, record: ParityCaptureRecord) -> None:
        slot = (record.view.lower(), record.side.lower())
        with self._lock:
            previous_id = self._latest_by_slot.get(slot)
            if previous_id is not None and previous_id != record.stream_id:
                self._records.pop(previous_id, None)
            self._records[record.stream_id] = record
            self._latest_by_slot[slot] = record.stream_id
            while len(self._records) > self._max_streams:
                oldest_id = next(iter(self._records))
                self._records.pop(oldest_id, None)
                for k, v in list(self._latest_by_slot.items()):
                    if v == oldest_id:
                        del self._latest_by_slot[k]

    def get(self, stream_id: str) -> ParityCaptureRecord | None:
        with self._lock:
            return self._records.get(stream_id)

    def latest(self, view: str, side: str) -> ParityCaptureRecord | None:
        slot = (view.lower(), side.lower())
        with self._lock:
            stream_id = self._latest_by_slot.get(slot)
            return self._records.get(stream_id) if stream_id else None

    def clear(self, view: str | None = None, side: str | None = None) -> int:
        with self._lock:
            if view is None and side is None:
                count = len(self._records)
                self._records.clear()
                self._latest_by_slot.clear()
                return count
            removed = 0
            for slot, stream_id in list(self._latest_by_slot.items()):
                if (view is None or slot[0] == view.lower()) and (
                    side is None or slot[1] == side.lower()
                ):
                    del self._latest_by_slot[slot]
                    if self._records.pop(stream_id, None) is not None:
                        removed += 1
            return removed

    def register_capture(
        self,
        *,
        view: str,
        side: str,
        parity_capture: dict[str, Any],
        audio_sha256: str,
        preprocessing: dict[str, Any],
        display: dict[str, Any],
    ) -> tuple[str, dict[str, Any]]:
        """Allocate a stream ID, persist a capture record, and return `(stream_id, summary)`."""
        stream_id = allocate_stream_id(view, side)
        packets = parity_capture["packets"]
        build_meta: dict[str, Any] = {
            "app_version": get_app_version(),
            "app_commit": get_app_commit(),
            "renderer_sha256": get_renderer_sha256(),
            "view": view,
            "side": side,
            "audio_sha256": audio_sha256,
            "trunk_sha256": parity_capture.get("trunk_sha256"),
            "runtime": parity_capture["runtime"],
            "preprocessing": preprocessing,
            "display": display,
        }
        self.put(
            ParityCaptureRecord(
                stream_id=stream_id,
                view=view,
                side=side,
                build=build_meta,
                input_pcm=parity_capture["input_pcm"],
                raw_windows=parity_capture["raw_windows"],
                committed_11ch=parity_capture["committed_11ch"],
                packets=packets,
            )
        )
        summary = {
            "stream_id": stream_id,
            "view": view,
            "side": side,
            "hops": len(packets),
            "valid_frames": sum(sum(1 for v in p["valid"] if v) for p in packets),
        }
        return stream_id, summary

    def clear_all(self) -> int:
        return self.clear()


parity_trace_store = ParityTraceStore()
