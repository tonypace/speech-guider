"""Text-to-speech service for generating reference audio from text.

Uses omnivoice.cpp as the default provider via CLI subprocess.
Includes audio downsampling and compression for efficient storage and playback.

Required env vars:
    OMNIVOICE_TTS_PATH    Path to omnivoice-tts binary
    OMNIVOICE_MODEL_PATH  Path to quantized GGUF model
    OMNIVOICE_CODEC_PATH  Path to tokenizer codec GGUF
    OMNIVOICE_LANGUAGE    Language for synthesis (e.g. "English")
"""

import io
import os
import re
import subprocess
import tempfile
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import numpy as np

from src.services.commands import run_command
from src.services.desktop_assets import asset_override

DEFAULT_OMNIVOICE_INSTRUCT = "female, young adult, moderate pitch, american accent"
DEFAULT_OMNIVOICE_SEED = 42
DEFAULT_OMNIVOICE_TARGET_WPM = 130.0
_OMNIVOICE_TRIM_COMPENSATION = 0.85  # OmniVoice post-proc trims ~15% silence
_INTER_CHUNK_PAUSE_SECONDS = 0.22


def split_tts_chunks(text: str, max_words: int = 26) -> list[str]:
    """Split text into sentence-sized chunks so each gets an accurate --duration budget."""
    normalized = " ".join(text.strip().split())
    if not normalized:
        return []

    raw_sentences = [
        part.strip()
        for part in re.split(r'(?<=[.!?])\s+|(?<=[.!?]["”\'])\s+', normalized)
        if part.strip()
    ]
    if len(raw_sentences) <= 1:
        raw_sentences = [normalized]

    merged: list[str] = []
    for part in raw_sentences:
        if merged and (len(part.split()) < 4 or len(merged[-1].split()) < 4):
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)

    chunks: list[str] = []
    for chunk in merged:
        if len(chunk.split()) <= max_words:
            chunks.append(chunk)
            continue
        clauses = [c.strip() for c in re.split(r"(?<=[,;:])\s+", chunk) if c.strip()]
        buf = ""
        for clause in clauses:
            candidate = f"{buf} {clause}".strip() if buf else clause
            if buf and len(candidate.split()) > max_words:
                chunks.append(buf)
                buf = clause
            else:
                buf = candidate
        if buf:
            chunks.append(buf)
    return [c for c in chunks if c]


def estimate_target_duration(text: str, target_wpm: float = DEFAULT_OMNIVOICE_TARGET_WPM) -> float:
    """Estimate OmniVoice --duration (seconds) needed to land near target_wpm after trimming."""
    words = text.split()
    non_space_chars = len(re.sub(r"\s+", "", text))
    effective_words = max(float(len(words)), non_space_chars / 5.0)
    pause_bonus = 0.16 * len(re.findall(r"[,;:]", text)) + 0.24 * max(
        0, len(re.findall(r"[.!?]", text)) - 1
    )
    request_wpm = max(40.0, float(target_wpm) * _OMNIVOICE_TRIM_COMPENSATION)
    seconds = effective_words / (request_wpm / 60.0) + pause_bonus
    return round(max(0.9, min(18.0, seconds)), 2)


@dataclass
class ReferenceAudio:
    """Reference audio artifact with compressed audio data."""

    audio_bytes: bytes
    sample_rate: int
    duration_seconds: float
    format: str


def _require_file(path: str | None, env_name: str, label: str) -> str:
    """Validate and return a path from env/config.

    Raises ValueError if missing, FileNotFoundError if missing on disk.
    """
    if not path:
        raise ValueError(
            f"OmniVoiceTTSProvider missing required config: {env_name}. "
            f"Set the {env_name} environment variable."
        )
    if not os.path.isfile(path):
        raise FileNotFoundError(
            f"{label} not found at: {path}. Set {env_name} to the correct path."
        )
    return path


def file_identity(path: str | Path) -> tuple[str, int, int]:
    """Cheap local asset revision; do not hash multi-gigabyte weights per request."""
    resolved = Path(path).expanduser().resolve()
    info = resolved.stat()
    return str(resolved), info.st_size, info.st_mtime_ns


def _compress_ogg(audio_data: np.ndarray, sample_rate: int) -> bytes:
    """Convert float32 samples to int16 OGG Vorbis bytes."""
    import soundfile as sf

    audio_int16 = (np.clip(audio_data, -1.0, 1.0) * 32767).astype(np.int16)
    buffer = io.BytesIO()
    sf.write(buffer, audio_int16, sample_rate, format="OGG", subtype="VORBIS")
    return buffer.getvalue()


class TTSProvider(ABC):
    """Abstract base class for text-to-speech providers."""

    def cache_identity(self) -> dict[str, Any]:
        """Custom providers should include every setting that affects synthesis."""
        return {"implementation": f"{type(self).__module__}.{type(self).__qualname__}"}

    @abstractmethod
    def synthesize(self, text: str, output_sample_rate: int = 8000) -> ReferenceAudio:
        pass


class OmniVoiceTTSProvider(TTSProvider):
    """omnivoice.cpp based TTS provider via CLI subprocess.

    All config sourced from environment variables.
    """

    def __init__(
        self,
        tts_path: Optional[str] = None,
        model_path: Optional[str] = None,
        codec_path: Optional[str] = None,
        language: Optional[str] = None,
        instruct: Optional[str] = None,
        seed: Optional[int] = None,
        target_wpm: Optional[float] = None,
    ) -> None:
        self.tts_path = _require_file(
            tts_path or asset_override("OMNIVOICE_TTS_PATH", "omnivoice/omnivoice-tts"),
            "OMNIVOICE_TTS_PATH",
            "omnivoice-tts binary",
        )
        self.model_path = _require_file(
            model_path
            or asset_override("OMNIVOICE_MODEL_PATH", "omnivoice/models/omnivoice-base-Q8_0.gguf"),
            "OMNIVOICE_MODEL_PATH",
            "omnivoice model",
        )
        self.codec_path = _require_file(
            codec_path
            or asset_override(
                "OMNIVOICE_CODEC_PATH", "omnivoice/models/omnivoice-tokenizer-F32.gguf"
            ),
            "OMNIVOICE_CODEC_PATH",
            "omnivoice codec",
        )
        self.language = language or os.environ.get("OMNIVOICE_LANGUAGE", "English")
        self.instruct = (
            instruct
            if instruct is not None
            else os.environ.get("OMNIVOICE_INSTRUCT", DEFAULT_OMNIVOICE_INSTRUCT)
        )
        self.seed = (
            seed
            if seed is not None
            else int(os.environ.get("OMNIVOICE_SEED", str(DEFAULT_OMNIVOICE_SEED)))
        )
        self.target_wpm = (
            target_wpm
            if target_wpm is not None
            else float(os.environ.get("OMNIVOICE_TARGET_WPM", str(DEFAULT_OMNIVOICE_TARGET_WPM)))
        )

    def cache_identity(self) -> dict[str, Any]:
        identity = super().cache_identity()
        identity.update(
            {
                "language": self.language,
                "instruct": self.instruct,
                "seed": self.seed,
                "target_wpm": self.target_wpm,
                "binary": file_identity(self.tts_path),
                "model": file_identity(self.model_path),
                "codec": file_identity(self.codec_path),
            }
        )
        return identity

    def _build_command(
        self,
        chunk_text: str,
        out_wav: str,
        *,
        ref_wav: str | None = None,
        ref_text_path: str | None = None,
    ) -> list[str]:
        cmd = [
            self.tts_path,
            "--model",
            self.model_path,
            "--codec",
            self.codec_path,
            "--lang",
            self.language,
        ]
        if ref_wav and ref_text_path:
            cmd.extend(["--ref-wav", ref_wav, "--ref-text", ref_text_path])
        elif self.instruct.strip():
            cmd.extend(["--instruct", self.instruct.strip()])
        if self.seed >= 0:
            cmd.extend(["--seed", str(self.seed)])
        if self.target_wpm > 0:
            cmd.extend(
                ["--duration", f"{estimate_target_duration(chunk_text, self.target_wpm):.2f}"]
            )
        cmd.extend(["-o", out_wav])
        return cmd

    def _synthesize_chunk(
        self,
        chunk_text: str,
        out_wav: str,
        *,
        ref_wav: str | None = None,
        ref_text_path: str | None = None,
        timeout_seconds: float = 120.0,
        cancel_event: threading.Event | None = None,
    ) -> None:
        kwargs: dict[str, Any] = {"input": chunk_text, "timeout": timeout_seconds}
        if cancel_event is not None:
            kwargs["cancel_event"] = cancel_event
        try:
            result = run_command(
                self._build_command(
                    chunk_text, out_wav, ref_wav=ref_wav, ref_text_path=ref_text_path
                ),
                **kwargs,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"omnivoice-tts timed out after {int(timeout_seconds)}s") from exc
        if result.returncode != 0:
            raise RuntimeError(f"omnivoice-tts failed (exit {result.returncode}): {result.stderr}")

    def synthesize(
        self,
        text: str,
        output_sample_rate: int = 8000,
        *,
        cancel_event: threading.Event | None = None,
        total_timeout_seconds: float | None = None,
    ) -> ReferenceAudio:
        import soundfile as sf  # type: ignore[import-untyped]

        from src.audio.processor import resample_audio, to_mono_float32

        chunks = split_tts_chunks(text)
        if not chunks:
            raise ValueError("Text cannot be empty")
        total_budget = (
            total_timeout_seconds
            if total_timeout_seconds is not None
            else float(os.environ.get("OMNIVOICE_TOTAL_TIMEOUT", "180.0"))
        )
        deadline = time.monotonic() + max(1.0, total_budget)

        if len(chunks) == 1:
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as wav:
                wav_path = wav.name
            try:
                if cancel_event is not None and cancel_event.is_set():
                    raise InterruptedError("Synthesis cancelled")
                chunk_timeout = min(120.0, max(1.0, deadline - time.monotonic()))
                self._synthesize_chunk(
                    chunks[0],
                    wav_path,
                    timeout_seconds=chunk_timeout,
                    cancel_event=cancel_event,
                )
                audio_data, orig_rate = sf.read(wav_path, dtype="float32")
                audio_data = resample_audio(
                    to_mono_float32(audio_data), orig_rate, output_sample_rate
                )
            finally:
                Path(wav_path).unlink(missing_ok=True)
        else:
            with tempfile.TemporaryDirectory(prefix="omnivoice-chunks-") as tmp_dir:
                tmp_root = Path(tmp_dir)
                ref_wav_path = str(tmp_root / "chunk_0.wav")
                ref_txt_path = str(tmp_root / "chunk_0.txt")
                Path(ref_txt_path).write_text(chunks[0], encoding="utf-8")

                segments: list[np.ndarray] = []
                base_rate: int | None = None
                for idx, chunk_text in enumerate(chunks):
                    if cancel_event is not None and cancel_event.is_set():
                        raise InterruptedError("Synthesis cancelled")
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise RuntimeError(
                            f"omnivoice-tts exceeded total synthesis budget of {int(total_budget)}s"
                        )
                    out_path = ref_wav_path if idx == 0 else str(tmp_root / f"chunk_{idx}.wav")
                    self._synthesize_chunk(
                        chunk_text,
                        out_path,
                        ref_wav=ref_wav_path if idx > 0 else None,
                        ref_text_path=ref_txt_path if idx > 0 else None,
                        timeout_seconds=min(120.0, max(1.0, remaining)),
                        cancel_event=cancel_event,
                    )
                    chunk_audio, chunk_rate = sf.read(out_path, dtype="float32")
                    mono_chunk = to_mono_float32(chunk_audio)
                    if base_rate is None:
                        base_rate = chunk_rate
                    elif chunk_rate != base_rate:
                        mono_chunk = resample_audio(mono_chunk, chunk_rate, base_rate)
                    if idx > 0 and _INTER_CHUNK_PAUSE_SECONDS > 0:
                        segments.append(
                            np.zeros(int(_INTER_CHUNK_PAUSE_SECONDS * base_rate), dtype=np.float32)
                        )
                    segments.append(mono_chunk)

                assert base_rate is not None
                merged = np.concatenate(segments) if segments else np.zeros(0, dtype=np.float32)
                audio_data = resample_audio(merged, base_rate, output_sample_rate)

        duration = len(audio_data) / output_sample_rate
        if len(audio_data) == 0 or duration < 0.05:
            raise ValueError("Reference audio was too short; enter a longer word or phrase.")
        compressed = _compress_ogg(audio_data, output_sample_rate)

        return ReferenceAudio(
            audio_bytes=compressed,
            sample_rate=output_sample_rate,
            duration_seconds=duration,
            format="ogg",
        )

    def synthesize_cued(
        self,
        chunks: list[str],
        pause_before_seconds: list[float],
        output_sample_rate: int,
        *,
        cancel_event: threading.Event | None = None,
        total_timeout_seconds: float | None = None,
        trim_edges: bool = False,
        trailing_pause_seconds: float = 0.0,
    ) -> tuple[np.ndarray, list[tuple[int, int]]]:
        """Keep one voice across chunks and return their exact sample spans."""
        import soundfile as sf  # type: ignore[import-untyped]

        from src.audio.processor import resample_audio, to_mono_float32

        if not chunks or len(chunks) != len(pause_before_seconds):
            raise ValueError("Provide a pause for every synthesis chunk.")
        if trailing_pause_seconds < 0 or any(p < 0 for p in pause_before_seconds):
            raise ValueError("Pause durations must be non-negative.")
        budget = (
            total_timeout_seconds
            if total_timeout_seconds is not None
            else float(os.environ.get("OMNIVOICE_TOTAL_TIMEOUT", "180.0"))
        )
        deadline = time.monotonic() + max(1.0, budget)
        segments: list[np.ndarray] = []
        spans: list[tuple[int, int]] = []
        cursor = 0
        with tempfile.TemporaryDirectory(prefix="omnivoice-chunks-") as tmp_dir:
            root = Path(tmp_dir)
            first_wav, first_text = str(root / "chunk_0.wav"), root / "chunk_0.txt"
            first_text.write_text(chunks[0], encoding="utf-8")
            for idx, chunk in enumerate(chunks):
                if cancel_event is not None and cancel_event.is_set():
                    raise InterruptedError("Synthesis cancelled")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise RuntimeError(
                        f"omnivoice-tts exceeded total synthesis budget of {int(budget)}s"
                    )
                out_wav = str(root / f"chunk_{idx}.wav")
                self._synthesize_chunk(
                    chunk,
                    out_wav,
                    ref_wav=first_wav if idx else None,
                    ref_text_path=str(first_text) if idx else None,
                    timeout_seconds=min(120.0, max(1.0, remaining)),
                    cancel_event=cancel_event,
                )
                samples, rate = sf.read(out_wav, dtype="float32")
                samples = resample_audio(to_mono_float32(samples), rate, output_sample_rate)
                if not len(samples):
                    raise ValueError(f"Generated phrase {idx + 1} is empty.")
                if trim_edges:
                    audible = np.flatnonzero(
                        np.abs(samples) > max(0.004, np.max(np.abs(samples)) * 0.025)
                    )
                    if len(audible):
                        pad = round(0.035 * output_sample_rate)
                        samples = samples[max(0, audible[0] - pad) : audible[-1] + 1 + pad]
                    else:
                        raise ValueError(f"Generated phrase {idx + 1} is silent.")
                gap = round(pause_before_seconds[idx] * output_sample_rate)
                if gap:
                    segments.append(np.zeros(gap, dtype=np.float32))
                cursor += gap
                spans.append((cursor, cursor + len(samples)))
                segments.append(samples)
                cursor += len(samples)
        tail_gap = round(trailing_pause_seconds * output_sample_rate)
        if tail_gap:
            segments.append(np.zeros(tail_gap, dtype=np.float32))
        return np.concatenate(segments), spans


class TTSProviderFactory:
    """Factory for creating TTS providers."""

    _providers: dict[str, type[TTSProvider]] = {
        "omnivoice": OmniVoiceTTSProvider,
    }

    @classmethod
    def create(cls, provider_name: str = "omnivoice", **kwargs: Any) -> TTSProvider:
        if provider_name not in cls._providers:
            raise ValueError(f"Unknown TTS provider: {provider_name}")
        return cls._providers[provider_name](**kwargs)
