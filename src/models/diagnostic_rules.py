"""Category metadata, contrast rules, and prompt mappings for pronunciation diagnostics."""

from __future__ import annotations

from dataclasses import dataclass

FRAME_RATE_HZ = 50
DISCLAIMER_TEXT = (
    "These are practice suggestions, not a grade. The app can miss a sound or mark it by mistake. "
    "Click a word to listen again. Ask your teacher if you are unsure."
)


@dataclass(frozen=True)
class CategorySpec:
    id: str
    title: str
    contrast: str
    description: str


CATEGORIES: tuple[CategorySpec, ...] = (
    CategorySpec(
        id="voiceless_dental",
        title="TH as in think",
        contrast="/θ/ vs /s, f, t/",
        description="Compare 'think' and 'sink'. For 'th', put your tongue lightly between your front teeth and blow air.",
    ),
    CategorySpec(
        id="voiced_dental",
        title="TH as in this",
        contrast="/ð/ vs /d, z/",
        description="Compare 'then' and 'den'. For 'th', put your tongue lightly between your front teeth and use your voice.",
    ),
    CategorySpec(
        id="labiodental_glide",
        title="V and W",
        contrast="/v/ vs /w/",
        description="Compare 'vest' and 'west'. For /v/, touch your top teeth to your lower lip. For /w/, round your lips.",
    ),
    CategorySpec(
        id="liquid_contrast",
        title="R and L",
        contrast="/r, ɹ̩/ vs /l, l̩/",
        description="Compare 'right' and 'light'. For /l/, your tongue tip touches behind your top teeth. For /r/, keep the tip away.",
    ),
    CategorySpec(
        id="final_clusters",
        title="Word endings",
        contrast="back / backs, wet / west",
        description="Say 'back' and 'backs'. Keep the last sound or sounds. A final /k/, /p/, or /t/ can end quietly.",
    ),
    CategorySpec(
        id="vowel_pairs",
        title="Vowels: ship / sheep and bat / bet",
        contrast="/ɪ/ vs /iː/, /æ/ vs /ɛ/",
        description="Compare 'ship' and 'sheep', then 'bat' and 'bet'. Listen to the vowel in each word. Say each pair slowly.",
    ),
)

_CODA_TARGET_PHONES = frozenset(
    {"p", "b", "t", "d", "k", "g", "s", "z", "θ", "ð", "tʃ", "dʒ", "ʃ", "v", "f"}
)

_CATEGORY_TO_PASSAGE = {
    "voiceless_dental": "dental_fricatives",
    "voiced_dental": "dental_fricatives",
    "labiodental_glide": "labiodental_glide",
    "liquid_contrast": "liquid_contrast",
    "final_clusters": "final_clusters",
    "vowel_pairs": "vowel_pairs",
}

_VOWEL_PAIR_PROMPTS = {
    "ship": "ship, sheep",
    "sheep": "ship, sheep",
    "bat": "bat, bet",
    "bet": "bat, bet",
    "bit": "bit, beat",
    "beat": "bit, beat",
    "sit": "sit, seat",
    "seat": "sit, seat",
    "bad": "bad, bed",
    "bed": "bad, bed",
    "live": "live, leave",
    "leave": "live, leave",
}


@dataclass(frozen=True)
class _ContrastRule:
    category_id: str
    competitors_by_phoneme: dict[str, tuple[str, ...]]
    include_acoustics: bool = False
    kind_noun: str = "sound"


_CONTRAST_RULES: tuple[_ContrastRule, ...] = (
    _ContrastRule(category_id="voiceless_dental", competitors_by_phoneme={"θ": ("s", "f", "t")}),
    _ContrastRule(category_id="voiced_dental", competitors_by_phoneme={"ð": ("d", "z")}),
    _ContrastRule(
        category_id="labiodental_glide", competitors_by_phoneme={"v": ("w",), "w": ("v",)}
    ),
    _ContrastRule(
        category_id="liquid_contrast",
        competitors_by_phoneme={
            "r": ("l", "l̩"),
            "ɹ̩": ("l", "l̩"),
            "l": ("r", "ɹ̩"),
            "l̩": ("r", "ɹ̩"),
        },
    ),
    _ContrastRule(
        category_id="vowel_pairs",
        competitors_by_phoneme={"ɪ": ("i",), "i": ("ɪ",), "æ": ("ɛ",), "ɛ": ("æ",)},
        include_acoustics=True,
        kind_noun="vowel",
    ),
)

_CONTRAST_RULE_BY_PHONEME: dict[str, _ContrastRule] = {
    phone: rule for rule in _CONTRAST_RULES for phone in rule.competitors_by_phoneme
}
