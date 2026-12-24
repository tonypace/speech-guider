"""R6 channel layout constants, causal ov2 stitching, place-head gating, and projections."""

from __future__ import annotations

import numpy as np
import torch

R6_CHANNELS_13: tuple[str, ...] = (
    "LP",
    "LA",
    "LAB_RET",
    "APX_S",
    "APX_CD",
    "APX_PITCH",
    "BLCL",
    "BLCD",
    "TBCL",
    "TBCD",
    "VEL",
    "GLO",
    "LAT",
)
# Map R6 13ch indices into legacy 9ch (LP, LA, TTCL, TTCD, TBCL, TBCD, VEL, GLO, LAT)
# and 11ch (+ BLCL, BLCD) compatibility layouts.
R6_TO_9_INDICES: tuple[int, ...] = (0, 1, 3, 4, 8, 9, 10, 11, 12)
R6_TO_11_INDICES: tuple[int, ...] = (0, 1, 3, 4, 8, 9, 10, 11, 12, 6, 7)
R6_TO_CANONICAL_9_INDICES: tuple[int, ...] = R6_TO_9_INDICES
INCISOR_LOCATION: float = 0.06
VALID_SEAM_BLENDS: tuple[str, ...] = ("ov2", "none")


def stitch_rolling_packets(
    window_preds: np.ndarray,
    committed_slice: slice,
    *,
    seam_blend: str = "ov2",
) -> np.ndarray:
    """Stitch [N, F, C] rolling window predictions into a [N * E, C] trajectory.

    With ``seam_blend="ov2"``, each hop's 2 lookahead frames immediately following
    ``committed_slice`` (e.g. ``[54, 55]`` for ``slice(49, 54)``, or ``[5, 6]`` for
    pre-sliced 7-frame windows ``slice(0, 5)``) are crossfaded with the next hop's
    first two committed frames using weights ``(2/3, 1/3)`` and ``(1/3, 2/3)``,
    adding 0 ms of latency.
    """
    if seam_blend not in VALID_SEAM_BLENDS:
        raise ValueError(
            f"Unsupported seam_blend={seam_blend!r}; expected one of {VALID_SEAM_BLENDS}"
        )
    arr = np.asarray(window_preds, dtype=np.float32)
    if arr.ndim != 3:
        raise ValueError(f"window_preds must have shape [N, F, C], got {arr.shape}")
    if arr.shape[0] == 0:
        return np.empty((0, arr.shape[2]), dtype=np.float32)

    start, stop, step = committed_slice.indices(arr.shape[1])
    if step != 1 or stop <= start:
        raise ValueError(
            f"committed_slice must be a contiguous non-empty slice, got {committed_slice}"
        )

    if seam_blend == "none":
        return arr[:, start:stop, :].reshape(-1, arr.shape[2]).copy()

    if stop - start < 2:
        raise ValueError("seam_blend='ov2' requires at least 2 committed frames per packet")
    if stop + 2 > arr.shape[1]:
        raise ValueError(
            f"seam_blend='ov2' requires 2 lookahead frames after committed_slice.stop ({stop}), "
            f"but window only has {arr.shape[1]} frames"
        )

    out = arr[:, start:stop, :].copy()
    if arr.shape[0] > 1:
        out[1:, 0, :] = (2.0 / 3.0) * arr[:-1, stop, :] + (1.0 / 3.0) * arr[1:, start, :]
        out[1:, 1, :] = (1.0 / 3.0) * arr[:-1, stop + 1, :] + (2.0 / 3.0) * arr[1:, start + 1, :]
    return out.reshape(-1, arr.shape[2])


def stitch_ov2(hop_outputs: np.ndarray) -> np.ndarray:
    """Apply causal 2-frame overlap-add seam blending (`ov2`) across 7-frame hops."""
    return stitch_rolling_packets(hop_outputs, slice(0, 5), seam_blend="ov2")


def apply_place_heads(
    stitched_13: np.ndarray,
    stitched_place_probs: np.ndarray,
    *,
    dental_threshold: float = 0.85,
    labiodental_threshold: float = 0.75,
) -> np.ndarray:
    """Apply Stage 4 dental/labiodental place-head gating onto stitched 13ch frames."""
    if len(stitched_13) == 0:
        return stitched_13.copy()
    out = stitched_13.astype(np.float32, copy=True)
    p_dent = stitched_place_probs[:, 0]
    p_lab = stitched_place_probs[:, 1]
    a_dent = np.clip((p_dent - dental_threshold) / max(1e-6, 1.0 - dental_threshold), 0.0, 1.0)
    a_lab = np.clip(
        (p_lab - labiodental_threshold) / max(1e-6, 1.0 - labiodental_threshold), 0.0, 1.0
    )
    out[:, 3] = np.where(
        out[:, 3] > INCISOR_LOCATION,
        out[:, 3] * (1.0 - a_dent) + INCISOR_LOCATION * a_dent,
        out[:, 3],
    )
    out[:, 4] = np.where(out[:, 4] > 0.14, out[:, 4] * (1.0 - a_dent) + 0.14 * a_dent, out[:, 4])
    out[:, 2] = np.maximum(np.maximum(out[:, 2], 0.0), 0.85 * a_lab)
    return out


apply_place_head_to_13ch = apply_place_heads


def project_r6_13ch_to_9ch(tvs_13ch: torch.Tensor) -> torch.Tensor:
    """Project 13-ch physical_arc_v3 tensor to canonical 9-ch display order."""
    return tvs_13ch[:, list(R6_TO_CANONICAL_9_INDICES)]


def project_r6_13ch_to_11ch(tvs_13ch: torch.Tensor) -> torch.Tensor:
    """Project 13-ch physical_arc_v3 tensor to 11-ch compatibility order."""
    return tvs_13ch[:, list(R6_TO_11_INDICES)]
