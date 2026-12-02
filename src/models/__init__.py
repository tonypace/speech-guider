"""Audio processing models module."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from src.models.alignment import (
        ForcedAligner,
        PhonemeAlignment,
        SentenceAlignment,
        WordAlignment,
    )

__all__ = [
    "ForcedAligner",
    "PhonemeAlignment",
    "WordAlignment",
    "SentenceAlignment",
]


def __getattr__(name: str) -> Any:
    if name in __all__:
        from src.models import alignment

        return getattr(alignment, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
