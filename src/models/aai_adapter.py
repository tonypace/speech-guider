"""AAI tract-variable adapter for SVG articulatory animation.

NORMALIZATION MODES:
--------------------
| Normalization        | Status                       |
|----------------------|------------------------------|
| speaker_z_normalized | Current (ContentVec-L7 + R4) |
| robust_01            | Legacy unit-interval [0, 1]  |
| z_score              | Legacy denormalized via stats|
| raw                  | Direct physical/unscaled pass|

- speaker_z_normalized: R4 rig values in unit interval, clamped to [0, 1] without denormalization
- robust_01: Values already in [0, 1], no denormalization needed
- z_score: Values in (-inf, +inf), denormalized via AAINormalizationProfile

The adapter handles speaker_z_normalized (current R4), robust_01, and legacy z_score/raw modes.
"""

from dataclasses import dataclass, field
from typing import Mapping, Sequence, cast

import numpy as np

from src.models.articulatory import (
    default_articulatory_state,
    normalize_svg_state,
    svg_state_to_dict,
)
from src.models.articulatory_calibration import (
    apply_global_articulatory_calibration,
    clamp_unit,
)

AAI_TV_ORDER: tuple[str, ...] = ("LP", "LA", "TTCL", "TTCD", "TBCL", "TBCD", "VEL", "GLO", "LAT")
AAI_MASKED_FIELDS_BY_SOURCE: dict[str, set[str]] = {
    "xrmb": {"VEL", "GLO", "LAT"},
}

# Normalizations whose values are already in the renderer's normalized space
# (unit interval) and need no denormalization. speaker_z_normalized is the
# Haskins BiGRU speaker-Z contract: output = (raw_mm - mean) * (0.2 / std) + 0.5
# is consumed directly as a normalized rig signal — never inverted with
# training speaker statistics.
UNIT_INTERVAL_NORMALIZATIONS: frozenset[str] = frozenset(
    {"robust_01", "speaker_z_normalized", "physical_arc_v2", "physical_arc_v3"}
)

R6_TV_ORDER_13: tuple[str, ...] = (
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


@dataclass(frozen=True)
class AAINormalizationProfile:
    """Normalization stats for AAI tract variables."""

    mean: tuple[float, ...]
    std: tuple[float, ...]
    speaker_id: str | None = None
    profile_name: str = "reference"

    def __post_init__(self) -> None:
        if len(self.mean) != len(AAI_TV_ORDER):
            raise ValueError("AAI mean profile must contain 9 values")
        if len(self.std) != len(AAI_TV_ORDER):
            raise ValueError("AAI std profile must contain 9 values")
        if any(value <= 0 for value in self.std):
            raise ValueError("AAI std values must be positive")


@dataclass(frozen=True)
class AAIConversionMetadata:
    """Metadata required to convert AAI tract variables.

    Args:
        normalization: One of "raw", "z_score", "robust_01", or "speaker_z_normalized"
        source_dataset: Dataset source (affects masked fields)
        masked_fields: Fields to mask/fallback
    """

    normalization: str = "raw"
    source_dataset: str | None = None
    masked_fields: frozenset[str] = field(default_factory=frozenset)

    @classmethod
    def from_payload(
        cls,
        payload: Mapping[str, object],
    ) -> "AAIConversionMetadata":
        source_dataset = payload.get("source_dataset")
        source_name = str(source_dataset).lower() if source_dataset is not None else None
        payload_masked = payload.get("masked_fields", [])
        masked_fields: set[str] = set()
        if isinstance(payload_masked, Sequence) and not isinstance(payload_masked, (str, bytes)):
            for field_name in cast(Sequence[object], payload_masked):
                masked_fields.add(str(field_name).upper())
        if source_name in AAI_MASKED_FIELDS_BY_SOURCE:
            masked_fields |= AAI_MASKED_FIELDS_BY_SOURCE[source_name]
        return cls(
            normalization=str(payload.get("normalization", "raw")),
            source_dataset=source_name,
            masked_fields=frozenset(masked_fields),
        )


@dataclass(frozen=True)
class AAITractVariables:
    """Named AAI tract variables in dataset field order semantics."""

    lp: float
    la: float
    ttcl: float
    ttcd: float
    tbcl: float
    tbcd: float
    vel: float
    glo: float
    lat: float


DEFAULT_AAI_REFERENCE_PROFILE = AAINormalizationProfile(
    mean=(-3.035, 33.41, 0.0, 14.96, 0.85, 7.78, 11.64, 1.0, 0.0),
    std=(0.632, 0.68, 1.0, 0.73, 0.07, 0.20, 0.64, 1.0, 1.0),
    profile_name="aai_global_reference",
)


def decode_aai_row(row: Sequence[float | int]) -> AAITractVariables:
    """Decode a single AAI TV row using the dataset field order."""

    if len(row) != len(AAI_TV_ORDER):
        raise ValueError("AAI row must contain 9 values")

    values = [float(value) for value in row]
    return AAITractVariables(
        lp=values[0],
        la=values[1],
        ttcl=values[2],
        ttcd=values[3],
        tbcl=values[4],
        tbcd=values[5],
        vel=values[6],
        glo=values[7],
        lat=values[8],
    )


def denormalize_aai_row(
    row: Sequence[float | int],
    profile: AAINormalizationProfile | None = None,
) -> AAITractVariables:
    """Denormalize one z-scored AAI row using a stats profile."""

    stats = profile or DEFAULT_AAI_REFERENCE_PROFILE
    if len(row) != len(AAI_TV_ORDER):
        raise ValueError("AAI row must contain 9 values")

    values = [float(value) for value in row]
    denormalized = [
        (value * stats.std[index]) + stats.mean[index] for index, value in enumerate(values)
    ]
    return decode_aai_row(denormalized)


def representative_aai_pose(
    frames: Sequence[Sequence[float | int]],
    profile: AAINormalizationProfile | None = None,
    normalization: str = "raw",
) -> AAITractVariables:
    """Reduce a TV trajectory to a stable representative pose.

    Args:
        frames: Sequence of (9,) TV rows
        profile: Normalization profile (used for z_score denormalization)
        normalization: One of "raw", "z_score", "robust_01", or "speaker_z_normalized"

    Returns:
        AAITractVariables representing the median pose
    """
    if len(frames) == 0:
        raise ValueError("AAI frames must not be empty")

    matrix = np.asarray(frames, dtype=np.float32)
    if matrix.ndim != 2 or matrix.shape[1] != len(AAI_TV_ORDER):
        raise ValueError("AAI frames must have shape (T, 9)")

    center = np.median(matrix, axis=0)

    if normalization == "z_score":
        # z_score requires denormalization to physical units
        return denormalize_aai_row(center.tolist(), profile)
    if normalization in UNIT_INTERVAL_NORMALIZATIONS:
        # Already in the normalized rig space, clamp to [0, 1] for safety
        center = np.clip(center, 0.0, 1.0)
        return decode_aai_row(center.tolist())
    else:
        # raw: use values as-is
        return decode_aai_row(center.tolist())


def _mm_to_unit_interval(value: float, reference_extent: float) -> float:
    """Scale nonnegative millimeter values into the canonical 0..1 range."""

    if reference_extent <= 0:
        return 0.0
    return max(0.0, min(1.0, value / reference_extent))


def _lp_to_renderer(value: float, reference_extent: float) -> float:
    """Map signed AAI lip protrusion to unsigned renderer protrusion."""

    return _mm_to_unit_interval(max(0.0, value), reference_extent)


def _reference_extent(mean: float, std: float) -> float:
    """Return a conservative positive reference extent from stats."""

    return max(1.0, abs(mean) + (3.0 * std))


def _resolve_aai_input_variables(
    tract_variables: AAITractVariables,
    profile: AAINormalizationProfile,
    metadata: AAIConversionMetadata,
) -> AAITractVariables:
    """Resolve incoming AAI values into one consistent physical or unit scale.

    For z_score: denormalize to physical units (mm).
    For speaker_z_normalized and robust_01: clamp values to [0, 1].
    """
    if metadata.normalization == "z_score":
        return denormalize_aai_row(
            [
                tract_variables.lp,
                tract_variables.la,
                tract_variables.ttcl,
                tract_variables.ttcd,
                tract_variables.tbcl,
                tract_variables.tbcd,
                tract_variables.vel,
                tract_variables.glo,
                tract_variables.lat,
            ],
            profile,
        )
    elif metadata.normalization in UNIT_INTERVAL_NORMALIZATIONS:
        # Values already in the normalized rig space, no transformation needed
        # Just ensure they're properly bounded
        return AAITractVariables(
            lp=max(0.0, min(1.0, tract_variables.lp)),
            la=max(0.0, min(1.0, tract_variables.la)),
            ttcl=max(0.0, min(1.0, tract_variables.ttcl)),
            ttcd=max(0.0, min(1.0, tract_variables.ttcd)),
            tbcl=max(0.0, min(1.0, tract_variables.tbcl)),
            tbcd=max(0.0, min(1.0, tract_variables.tbcd)),
            vel=max(0.0, min(1.0, tract_variables.vel)),
            glo=max(0.0, min(1.0, tract_variables.glo)),
            lat=max(0.0, min(1.0, tract_variables.lat)),
        )
    else:
        # raw: pass through as-is
        return tract_variables


_MASKED_FIELD_CANONICAL_MAP: dict[str, str] = {
    "VEL": "velic_aperture",
    "GLO": "glottal_aperture",
    "LAT": "lateral_tongue_drop",
}


def _apply_masked_field_fallbacks(
    candidate: dict[str, float],
    metadata: AAIConversionMetadata,
    fallback: Mapping[str, float],
    defaults: Mapping[str, float],
) -> None:
    """Replace masked AAI channels with fallback or default canonical values."""
    masked_fields = set(metadata.masked_fields)
    if metadata.source_dataset in AAI_MASKED_FIELDS_BY_SOURCE:
        masked_fields |= AAI_MASKED_FIELDS_BY_SOURCE[metadata.source_dataset]
    if not masked_fields:
        return
    for aai_key, canonical_key in _MASKED_FIELD_CANONICAL_MAP.items():
        if aai_key in masked_fields:
            candidate[canonical_key] = fallback.get(canonical_key, defaults[canonical_key])


def _robust_01_row_to_canonical_candidate(
    values: Sequence[float],
    fallback: dict[str, float],
    defaults: dict[str, float],
    metadata: AAIConversionMetadata,
) -> dict[str, float]:
    """Convert one unit-interval (speaker_z_normalized / robust_01) TV row to canonical state.

    Field order: LP, LA, TTCL, TTCD, TBCL, TBCD, VEL, GLO, LAT
    """
    candidate = {
        "lip_aperture": clamp_unit(values[1]),  # LA
        "lip_protrusion": clamp_unit(values[0]),  # LP
        "tongue_tip_constriction_location": clamp_unit(values[2]),  # TTCL
        "tongue_tip_constriction_degree": clamp_unit(values[3]),  # TTCD
        "lateral_tongue_drop": clamp_unit(values[8]),  # LAT
        "velic_aperture": clamp_unit(values[6]),  # VEL
        "tongue_body_constriction_location": clamp_unit(values[4]),  # TBCL
        "tongue_body_constriction_degree": clamp_unit(values[5]),  # TBCD
        "glottal_aperture": clamp_unit(values[7]),  # GLO
    }

    _apply_masked_field_fallbacks(candidate, metadata, fallback, defaults)
    return apply_global_articulatory_calibration(normalize_svg_state(candidate))


def _resolved_aai_to_canonical_state(
    tract_variables: AAITractVariables,
    profile: AAINormalizationProfile,
    metadata: AAIConversionMetadata,
    fallback_state: Mapping[str, float] | None = None,
) -> dict[str, float]:
    """Map resolved AAI tract variables into canonical normalized state.

    Handles unit-interval modes (speaker_z_normalized, robust_01) and legacy
    z_score (physical mm) / raw values.
    """
    defaults = svg_state_to_dict(default_articulatory_state())
    fallback = dict(fallback_state or defaults)

    if metadata.normalization in UNIT_INTERVAL_NORMALIZATIONS:
        values = [
            tract_variables.lp,
            tract_variables.la,
            tract_variables.ttcl,
            tract_variables.ttcd,
            tract_variables.tbcl,
            tract_variables.tbcd,
            tract_variables.vel,
            tract_variables.glo,
            tract_variables.lat,
        ]
        return _robust_01_row_to_canonical_candidate(values, fallback, defaults, metadata)
    else:
        lp_extent = _reference_extent(profile.mean[0], profile.std[0])
        la_extent = _reference_extent(profile.mean[1], profile.std[1])
        ttcd_extent = _reference_extent(profile.mean[3], profile.std[3])
        tbcd_extent = _reference_extent(profile.mean[5], profile.std[5])
        vel_extent = _reference_extent(profile.mean[6], profile.std[6])

        candidate = {
            "lip_aperture": _mm_to_unit_interval(tract_variables.la, la_extent),
            "lip_protrusion": _lp_to_renderer(tract_variables.lp, lp_extent),
            "tongue_tip_constriction_location": clamp_unit(tract_variables.ttcl),
            "tongue_tip_constriction_degree": _mm_to_unit_interval(
                tract_variables.ttcd, ttcd_extent
            ),
            "lateral_tongue_drop": clamp_unit(tract_variables.lat),
            "velic_aperture": _mm_to_unit_interval(tract_variables.vel, vel_extent),
            "tongue_body_constriction_location": clamp_unit(tract_variables.tbcl),
            "tongue_body_constriction_degree": _mm_to_unit_interval(
                tract_variables.tbcd, tbcd_extent
            ),
            "glottal_aperture": clamp_unit(tract_variables.glo),
        }

        _apply_masked_field_fallbacks(candidate, metadata, fallback, defaults)
        return apply_global_articulatory_calibration(normalize_svg_state(candidate))


def aai_to_canonical_state(
    tract_variables: AAITractVariables,
    profile: AAINormalizationProfile | None = None,
    metadata: AAIConversionMetadata | None = None,
    fallback_state: Mapping[str, float] | None = None,
) -> dict[str, float]:
    """Convert AAI tract variables into the canonical renderer contract."""

    stats = profile or DEFAULT_AAI_REFERENCE_PROFILE
    conversion_metadata = metadata or AAIConversionMetadata()
    resolved_variables = _resolve_aai_input_variables(tract_variables, stats, conversion_metadata)
    return _resolved_aai_to_canonical_state(
        resolved_variables,
        profile=stats,
        metadata=conversion_metadata,
        fallback_state=fallback_state,
    )


def aai_to_canonical_states_batch(
    tvs_array: np.ndarray,
    metadata: AAIConversionMetadata,
    fallback_state: Mapping[str, float] | None = None,
) -> list[dict[str, float]]:
    """Convert batch of tract variables to canonical states.

    For unit-interval normalizations (speaker_z_normalized, robust_01), clamps
    array values to [0, 1] before per-frame mapping and calibration. For z_score
    or raw, falls back to full per-frame resolution.

    Args:
        tvs_array: Array of shape (T, 9) with tract variable rows
        metadata: Conversion metadata with normalization type
        fallback_state: Optional fallback for masked fields

    Returns:
        List of length T with canonical state dicts
    """
    if tvs_array.ndim != 2 or tvs_array.shape[1] != 9:
        raise ValueError(f"Expected shape (T, 9), got {tvs_array.shape}")

    defaults = svg_state_to_dict(default_articulatory_state())
    fallback = dict(fallback_state or defaults)

    if metadata.normalization in UNIT_INTERVAL_NORMALIZATIONS:
        clamped = np.clip(tvs_array, 0.0, 1.0)
        frames = []
        for i in range(clamped.shape[0]):
            row = clamped[i].tolist()
            frame = _robust_01_row_to_canonical_candidate(row, fallback, defaults, metadata)
            frames.append(frame)
        return frames
    else:
        # z_score or raw: fall back to per-frame processing
        frames = []
        for i in range(tvs_array.shape[0]):
            row = tvs_array[i]
            aaiv = AAITractVariables(
                lp=float(row[0]),
                la=float(row[1]),
                ttcl=float(row[2]),
                ttcd=float(row[3]),
                tbcl=float(row[4]),
                tbcd=float(row[5]),
                vel=float(row[6]),
                glo=float(row[7]),
                lat=float(row[8]),
            )
            frame = aai_to_canonical_state(aaiv, metadata=metadata, fallback_state=fallback_state)
            frames.append(frame)
        return frames


SPEAKER_Z_METADATA = AAIConversionMetadata(normalization="speaker_z_normalized")
R6_PHYSICAL_ARC_METADATA = AAIConversionMetadata(normalization="physical_arc_v3")


def r6_row_to_canonical_state(
    row_13: np.ndarray | Sequence[float],
    *,
    sibilance: float | None = None,
) -> dict[str, float]:
    """Convert one 13-channel physical_arc_v3 row to canonical 13-key renderer state."""
    if len(row_13) != len(R6_TV_ORDER_13):
        raise ValueError(f"Expected 13 R6 channels, got {len(row_13)}")
    vals = [clamp_unit(float(v)) for v in row_13]
    base_9 = apply_global_articulatory_calibration(
        normalize_svg_state(
            {
                "lip_protrusion": vals[0],
                "lip_aperture": vals[1],
                "tongue_tip_constriction_location": vals[3],
                "tongue_tip_constriction_degree": vals[4],
                "tongue_body_constriction_location": vals[8],
                "tongue_body_constriction_degree": vals[9],
                "velic_aperture": vals[10],
                "glottal_aperture": vals[11],
                "lateral_tongue_drop": vals[12],
            }
        )
    )
    base_9["labiodental_retraction"] = vals[2]
    base_9["tongue_tip_pitch"] = vals[5]
    base_9["tongue_blade_constriction_location"] = vals[6]
    base_9["tongue_blade_constriction_degree"] = vals[7]
    if sibilance is not None:
        base_9["sibilance"] = clamp_unit(float(sibilance))
    return base_9


def r6_representative_canonical_state(tvs_13ch: np.ndarray) -> dict[str, float]:
    """Reduce a 13-channel R6 trajectory (T, 13) to its median canonical state."""
    arr = np.asarray(tvs_13ch, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != len(R6_TV_ORDER_13) or len(arr) == 0:
        raise ValueError(f"Expected nonempty (T, 13) R6 array, got {arr.shape}")
    center = arr[0] if len(arr) == 1 else np.median(arr, axis=0)
    return r6_row_to_canonical_state(center)


def r6_trajectory_to_canonical_frames(
    tvs_13ch: np.ndarray,
    sibilance: np.ndarray | Sequence[float] | None = None,
) -> list[dict[str, float]]:
    """Convert an R6 13-channel trajectory (T, 13) into canonical renderer frames."""
    arr = np.asarray(tvs_13ch, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != len(R6_TV_ORDER_13):
        raise ValueError(f"Expected shape (T, 13), got {arr.shape}")
    sib_values: np.ndarray | None = None
    if sibilance is not None:
        sib_values = np.asarray(sibilance, dtype=np.float32)
        if len(sib_values) != len(arr):
            raise ValueError(
                f"sibilance length ({len(sib_values)}) does not match frames ({len(arr)})"
            )
    return [
        r6_row_to_canonical_state(
            arr[i],
            sibilance=float(sib_values[i]) if sib_values is not None else None,
        )
        for i in range(len(arr))
    ]


def r4_trajectory_to_canonical_frames(
    tvs_array: np.ndarray,
    labiodental_retraction: np.ndarray | Sequence[float] | None = None,
    sibilance: np.ndarray | Sequence[float] | None = None,
    *,
    tongue_tip_pitch: np.ndarray | Sequence[float] | None = None,
    tongue_blade_constriction_location: np.ndarray | Sequence[float] | None = None,
    tongue_blade_constriction_degree: np.ndarray | Sequence[float] | None = None,
) -> list[dict[str, float]]:
    """Convert an R4/R5/R6 speaker-Z trajectory array (T, 9 or 11) into canonical frames."""
    if tvs_array.ndim == 2 and tvs_array.shape[1] == 11:
        tvs_array = tvs_array[:, :9]
    frames = aai_to_canonical_states_batch(tvs_array, SPEAKER_Z_METADATA)
    for field_name, values in (
        ("labiodental_retraction", labiodental_retraction),
        ("sibilance", sibilance),
        ("tongue_tip_pitch", tongue_tip_pitch),
        ("tongue_blade_constriction_location", tongue_blade_constriction_location),
        ("tongue_blade_constriction_degree", tongue_blade_constriction_degree),
    ):
        if values is None:
            continue
        arr = np.asarray(values, dtype=np.float32)
        if len(arr) != len(frames):
            raise ValueError(
                f"{field_name} length ({len(arr)}) does not match frames ({len(frames)})"
            )
        for frame, val in zip(frames, arr):
            frame[field_name] = clamp_unit(float(val))
    return frames


def parse_aai_animation_payload(
    payload: Mapping[str, object],
    fallback_state: Mapping[str, float] | None = None,
) -> dict[str, float]:
    """Parse an AAI animation payload into canonical renderer state."""

    metadata = AAIConversionMetadata.from_payload(payload)
    profile_payload = payload.get("stats_reference")
    profile = DEFAULT_AAI_REFERENCE_PROFILE
    if isinstance(profile_payload, Mapping):
        mean = profile_payload.get("mean", DEFAULT_AAI_REFERENCE_PROFILE.mean)
        std = profile_payload.get("std", DEFAULT_AAI_REFERENCE_PROFILE.std)
        speaker_id = profile_payload.get("speaker_id")
        profile_name = str(profile_payload.get("profile_name", "payload_reference"))
        profile = AAINormalizationProfile(
            mean=tuple(float(value) for value in mean),
            std=tuple(float(value) for value in std),
            speaker_id=str(speaker_id) if speaker_id is not None else None,
            profile_name=profile_name,
        )

    if "frames" in payload:
        frames = payload.get("frames")
        if not isinstance(frames, Sequence):
            raise ValueError("AAI frames payload must be a sequence")
        # Keep the median in input units; conversion below denormalizes exactly once.
        tract_variables = representative_aai_pose(frames)
    else:
        values = payload.get("values")
        if not isinstance(values, Sequence):
            raise ValueError("AAI values payload must be a sequence")
        tract_variables = decode_aai_row(values)

    return aai_to_canonical_state(
        tract_variables,
        profile=profile,
        metadata=metadata,
        fallback_state=fallback_state,
    )
