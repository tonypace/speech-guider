"""AAI tract-variable normalization profiles, metadata, and row decoding."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import cast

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
        if isinstance(payload_masked, Sequence) and not isinstance(payload_masked, str | bytes):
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
