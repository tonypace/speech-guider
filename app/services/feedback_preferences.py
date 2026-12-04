"""Persist classroom report selections and pseudonymous speaker attributes."""

import logging
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.services import state
from app.services.atomic_json import write_json_atomic

logger = logging.getLogger(__name__)
FinalFamily = Literal["td", "k", "s", "r"]
SoundFamily = Literal["th", "m", "r", "vowels"]
ContactFamily = Literal["k", "t", "b", "th"]
SpuriousFamily = Literal["s", "w", "r"]


class SpeakerAttributes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gender: Literal["", "male", "female"] = ""
    mask: bool = False
    shy: bool = False
    distant: bool = False
    l1: Literal["mandarin", "english", "other"] = "mandarin"


class ReportSelections(BaseModel):
    model_config = ConfigDict(extra="forbid")
    speaker_id: str = Field(default="spk_001", pattern=r"^spk_[0-9]{3,9}$")
    grade: Literal["", "G7", "G8", "G10", "G11"] = ""
    level: Literal["", "A", "B"] = ""
    chatty: bool = False
    speaker: SpeakerAttributes = Field(default_factory=SpeakerAttributes)
    judgment: Literal["", "weak", "strong"] = ""
    atonal: bool = False
    metronome: bool = False
    finals: list[FinalFamily] = Field(default_factory=list, max_length=4)
    sounds: list[SoundFamily] = Field(default_factory=list, max_length=4)
    fluency: list[Literal["hesitation", "pause", "repeat"]] = Field(
        default_factory=list, max_length=3
    )
    mic: Literal["wireless_nr", "wireless_raw", "device_builtin"] = "device_builtin"
    missed_contacts: list[ContactFamily] = Field(default_factory=list, max_length=4)
    spurious_contacts: list[SpuriousFamily] = Field(default_factory=list, max_length=3)
    lat_flutter: bool = False
    animation_other: bool = False
    animation_note: str = Field(default="", max_length=4000)
    not_for_training: bool = True

    @field_validator(
        "finals",
        "sounds",
        "fluency",
        "missed_contacts",
        "spurious_contacts",
        mode="after",
    )
    @classmethod
    def _dedupe_preserving_order(cls, values: list[Any]) -> list[Any]:
        return list(dict.fromkeys(values))


class FeedbackPreferences(BaseModel):
    selections: ReportSelections = Field(default_factory=ReportSelections)
    speakers: dict[str, SpeakerAttributes] = Field(default_factory=dict)
    next_speaker_number: int = Field(default=1, ge=1, le=999999999)


def load_preferences() -> FeedbackPreferences:
    with state.STATE_LOCK:
        path = state.data_file("feedback_preferences.json")
        try:
            return FeedbackPreferences.model_validate_json(path.read_bytes())
        except FileNotFoundError:
            return FeedbackPreferences()
        except (OSError, ValidationError):
            logger.warning("Could not read report preferences at %s", path, exc_info=True)
            return FeedbackPreferences()


def save_selections(selections: ReportSelections) -> FeedbackPreferences:
    """Update only editable selections; callers cannot replace the speaker registry."""
    with state.STATE_LOCK:
        preferences = load_preferences()
        preferences.selections = selections
        write_json_atomic(state.data_file("feedback_preferences.json"), preferences.model_dump())
        return preferences


def complete_report(selections: ReportSelections) -> FeedbackPreferences:
    """Advance only after a packet is written; remember attributes for reused speakers."""
    with state.STATE_LOCK:
        preferences = load_preferences()
        preferences.speakers[selections.speaker_id] = selections.speaker.model_copy(deep=True)
        number = int(selections.speaker_id.split("_")[-1])
        preferences.next_speaker_number = min(
            999_999_999, max(preferences.next_speaker_number, number) + 1
        )
        preferences.selections = selections.model_copy(
            update={"speaker_id": f"spk_{preferences.next_speaker_number:03d}"}
        )
        write_json_atomic(state.data_file("feedback_preferences.json"), preferences.model_dump())
        return preferences
