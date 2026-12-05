"""Shared acoustic/rhythm metrics utilities."""

from __future__ import annotations

from collections.abc import Sequence


def compute_npvi(durations: Sequence[float], *, decimals: int | None = None) -> float | None:
    """Compute normalized Pairwise Variability Index (nPVI) over positive intervals."""
    valid = [float(d) for d in durations if d > 0.0]
    if len(valid) < 2:
        return None
    diffs: list[float] = []
    for idx in range(len(valid) - 1):
        d1, d2 = valid[idx], valid[idx + 1]
        mean_d = 0.5 * (d1 + d2)
        if mean_d > 0.0:
            diffs.append(abs(d1 - d2) / mean_d)
    if not diffs:
        return None
    value = float(100.0 * sum(diffs) / len(diffs))
    if value < 1e-9:
        value = 0.0
    return round(value, decimals) if decimals is not None else value
