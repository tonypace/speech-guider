"""Comparison API endpoints for reference generation and student analysis."""

from __future__ import annotations

import base64
import io
import json
import logging
from collections import OrderedDict
from threading import Lock
from typing import TYPE_CHECKING, Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.settings import load_settings
from app.services.concurrency import run_blocking, run_inference
from app.services.parity_trace import parity_trace_store, sha256_bytes
from app.services.ssl_inference import run_ssl_prediction
from app.utils.audio import load_audio_tensor
from src.audio.reference_tts import ReferenceAudio, TTSProviderFactory
from src.models.ssl_common import DEFAULT_SSL_FEATURE_CONFIG, clear_torch_device_cache
from src.services.comparison_cache import ComparisonCache, ReferenceAsset, get_comparison_cache
from src.services.model_cache import get_forced_aligner, get_ssl_cache_identity, get_ssl_predictor
from src.services.prebaked_references import get_prebaked_reference

if TYPE_CHECKING:
    import torch

router = APIRouter()
logger = logging.getLogger(__name__)
REFERENCE_TEXT_LIMIT = 1000


class ReferenceAnimationRequest(BaseModel):
    """Request for reference animation generation."""

    target_text: str = Field(
        ..., min_length=1, max_length=REFERENCE_TEXT_LIMIT, description="Text to synthesize"
    )
    tts_provider: str = Field(default="omnivoice", description="TTS provider to use")
    include_alignment: bool = False
    capture_parity: bool | None = Field(
        default=None, description="Override automatic reference decoder capture"
    )
    view: Literal["Comparison", "Analysis"] = Field(
        default="Comparison", description="Originating view for parity stream attribution"
    )


class AnimationFrame(BaseModel):
    """Single frame of articulatory animation."""

    lip_aperture: float
    lip_protrusion: float
    tongue_tip_constriction_location: float
    tongue_tip_constriction_degree: float
    lateral_tongue_drop: float
    velic_aperture: float
    tongue_body_constriction_location: float
    tongue_body_constriction_degree: float
    glottal_aperture: float
    labiodental_retraction: float = 0.0
    sibilance: float = 0.0
    tongue_tip_pitch: float | None = None
    tongue_blade_constriction_location: float | None = None
    tongue_blade_constriction_degree: float | None = None


class ReferenceAnimationResponse(BaseModel):
    """Response with reference audio and animation frames."""

    audio_base64: str = Field(..., description="Base64-encoded compressed audio (OGG)")
    audio_sample_rate: int = Field(default=8000, description="Audio sample rate in Hz")
    audio_duration_seconds: float = Field(..., description="Audio duration")
    audio_format: str = Field(default="ogg", description="Audio format")
    frame_rate: int = Field(default=50, description="Animation frame rate")
    frames: list[AnimationFrame] = Field(..., description="Animation frames")
    frame_count: int = Field(..., description="Number of frames")
    cached: bool = Field(default=False, description="Whether result was cached")
    center_samples: list[int] | None = Field(
        default=None, description="50 Hz sample center index per frame"
    )
    reference_source: str | None = Field(
        default=None, description="Origin of reference audio/trajectory"
    )
    parity_stream_id: str | None = Field(
        default=None, description="Active R5 parity stream ID if captured"
    )
    parity_trace_summary: dict[str, Any] | None = Field(
        default=None, description="Summary of captured R5 parity stream"
    )
    parity_trace_unavailable_reason: str | None = Field(
        default=None, description="Reason R5 parity capture was unavailable when requested"
    )
    alignment: dict[str, Any] | None = None
    alignment_warning: str | None = None


_REF_ALIGN_CACHE_MAX = 16
_ref_align_cache: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()
_ref_align_lock = Lock()


def _align_reference(text: str, audio_bytes: bytes) -> dict[str, Any]:
    """Cache timings keyed by text + SHA-256 of the exact reference waveform."""
    import torch

    cache_key = (text, sha256_bytes(audio_bytes))
    with _ref_align_lock:
        cached = _ref_align_cache.get(cache_key)
        if cached is not None:
            _ref_align_cache.move_to_end(cache_key)
            return cached

    tensor, sample_rate = load_audio_tensor(io.BytesIO(audio_bytes), 16000)
    try:
        with torch.no_grad():
            result = get_forced_aligner().align_with_posteriors(
                tensor, text, sample_rate, allow_partial=False
            )
        payload: dict[str, Any] = {
            "total_duration": result.alignment.total_duration,
            "words": [
                {
                    "word": word.word,
                    "start_time": word.start_time,
                    "end_time": word.end_time,
                    "not_reached": bool(getattr(word, "not_reached", False)),
                    "syllables": [
                        {"start_time": syllable.start_time, "end_time": syllable.end_time}
                        for syllable in word.syllables
                    ],
                    "phonemes": [
                        {
                            "phoneme": phone.phoneme,
                            "start_time": phone.start_time,
                            "end_time": phone.end_time,
                        }
                        for phone in word.phonemes
                    ],
                }
                for word in result.alignment.words
            ],
        }
        with _ref_align_lock:
            _ref_align_cache[cache_key] = payload
            _ref_align_cache.move_to_end(cache_key)
            while len(_ref_align_cache) > _REF_ALIGN_CACHE_MAX:
                _ref_align_cache.popitem(last=False)
        return payload
    finally:
        del tensor


def _clear_align_reference_cache() -> None:
    with _ref_align_lock:
        _ref_align_cache.clear()


_align_reference.cache_clear = _clear_align_reference_cache  # type: ignore[attr-defined]


def _prepare_reference_audio_tensor(
    reference_audio: ReferenceAudio,
) -> torch.Tensor:
    """Decode compressed reference audio and prepare tensor for SSL predictor."""
    audio_tensor, _ = load_audio_tensor(
        io.BytesIO(reference_audio.audio_bytes), DEFAULT_SSL_FEATURE_CONFIG.sample_rate
    )
    return audio_tensor


def _generate_reference_asset(
    text: str,
    tts_provider: str = "omnivoice",
    cache: ComparisonCache | None = None,
    contact_enabled: bool = False,
    hinter_options: dict[str, Any] | None = None,
    capture_parity: bool = False,
    parity_out: dict[str, Any] | None = None,
) -> tuple[ReferenceAsset, bool]:
    """Generate reference audio and animation frames.

    Pipeline: text -> cache check -> TTS -> SSL predictor -> canonical frames
    """
    cache = cache or get_comparison_cache()
    provider = TTSProviderFactory.create(tts_provider)
    resolved_hints = hinter_options or {}
    namespace = json.dumps(
        {
            "version": 2,
            "provider_name": tts_provider,
            "tts": provider.cache_identity(),
            "ssl": get_ssl_cache_identity(contact_enabled, **resolved_hints),
            "audio_sample_rate": 8000,
        },
        sort_keys=True,
    )
    cached = cache.get(text, namespace=namespace)
    if cached:
        logger.info("Comparison cache hit for: '%s...'", text[:50])
        if capture_parity and parity_out is not None:
            parity_out["unavailable_reason"] = (
                "Served from cached reference (no live R5 decoder pass)."
            )
        return cached, True

    logger.info("Comparison cache miss, generating reference for: '%s...'", text[:50])

    reference_audio = provider.synthesize(text, output_sample_rate=8000)

    audio_tensor = _prepare_reference_audio_tensor(reference_audio)
    prediction = run_ssl_prediction(
        audio_tensor,
        DEFAULT_SSL_FEATURE_CONFIG.sample_rate,
        return_trajectory=True,
        contact_enabled=contact_enabled,
        hinter_options=resolved_hints,
        capture_parity=capture_parity,
        predictor_loader=get_ssl_predictor,
    )
    dev = prediction.get("device")
    if isinstance(dev, str):
        clear_torch_device_cache(dev)

    if capture_parity and parity_out is not None:
        parity_capture = prediction.get("parity_capture")
        if isinstance(parity_capture, dict):
            parity_out["capture"] = parity_capture
            parity_out["source_rate_hz"] = int(reference_audio.sample_rate)
            parity_out["audio_sha256"] = sha256_bytes(reference_audio.audio_bytes)
        else:
            model_ver = (prediction.get("metadata") or {}).get("model_version", "unknown")
            parity_out["unavailable_reason"] = f"Active articulatory model is {model_ver}, not R5."

    frames = prediction["frames"] or []

    asset = cache.put(
        text=text,
        audio_bytes=reference_audio.audio_bytes,
        audio_sample_rate=reference_audio.sample_rate,
        audio_duration=reference_audio.duration_seconds,
        audio_format=reference_audio.format,
        frame_rate=DEFAULT_SSL_FEATURE_CONFIG.frame_rate,
        frames=frames,
        namespace=namespace,
    )

    return asset, False


@router.post("/api/reference-animation", response_model=ReferenceAnimationResponse)
async def generate_reference_animation(
    request: ReferenceAnimationRequest,
) -> ReferenceAnimationResponse:
    """Generate reference audio and articulatory animation from text.

    Uses TTS to synthesize audio, then runs SSL AAI predictor to extract
    articulatory trajectory, converts to canonical frames, and returns
    both compressed audio and animation frames.

    Results are cached by text content.
    """
    if not request.target_text.strip():
        raise HTTPException(status_code=400, detail="Please enter reference text.")
    settings = await run_blocking(load_settings)
    capture_parity = request.capture_parity if request.capture_parity is not None else True
    if request.tts_provider == "omnivoice":
        prebaked = get_prebaked_reference(request.target_text)
        if prebaked and isinstance(prebaked.get("frames"), list):
            frames_list = [AnimationFrame(**frame) for frame in prebaked["frames"]]
            response = ReferenceAnimationResponse(
                audio_base64=str(prebaked["audio_base64"]),
                audio_sample_rate=int(prebaked.get("audio_sample_rate", 8000)),
                audio_duration_seconds=float(prebaked["audio_duration_seconds"]),
                audio_format=str(prebaked.get("audio_format", "ogg")),
                frame_rate=int(prebaked.get("frame_rate", 50)),
                frames=frames_list,
                frame_count=int(prebaked["frame_count"]),
                cached=True,
                center_samples=[idx * 320 + 160 for idx in range(len(frames_list))],
                reference_source="prebaked",
                parity_trace_unavailable_reason=(
                    "Served from prebaked reference (no live R5 decoder pass)."
                    if capture_parity
                    else None
                ),
            )
            if not request.include_alignment:
                return response
            try:
                alignment = await run_inference(
                    _align_reference, request.target_text, base64.b64decode(response.audio_base64)
                )
                return response.model_copy(update={"alignment": alignment})
            except HTTPException as exc:
                if exc.status_code == 503:
                    return response.model_copy(
                        update={
                            "alignment_warning": "Reference timing was deferred while another analysis is running."
                        }
                    )
                raise
            except (OSError, RuntimeError, ValueError) as exc:
                logger.warning("Reference timing unavailable: %s", exc)
                return response.model_copy(
                    update={
                        "alignment_warning": "Reference timing is unavailable. Try again after checking the local alignment models."
                    }
                )
    try:
        hinter_options = settings.hinter_options()
        parity_out: dict[str, Any] = {}

        def _generate_and_align() -> tuple[ReferenceAsset, bool, dict[str, Any] | None, str | None]:
            asset, cached_hit = _generate_reference_asset(
                text=request.target_text,
                tts_provider=request.tts_provider,
                contact_enabled=settings.contact_enabled,
                hinter_options=hinter_options,
                capture_parity=capture_parity,
                parity_out=parity_out,
            )
            alignment_data: dict[str, Any] | None = None
            alignment_warn: str | None = None
            if request.include_alignment:
                try:
                    alignment_data = _align_reference(request.target_text, asset.audio_bytes)
                except (OSError, RuntimeError, ValueError) as exc:
                    logger.warning("Reference timing unavailable: %s", exc)
                    alignment_warn = "Reference timing is unavailable. Try again after checking the local alignment models."
            return asset, cached_hit, alignment_data, alignment_warn

        asset, was_cached, alignment_data, alignment_warn = await run_inference(_generate_and_align)

        audio_b64 = base64.b64encode(asset.audio_bytes).decode("utf-8")

        animation_frames = [AnimationFrame(**frame) for frame in asset.frames]
        reference_source = "cached_tts" if was_cached else f"tts_{request.tts_provider}"

        parity_stream_id: str | None = None
        parity_trace_summary: dict[str, Any] | None = None
        parity_unavailable_reason: str | None = parity_out.get("unavailable_reason")
        if capture_parity and isinstance(parity_out.get("capture"), dict):
            parity_stream_id, parity_trace_summary = parity_trace_store.register_capture(
                view=request.view,
                side="reference",
                parity_capture=parity_out["capture"],
                audio_sha256=parity_out.get("audio_sha256", ""),
                preprocessing={
                    "source_rate_hz": parity_out.get("source_rate_hz", asset.audio_sample_rate),
                    "resampled_rate_hz": 16000,
                    "downmix": "mono_direct",
                    "per_window_normalization": False,
                    "trim_offset_samples": 0,
                },
                display={
                    "hint_model": None,
                    "playback_rate": 1.0,
                    "reference_source": reference_source,
                },
            )

        return ReferenceAnimationResponse(
            audio_base64=audio_b64,
            audio_sample_rate=asset.audio_sample_rate,
            audio_duration_seconds=asset.audio_duration,
            audio_format=asset.audio_format,
            frame_rate=asset.frame_rate,
            frames=animation_frames,
            frame_count=asset.frame_count,
            cached=was_cached,
            center_samples=[idx * 320 + 160 for idx in range(len(animation_frames))],
            reference_source=reference_source,
            parity_stream_id=parity_stream_id,
            parity_trace_summary=parity_trace_summary,
            parity_trace_unavailable_reason=parity_unavailable_reason,
            alignment=alignment_data,
            alignment_warning=alignment_warn,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Reference generation failed")
        raise HTTPException(
            status_code=500,
            detail="Failed to generate reference animation. Please check local model configuration.",
        ) from e
