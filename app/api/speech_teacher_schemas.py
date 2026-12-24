"""Pydantic schemas and audio limits for Speech Teacher endpoints."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, FiniteFloat, model_validator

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
