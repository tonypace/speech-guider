"""R6 Apple Silicon parity trace capture, validation, and audio-quality telemetry."""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
import sys
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from threading import RLock
from typing import Any

import numpy as np

from app.services.parity_serialization import (
    PARITY_CHANNELS_11,
    PARITY_SCHEMA,
    STREAM_ID_RE,
    SVG_CHANNELS_9,
    compute_audio_quality_telemetry,
    decoder_attachments,
    json_bytes,
    npy_bytes,
    validate_display_trace_text,
    write_decoder_attachments,
)
from app.version import APP_VERSION
from src.services.commands import run_command

__all__ = [
    "PARITY_CHANNELS_11",
    "PARITY_SCHEMA",
    "STREAM_ID_RE",
    "SVG_CHANNELS_9",
    "compute_audio_quality_telemetry",
    "decoder_attachments",
    "json_bytes",
    "npy_bytes",
    "validate_display_trace_text",
    "write_decoder_attachments",
]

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
