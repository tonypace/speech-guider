"""Audio processing module for prosody extraction."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from src.audio.processor import (
        AudioContext,
        PitchContour,
        ProsodyAnalyzer,
        ProsodyMetrics,
        RhythmMetrics,
        StressPattern,
    )

__all__ = [
    "AudioContext",
    "PitchContour",
    "ProsodyAnalyzer",
    "ProsodyMetrics",
    "RhythmMetrics",
    "StressPattern",
]


def __getattr__(name: str) -> Any:
    if name in __all__:
        from src.audio import processor

        return getattr(processor, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
