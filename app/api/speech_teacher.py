"""Local rehearsal audio, cue generation, and teacher-directed phrase review."""

import asyncio
import io
import logging
import os
import shutil
import tempfile
import wave
from pathlib import Path
from threading import Event
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, FiniteFloat, ValidationError, model_validator

from app.services import state
from app.services.atomic_json import write_json_atomic
from app.services.concurrency import run_blocking, run_inference

router = APIRouter(prefix="/api/speech-teacher")
logger = logging.getLogger(__name__)
SAMPLE_RATE = 16000
MAX_SECONDS = 8 * 60
MAX_PCM_BYTES = MAX_SECONDS * 48000 * 2 + 65536
Phrase = Annotated[str, Field(min_length=1, max_length=200, pattern=r"\S")]


class Span(BaseModel):
    start: FiniteFloat = Field(ge=0, le=MAX_SECONDS)
    end: FiniteFloat = Field(gt=0, le=MAX_SECONDS)

    @model_validator(mode="after")
    def ordered(self) -> "Span":
        if self.end <= self.start:
            raise ValueError("End must follow start.")
        return self


class Generation(BaseModel):
    phrases: list[Phrase] = Field(min_length=1, max_length=100)
    pauses: list[Annotated[FiniteFloat, Field(ge=0, le=8)]] = Field(max_length=100)
    wpm: int = Field(default=105, ge=80, le=165)
    voice: str = Field(
        default="female, young adult, moderate pitch, american accent", max_length=160
    )

    @model_validator(mode="after")
    def one_pause_per_phrase(self) -> "Generation":
        if len(self.phrases) != len(self.pauses):
            raise ValueError("Set a pause after every phrase.")
        return self


class Mark(BaseModel):
    cue: int = Field(ge=0, lt=100)
    time: FiniteFloat = Field(ge=0, le=MAX_SECONDS)
    kind: Literal["Teacher", "Help", "Pause here", "Next line"]
    note: str = Field(default="", max_length=500)


class Candidate(BaseModel):
    word: str
    expected: str
    heard: str
    start: float
    end: float
    margin: float


class PhraseEvidence(BaseModel):
    model_seconds: float
    learner_seconds: float
    learner_pitch_change_st: float | None
    model_pitch_change_st: float | None
    learner_speech: Span | None = None
    alignment: str
    candidates: list[Candidate] = Field(default_factory=list)


class SavedMeasurement(BaseModel):
    clip: Span
    evidence: PhraseEvidence


class Rehearsal(BaseModel):
    title: str = Field(min_length=1, max_length=100, pattern=r"\S")
    source: Literal["Teacher", "Generated"]
    phrases: list[Phrase] = Field(min_length=1, max_length=100)
    cues: list[Span] = Field(min_length=1, max_length=100)
    endings: list[int] = Field(default_factory=list, max_length=100)
    learner: str = Field(default="", max_length=60)
    finish: Literal["guide", "complete", "partial", "assisted"] = "guide"
    marks: list[Mark] = Field(default_factory=list, max_length=1000)
    windows: dict[int, Span] = Field(default_factory=dict)
    measurements: dict[int, SavedMeasurement] = Field(default_factory=dict)
    assisted: list[Span] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_cues(self) -> "Rehearsal":
        if len(self.cues) != len(self.phrases):
            raise ValueError("Set timings for all phrases.")
        if any(b.start < a.end for a, b in zip(self.cues, self.cues[1:], strict=False)):
            raise ValueError("Phrase timings overlap or are out of order.")
        indices = [
            *self.endings,
            *self.windows,
            *self.measurements,
            *(mark.cue for mark in self.marks),
        ]
        if any(index < 0 or index >= len(self.cues) for index in indices):
            raise ValueError("Take refers to a missing phrase.")
        return self


class SavedRehearsal(Rehearsal):
    id: UUID


def _generate(request: Generation, stop: Event) -> tuple[bytes, str]:
    import soundfile as sf  # type: ignore[import-untyped]

    from src.audio.reference_tts import OmniVoiceTTSProvider

    voice = OmniVoiceTTSProvider(target_wpm=request.wpm, instruct=request.voice)
    samples, spans = voice.synthesize_cued(
        request.phrases,
        [0.0, *request.pauses[:-1]],
        SAMPLE_RATE,
        cancel_event=stop,
        trim_edges=True,
        total_timeout_seconds=max(180, len(request.phrases) * 30 + 90),
        trailing_pause_seconds=request.pauses[-1],
    )
    if not len(samples) or len(samples) > MAX_SECONDS * SAMPLE_RATE:
        raise ValueError("Generated audio is outside the rehearsal duration limit.")
    audio = io.BytesIO()
    sf.write(audio, samples, SAMPLE_RATE, format="WAV", subtype="PCM_16")
    cues = ",".join(f"{start}:{end}" for start, end in spans)
    return audio.getvalue(), cues


@router.post("/generate")
async def generate(spec: Generation, request: Request) -> Response:
    stop = Event()

    async def watch_disconnect() -> None:
        while not await request.is_disconnected():
            await asyncio.sleep(0.25)
        stop.set()

    watcher = asyncio.create_task(watch_disconnect())
    try:
        audio, cues = await run_inference(_generate, spec, stop)
    except HTTPException:
        raise
    except (FileNotFoundError, ValueError, RuntimeError, OSError) as exc:
        logger.warning("Speech Teacher generation failed: %s", exc)
        raise HTTPException(
            status_code=422,
            detail="Could not generate this guide. Check local OmniVoice assets or use a teacher reading.",
        ) from exc
    finally:
        stop.set()
        watcher.cancel()
    return Response(audio, media_type="audio/wav", headers={"X-Speech-Cues": cues})


def _pcm_seconds(data: bytes, max_seconds: float = MAX_SECONDS) -> float:
    try:
        with wave.open(io.BytesIO(data)) as audio:
            rate = audio.getframerate()
            frames = audio.getnframes()
            if audio.getsampwidth() != 2 or audio.getnchannels() != 1 or not 8000 <= rate <= 48000:
                raise ValueError("Use a mono PCM16 WAV.")
            if not 0 < frames <= max_seconds * rate or len(audio.readframes(frames)) != 2 * frames:
                raise ValueError("Recording is empty, too long or truncated.")
            return float(frames) / float(rate)
    except (wave.Error, EOFError) as exc:
        raise ValueError("Recording is not a valid WAV.") from exc


async def _read_audio(upload: UploadFile, limit: int = MAX_PCM_BYTES) -> bytes:
    try:
        data = await upload.read(limit + 1)
    finally:
        await upload.close()
    if len(data) > limit:
        raise HTTPException(413, "Recording exceeds the upload limit.")
    return data


def _root() -> Path:
    return state.data_file("speech-teacher")


def _validate_rehearsal_audio(item: Rehearsal, model: bytes, take: bytes | None) -> None:
    duration = _pcm_seconds(model)
    if item.cues[-1].end > duration + 0.001:
        raise ValueError("A phrase extends beyond the model audio.")
    if (item.finish == "guide") != (take is None):
        raise ValueError("A saved take requires learner audio.")
    if take is not None:
        take_duration = _pcm_seconds(take)
        ends = [
            *(span.end for span in item.windows.values()),
            *(s.end for s in item.assisted),
            *(measurement.clip.end for measurement in item.measurements.values()),
        ]
        if max([0.0, *ends, *(mark.time for mark in item.marks)]) > take_duration + 0.001:
            raise ValueError("Saved marks extend beyond the recording.")


def _write_bytes_atomic(path: Path, data: bytes) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def _save(item: Rehearsal, model: bytes, take: bytes | None) -> SavedRehearsal:
    _validate_rehearsal_audio(item, model, take)
    saved = SavedRehearsal(id=uuid4(), **item.model_dump())
    root = _root()
    with state.STATE_LOCK:
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix=".stage-", dir=root))
        try:
            (stage / "model.wav").write_bytes(model)
            if take is not None:
                (stage / "take.wav").write_bytes(take)
            write_json_atomic(stage / "record.json", saved.model_dump(mode="json"))
            os.replace(stage, root / str(saved.id))
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    return saved


def _update(
    item_id: UUID, item: Rehearsal, model: bytes | None, take: bytes | None
) -> SavedRehearsal:
    with state.STATE_LOCK:
        target = _root() / str(item_id)
        if not target.is_dir():
            raise HTTPException(404, "Saved rehearsal unavailable.")
        model_path = target / "model.wav"
        take_path = target / "take.wav"
        effective_model = model if model is not None else model_path.read_bytes()
        if item.finish == "guide":
            if take is not None:
                raise ValueError("A saved guide cannot include learner audio.")
            effective_take = None
        elif take is not None:
            effective_take = take
        elif take_path.is_file():
            effective_take = take_path.read_bytes()
        else:
            raise ValueError("A saved take requires learner audio.")
        _validate_rehearsal_audio(item, effective_model, effective_take)
        saved = SavedRehearsal(id=item_id, **item.model_dump())
        if model is not None:
            _write_bytes_atomic(model_path, model)
        if take is not None:
            _write_bytes_atomic(take_path, take)
        write_json_atomic(target / "record.json", saved.model_dump(mode="json"))
        if item.finish == "guide":
            take_path.unlink(missing_ok=True)
        return saved


@router.post("/library", status_code=201)
async def save(
    metadata: Annotated[str, Form()], model: UploadFile, take: UploadFile | None = None
) -> SavedRehearsal:
    try:
        item = Rehearsal.model_validate_json(metadata)
        model_bytes = await _read_audio(model)
        take_bytes = await _read_audio(take) if take is not None else None
        return await run_blocking(_save, item, model_bytes, take_bytes)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(422, "Check the cue timings and recording before saving.") from exc
    except OSError as exc:
        logger.exception("Could not save speech rehearsal")
        raise HTTPException(500, "Local save failed. The current rehearsal is still open.") from exc


@router.put("/library/{item_id}")
async def update(
    item_id: UUID,
    metadata: Annotated[str, Form()],
    model: UploadFile | None = None,
    take: UploadFile | None = None,
) -> SavedRehearsal:
    try:
        item = Rehearsal.model_validate_json(metadata)
        model_bytes = await _read_audio(model) if model is not None else None
        take_bytes = await _read_audio(take) if take is not None else None
        return await run_blocking(_update, item_id, item, model_bytes, take_bytes)
    except HTTPException:
        raise
    except (ValidationError, ValueError, FileNotFoundError) as exc:
        raise HTTPException(422, "Check the cue timings and recording before saving.") from exc
    except OSError as exc:
        logger.exception("Could not update speech rehearsal")
        raise HTTPException(500, "Local save failed. The current rehearsal is still open.") from exc


def _library() -> list[SavedRehearsal]:
    with state.STATE_LOCK:
        items = []
        for record in _root().glob("*/record.json"):
            if record.parent.name.startswith("."):
                continue
            try:
                item = SavedRehearsal.model_validate_json(record.read_bytes())
                if record.parent.name == str(item.id):
                    items.append((record.stat().st_mtime, item))
            except (OSError, ValidationError):
                logger.warning("Skipping unreadable speech rehearsal %s", record.parent.name)
        return [item for _, item in sorted(items, key=lambda entry: entry[0], reverse=True)]


@router.get("/library")
async def list_library() -> list[SavedRehearsal]:
    return await run_blocking(_library)


@router.get("/library/{item_id}/{audio}")
async def read_audio(item_id: UUID, audio: Literal["model", "take"]) -> FileResponse:
    path = _root() / str(item_id) / f"{audio}.wav"
    if not path.is_file():
        raise HTTPException(404, "Recording unavailable.")
    return FileResponse(path, media_type="audio/wav", headers={"Cache-Control": "no-store"})


def _delete(item_id: UUID) -> None:
    with state.STATE_LOCK:
        path = _root() / str(item_id)
        if not path.is_dir():
            raise HTTPException(404, "Saved rehearsal unavailable.")
        shutil.rmtree(path)


@router.delete("/library/{item_id}", status_code=204)
async def delete(item_id: UUID) -> Response:
    await run_blocking(_delete, item_id)
    return Response(status_code=204)


_WEAK_FUNCTION_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "can",
        "for",
        "have",
        "of",
        "or",
        "the",
        "to",
        "was",
        "you",
    }
)


def _measure_pitch_change(data: bytes) -> float | None:
    import numpy as np
    import parselmouth  # type: ignore[import-untyped]
    import soundfile as sf

    samples, rate = sf.read(io.BytesIO(data))
    if len(samples) < 0.3 * rate or np.mean(np.abs(samples) >= 0.98) > 0.003:
        return None
    values = (
        parselmouth.Sound(samples, sampling_frequency=rate).to_pitch().selected_array["frequency"]
    )
    valid = np.flatnonzero(np.isfinite(values) & (values > 0))
    if len(valid) < 12:
        return None
    span = int(valid[-1] - valid[0] + 1)
    size = max(2, span // 4)
    first = values[valid[valid < valid[0] + size]]
    last = values[valid[valid > valid[-1] - size]]
    if len(first) < 3 or len(last) < 3:
        return None
    for edge in (first, last):
        lower, upper = np.quantile(edge, [0.2, 0.8])
        if upper > lower * 1.75:
            return None
    return round(float(12 * np.log2(np.median(last) / np.median(first))), 1)


def _extract_candidates(flagged: list[dict[str, Any]]) -> list[Candidate]:
    import numpy as np

    candidates: list[Candidate] = []
    for item in flagged:
        word = str(item["word_context"])
        heard = str(item["predicted_phoneme"])
        if (
            word.lower().strip(".,!?") in _WEAK_FUNCTION_WORDS
            or "'" in word
            or "’" in word
            or heard == "<deleted>"
        ):
            continue
        start, end = float(item["start_time"]), float(item["end_time"])
        if end - start < 0.06:
            continue
        margin = item.get("margin", item.get("score"))
        if not isinstance(margin, float | int) or not np.isfinite(margin):
            continue
        candidates.append(
            Candidate(
                word=word,
                expected=item["target_phoneme"],
                heard=heard,
                start=start,
                end=end,
                margin=float(margin),
            )
        )
    return sorted(candidates, key=lambda row: row.margin)[:3]


def _alignment_is_reliable(result: Any, words: list[Any], log_probs: Any) -> bool:
    import numpy as np

    aligned = result.alignment.words
    phones = [phone for word in aligned for phone in word.phonemes]
    if len(aligned) != len(words) or not phones:
        return False
    if any(word.not_reached or not word.phonemes for word in aligned):
        return False
    supported = 0
    for phone in phones:
        target = result.ipa_to_id.get(phone.phoneme)
        first_frame = round(phone.start_time / result.frame_step_s)
        end_frame = max(first_frame + 1, round(phone.end_time / result.frame_step_s))
        # Check local acoustic support. Correct short phones can span just one CTC frame.
        if target is not None and np.any(log_probs[first_frame:end_frame, target] >= np.log(0.1)):
            supported += 1
    return supported >= 0.6 * len(phones)


def _measure(phrase: str, learner: bytes, model: bytes) -> PhraseEvidence:
    from app.utils.audio import load_audio_tensor
    from src.models.pronunciation_diagnostics import evaluate_pronunciation_diagnostics
    from src.services.model_cache import get_forced_aligner

    report = PhraseEvidence(
        model_seconds=round(_pcm_seconds(model, 30), 3),
        learner_seconds=round(_pcm_seconds(learner, 30), 3),
        learner_pitch_change_st=_measure_pitch_change(learner),
        model_pitch_change_st=_measure_pitch_change(model),
        alignment="Alignment was uncertain. Compare the two recordings by ear.",
    )
    audio, rate = load_audio_tensor(io.BytesIO(learner), SAMPLE_RATE)
    normalized_phrase = phrase.replace("’", "'")
    try:
        aligner = get_forced_aligner()
        if aligner.g2p is None:
            raise RuntimeError("Forced aligner G2P unavailable")
        words = aligner.g2p.text_to_words(normalized_phrase)
        log_probs = aligner.extract_log_probs(audio, rate)
        # Reject impossible paths before the aligner's proportional fallback.
        phone_count = sum(len(word.phonemes) for word in words)
        if not phone_count or log_probs.shape[0] < 2 * phone_count:
            return report
        result = aligner.align_from_log_probs(log_probs, normalized_phrase, audio.numel() / rate)
    except (FileNotFoundError, OSError, ValueError, RuntimeError) as exc:
        logger.info("Phrase alignment unavailable: %s", exc)
        report.alignment = "Local alignment unavailable. Pronunciation can be checked by listening."
        return report

    if not _alignment_is_reliable(result, words, log_probs):
        return report
    phones = [phone for word in result.alignment.words for phone in word.phonemes]
    if 0 <= phones[0].start_time < phones[-1].end_time <= MAX_SECONDS:
        report.learner_speech = Span(start=phones[0].start_time, end=phones[-1].end_time)
    _, flagged = evaluate_pronunciation_diagnostics(result)
    report.candidates = _extract_candidates(flagged)
    report.alignment = (
        "Check these listening candidates against the recording. Natural reductions may sound different."
        if report.candidates
        else "No pronunciation candidates in this clip. Listen to check phrasing and natural reductions."
    )
    return report


@router.post("/measure")
async def measure(
    phrase: Annotated[Phrase, Form()], learner: UploadFile, model: UploadFile
) -> PhraseEvidence:
    try:
        student_bytes = await _read_audio(learner, 30 * 48000 * 2 + 65536)
        model_bytes = await _read_audio(model, 30 * 48000 * 2 + 65536)
        return await run_inference(_measure, phrase, student_bytes, model_bytes)
    except ValueError as exc:
        raise HTTPException(422, "Choose two mono PCM clips of up to 30 seconds.") from exc
