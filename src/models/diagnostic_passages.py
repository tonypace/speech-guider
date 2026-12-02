"""Curated diagnostic passages designed to expose typical pronunciation errors."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class DiagnosticPassage:
    """One curated practice passage with targeted pronunciation contrasts."""

    id: str
    title: str
    subtitle: str
    focus_categories: tuple[str, ...]
    target_contrasts: tuple[str, ...]
    text: str


DIAGNOSTIC_PASSAGES: tuple[DiagnosticPassage, ...] = (
    DiagnosticPassage(
        id="quick_diagnostic",
        title="Quick sound check (about 10 seconds)",
        subtitle="Read these two short sentences. Then listen and choose a sound to practise.",
        focus_categories=(
            "voiceless_dental",
            "voiced_dental",
            "labiodental_glide",
            "liquid_contrast",
            "final_clusters",
            "vowel_pairs",
        ),
        target_contrasts=(
            "/θ/",
            "/ð/",
            "/v/ vs /w/",
            "/r/ vs /l/",
            "Word endings",
            "ship / sheep, black / bed",
        ),
        text=(
            "This Thursday, Ruth will drive the red van past six wet desks. "
            "The sheep left the ship near a black bed."
        ),
    ),
    DiagnosticPassage(
        id="full_diagnostic",
        title="Long sound check",
        subtitle="Five everyday sentences checking TH, V/W, R/L, word endings, and vowel pairs.",
        focus_categories=(
            "voiceless_dental",
            "voiced_dental",
            "labiodental_glide",
            "liquid_contrast",
            "final_clusters",
            "vowel_pairs",
        ),
        target_contrasts=(
            "/θ/",
            "/ð/",
            "/v/ vs /w/",
            "/r/ vs /l/",
            "Word endings",
            "ship / sheep, bat / bet",
        ),
        text=(
            "Every Thursday morning, Ruth and Phil drive their silver van past the busy harbor. "
            "Phil loves fresh fruit, so he grabs six sweet peaches and three red apples at the market. "
            "A thick fog rolls over the water, making the paths wet and slick. "
            'Ruth checks her watch, smiles, and says, "They\'ll ship those crates before noon if we hurry." '
            "Then they bet a small bat can reach the big ship before the sheep cross."
        ),
    ),
    DiagnosticPassage(
        id="dental_fricatives",
        title="TH sounds: think / this",
        subtitle="Practice putting your tongue lightly between your front teeth for TH without turning it into S, F, T, D, or Z.",
        focus_categories=("voiceless_dental", "voiced_dental"),
        target_contrasts=("TH as in think", "TH as in this"),
        text=(
            "Ruth thinks those three thick paths lead to the harbor, "
            "though they breathe better in the northern weather on Thursday."
        ),
    ),
    DiagnosticPassage(
        id="labiodental_glide",
        title="V and W: vest / west",
        subtitle="Practice touching top teeth to your lower lip for V, and rounding both lips for W.",
        focus_categories=("labiodental_glide",),
        target_contrasts=("/v/ vs /w/",),
        text=(
            "Phil drives a silver van over wet waves, "
            "while five visitors watch warm water swirl past the west harbor."
        ),
    ),
    DiagnosticPassage(
        id="liquid_contrast",
        title="R and L: right / light",
        subtitle="Practice keeping R and L sounds clear at the start, middle, and end of words.",
        focus_categories=("liquid_contrast",),
        target_contrasts=("R and L",),
        text=(
            "Right by the light, Ruth rolls red apples across fresh grass "
            "while Phil smiles and lifts a small silver glass."
        ),
    ),
    DiagnosticPassage(
        id="final_clusters",
        title="Word endings: back / backs",
        subtitle="Practice keeping final consonant sounds clear at the ends of words.",
        focus_categories=("final_clusters",),
        target_contrasts=("Word endings", "-ks / -ts / -st / -ths"),
        text=(
            "Phil grabs six crates, checks five desks and wet masks, "
            "and walks past the slick paths before work."
        ),
    ),
    DiagnosticPassage(
        id="vowel_pairs",
        title="Vowels: ship / sheep and bat / bet",
        subtitle="Short vs. long vowels (ship / sheep) and open vs. mid vowels (bat / bet).",
        focus_categories=("vowel_pairs",),
        target_contrasts=("ship / sheep", "bat / bet"),
        text=(
            "They bet a small bat can reach the big ship before the sheep cross; "
            "please sit in this seat and let the bad bed rest."
        ),
    ),
)


CLASSROOM_DRILL_PASSAGES: tuple[DiagnosticPassage, ...] = (
    DiagnosticPassage(
        id="g2_block_a_codas",
        title="Practice A: word endings /k, p, t/",
        subtitle="Classroom practice for keeping /k/, /p/, and /t/ word endings distinct.",
        focus_categories=("final_clusters",),
        target_contrasts=("Word endings /k, p, t/", "walk, work, trip"),
        text="I walk to work as it's only a short trip. He took a short cab ride back.",
    ),
    DiagnosticPassage(
        id="g2_block_b_dentals_sibilants",
        title="Practice B: TH, S and SH",
        subtitle="Classroom practice for keeping TH apart from S and SH.",
        focus_categories=("voiceless_dental", "voiced_dental"),
        target_contrasts=("TH (/θ, ð/)", "S / SH (/s, ʃ/)"),
        text="Think about this thing. She sees six thin trees.",
    ),
    DiagnosticPassage(
        id="g2_block_c_labiodentals",
        title="Practice C: F, V and W",
        subtitle="Classroom practice for F and V vs. W.",
        focus_categories=("labiodental_glide",),
        target_contrasts=("/f, v/ vs /w/",),
        text="Five very warm vests.",
    ),
    DiagnosticPassage(
        id="g2_block_d_diphthongs_rhythm",
        title="Practice D: vowels, R, L and rhythm",
        subtitle="Classroom practice for vowels, R/L, and smooth connected rhythm.",
        focus_categories=("liquid_contrast", "vowel_pairs"),
        target_contrasts=("/r/ vs /l/", "Vowels and rhythm"),
        text="Wait right here until the cold rain clears.",
    ),
)


def _serialize_passages(items_src: tuple[DiagnosticPassage, ...]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for passage in items_src:
        data = asdict(passage)
        data["focus_categories"] = list(passage.focus_categories)
        data["target_contrasts"] = list(passage.target_contrasts)
        items.append(data)
    return items


def list_diagnostic_passages() -> list[dict[str, Any]]:
    """Return JSON-serializable list of curated diagnostic passages."""
    return _serialize_passages(DIAGNOSTIC_PASSAGES)


def list_classroom_drills() -> list[dict[str, Any]]:
    """Return JSON-serializable list of G2 classroom R6 drill blocks."""
    return _serialize_passages(CLASSROOM_DRILL_PASSAGES)


def all_known_passages() -> tuple[DiagnosticPassage, ...]:
    """Return all curated diagnostic passages and G2 classroom drills."""
    return (*DIAGNOSTIC_PASSAGES, *CLASSROOM_DRILL_PASSAGES)


def get_diagnostic_passage(passage_id: str) -> DiagnosticPassage | None:
    for passage in all_known_passages():
        if passage.id == passage_id:
            return passage
    return None
