"""Six-category pronunciation diagnostics combining CTC posteriors, Praat formants, and R5/R4 cues."""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from typing import Any

import numpy as np
import parselmouth

from src.models.alignment import (
    DEFAULT_GOP_ERROR_THRESHOLD,
    AlignmentResult,
    PhonemeAlignment,
    WordAlignment,
    merge_severity,
)
from src.models.r5_badges import R5Stage5Badges

logger = logging.getLogger(__name__)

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


@dataclass(frozen=True)
class _ContrastRule:
    category_id: str
    competitors_by_phoneme: dict[str, tuple[str, ...]]
    include_acoustics: bool = False
    kind_noun: str = "sound"


_CONTRAST_RULES: tuple[_ContrastRule, ...] = (
    _ContrastRule(
        category_id="voiceless_dental",
        competitors_by_phoneme={"θ": ("s", "f", "t")},
    ),
    _ContrastRule(
        category_id="voiced_dental",
        competitors_by_phoneme={"ð": ("d", "z")},
    ),
    _ContrastRule(
        category_id="labiodental_glide",
        competitors_by_phoneme={"v": ("w",), "w": ("v",)},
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


def _span_frames(start_time: float, end_time: float, total_frames: int) -> tuple[int, int]:
    if total_frames <= 0:
        return 0, 0
    s = max(0, min(int(math.floor(start_time * FRAME_RATE_HZ)), total_frames - 1))
    e = max(s + 1, min(int(math.ceil(end_time * FRAME_RATE_HZ)), total_frames))
    return s, e


def _mean_log_probs(log_probs: np.ndarray, start_time: float, end_time: float) -> np.ndarray:
    s, e = _span_frames(start_time, end_time, int(log_probs.shape[0]))
    if e <= s:
        return np.zeros(log_probs.shape[1], dtype=np.float32)
    return np.asarray(np.mean(log_probs[s:e], axis=0), dtype=np.float32)


def _max_group_lp(
    mean_lp: np.ndarray, ipa_to_id: dict[str, int], phones: tuple[str, ...]
) -> tuple[float, str]:
    best_lp = -1e9
    best_phone = phones[0]
    for p in phones:
        idx = ipa_to_id.get(p)
        if idx is not None and float(mean_lp[idx]) > best_lp:
            best_lp = float(mean_lp[idx])
            best_phone = p
    return best_lp, best_phone


def _extract_praat_vowel_acoustics(
    praat_sound: parselmouth.Sound | None,
    start_time: float,
    end_time: float,
) -> dict[str, float] | None:
    """Measure median F1, F2 (Hz) and duration (ms) on an aligned vowel interval."""
    dur_ms = max(0.0, (end_time - start_time) * 1000.0)
    if praat_sound is None or dur_ms < 25.0:
        return {"duration_ms": round(dur_ms, 1)}
    try:
        clip_start = max(0.0, start_time)
        clip_end = min(float(praat_sound.total_duration), end_time)
        if clip_end - clip_start < 0.025:
            return {"duration_ms": round(dur_ms, 1)}
        part = praat_sound.extract_part(
            from_time=clip_start, to_time=clip_end, preserve_times=False
        )
        formant = part.to_formant_burg(
            time_step=0.01, max_number_of_formants=5, maximum_formant=5500.0
        )
        xs = formant.xs()
        f1_vals = [
            float(formant.get_value_at_time(1, t))
            for t in xs
            if math.isfinite(formant.get_value_at_time(1, t))
        ]
        f2_vals = [
            float(formant.get_value_at_time(2, t))
            for t in xs
            if math.isfinite(formant.get_value_at_time(2, t))
        ]
        out: dict[str, float] = {"duration_ms": round(dur_ms, 1)}
        if f1_vals:
            out["f1_hz"] = round(float(np.median(f1_vals)), 0)
        if f2_vals:
            out["f2_hz"] = round(float(np.median(f2_vals)), 0)
        return out
    except (parselmouth.PraatError, RuntimeError, ValueError):
        return {"duration_ms": round(dur_ms, 1)}


def _sample_animation_left(
    start_time: float,
    end_time: float,
    *,
    tvs_raw: np.ndarray | None = None,
    tvs_11ch: np.ndarray | None = None,
) -> dict[str, Any] | None:
    """Sample median R5/R4 articulatory channels over an aligned span for modal display."""
    tvs = tvs_11ch[:, :9] if tvs_11ch is not None else tvs_raw
    if tvs is None or len(tvs) == 0:
        return None
    s, e = _span_frames(start_time, end_time, len(tvs))
    if e <= s:
        return None
    seg = tvs[s:e]
    return {
        "normalization": "speaker_z_normalized",
        "values": [round(float(v), 4) for v in np.median(seg, axis=0)],
    }


def _comparison_prompt_for(category_id: str, word: str) -> str:
    if category_id == "vowel_pairs":
        lower = word.lower()
        if lower in {"ship", "sheep"}:
            return "ship, sheep"
        if lower in {"bat", "bet"}:
            return "bat, bet"
        if lower in {"bit", "beat"}:
            return "bit, beat"
        if lower in {"sit", "seat"}:
            return "sit, seat"
        if lower in {"bad", "bed"}:
            return "bad, bed"
        if lower in {"live", "leave"}:
            return "live, leave"
    return word


def _category_status(flagged_count: int, tested_count: int) -> str:
    if tested_count == 0:
        return "not_tested"
    if flagged_count >= 2:
        return "needs_focus"
    if flagged_count == 1:
        return "watch"
    return "clear"


def evaluate_pronunciation_diagnostics(
    alignment_result: AlignmentResult,
    *,
    praat_sound: parselmouth.Sound | None = None,
    tvs_raw: np.ndarray | None = None,
    tvs_11ch: np.ndarray | None = None,
    bypass_43d: np.ndarray | None = None,
    labiodental_retraction: np.ndarray | None = None,
    r5_badges: R5Stage5Badges | None = None,
    margin_threshold: float = -1.2,
    coda_blank_margin: float = 1.4,
    red_threshold: float = DEFAULT_GOP_ERROR_THRESHOLD,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Evaluate 6 learner-weakness categories and produce enriched UI error entries."""
    log_probs = alignment_result.log_probs
    ipa_to_id = alignment_result.ipa_to_id
    blank_id = int(log_probs.shape[1] - 1)
    words: list[WordAlignment] = alignment_result.alignment.words

    cat_tested: dict[str, int] = {spec.id: 0 for spec in CATEGORIES}
    cat_flagged: dict[str, list[dict[str, Any]]] = {spec.id: [] for spec in CATEGORIES}
    enriched_errors: list[dict[str, Any]] = []

    def _record_item(
        spec: CategorySpec,
        word_obj: WordAlignment,
        pa: PhonemeAlignment,
        *,
        flagged: bool,
        predicted: str,
        margin: float,
        evidence_summary: str,
        acoustics: dict[str, float] | None = None,
    ) -> None:
        cat_tested[spec.id] += 1
        if not flagged:
            return
        anim_left = _sample_animation_left(
            pa.start_time,
            pa.end_time,
            tvs_raw=tvs_raw,
            tvs_11ch=tvs_11ch,
        )
        feedback_text = (
            f"Listen again to the end of '{word_obj.word}' — the /{pa.phoneme}/ was very quiet or dropped. {spec.description}"
            if predicted == "<deleted>"
            else f"Listen again to '{word_obj.word}' — your /{pa.phoneme}/ sounded closer to /{predicted}/. {spec.description}"
        )
        severity = "red" if margin < red_threshold else "yellow"
        err_index = len(enriched_errors)
        item: dict[str, Any] = {
            "error_index": err_index,
            "error_type": spec.id,
            "category_id": spec.id,
            "category_label": spec.title,
            "target_phoneme": pa.phoneme,
            "predicted_phoneme": predicted,
            "word_context": word_obj.word,
            "start_time": pa.start_time,
            "end_time": pa.end_time,
            "score": round(margin, 3),
            "severity": severity,
            "evidence_summary": evidence_summary,
            "student_feedback": feedback_text,
            "comparison_prompt": _comparison_prompt_for(spec.id, word_obj.word),
        }
        if acoustics:
            item["acoustics"] = acoustics
        if anim_left is not None:
            item["animation_left"] = anim_left
        enriched_errors.append(item)
        cat_flagged[spec.id].append(
            {
                "word": word_obj.word,
                "target_phoneme": pa.phoneme,
                "predicted_phoneme": predicted,
                "start_time": pa.start_time,
                "end_time": pa.end_time,
                "error_index": err_index,
                "severity": severity,
                "evidence_summary": evidence_summary,
                "student_feedback": item["student_feedback"],
                "comparison_prompt": item["comparison_prompt"],
                "acoustics": acoustics,
            }
        )

    spec_by_id = {spec.id: spec for spec in CATEGORIES}

    for word_obj in words:
        if getattr(word_obj, "not_reached", False):
            continue
        n_ph = len(word_obj.phonemes)
        for p_idx, pa in enumerate(word_obj.phonemes):
            mean_lp = _mean_log_probs(log_probs, pa.start_time, pa.end_time)
            target_id = ipa_to_id.get(pa.phoneme)
            if target_id is None:
                continue
            target_lp = float(mean_lp[target_id])

            contrast_rule = _CONTRAST_RULE_BY_PHONEME.get(pa.phoneme)
            if contrast_rule is not None:
                comp_group = contrast_rule.competitors_by_phoneme[pa.phoneme]
                comp_lp, comp_phone = _max_group_lp(mean_lp, ipa_to_id, comp_group)
                margin = target_lp - comp_lp
                flagged = margin < margin_threshold
                acoustics: dict[str, float] | None = None
                ac_note = ""
                if contrast_rule.include_acoustics:
                    acoustics = _extract_praat_vowel_acoustics(
                        praat_sound, pa.start_time, pa.end_time
                    )
                    if acoustics and acoustics.get("duration_ms"):
                        ac_note = f" ({acoustics['duration_ms']:.0f} ms)"
                evidence = (
                    f"Your /{pa.phoneme}/ sounded closer to /{comp_phone}/{ac_note}."
                    if flagged
                    else f"Clear /{pa.phoneme}/ {contrast_rule.kind_noun}{ac_note}."
                )
                _record_item(
                    spec_by_id[contrast_rule.category_id],
                    word_obj,
                    pa,
                    flagged=flagged,
                    predicted=comp_phone if flagged else pa.phoneme,
                    margin=margin,
                    evidence_summary=evidence,
                    acoustics=acoustics,
                )

            # 5. Final consonants & coda clusters (trailing obstruents in a word)
            is_coda_obstruent = pa.phoneme in _CODA_TARGET_PHONES and p_idx >= max(1, n_ph - 2)
            # Only treat penultimate phone as coda cluster member when trailing phone is also a consonant
            if p_idx == n_ph - 2 and n_ph >= 2:
                next_is_vowel = word_obj.phonemes[p_idx + 1].is_vowel
                if next_is_vowel:
                    is_coda_obstruent = False
            if is_coda_obstruent:
                s_f, e_f = _span_frames(pa.start_time, pa.end_time, int(log_probs.shape[0]))
                peak_target = (
                    float(np.max(log_probs[s_f:e_f, target_id])) if e_f > s_f else target_lp
                )
                blank_mean = float(mean_lp[blank_id])
                coda_margin = peak_target - blank_mean
                flagged = coda_margin < -coda_blank_margin
                suppressed_unreleased = False
                if (
                    flagged
                    and pa.phoneme in {"k", "p"}
                    and r5_badges is not None
                    and tvs_11ch is not None
                    and bypass_43d is not None
                    and "coda_kp_del" in r5_badges.badges
                ):
                    badge = r5_badges.evaluate_badge(
                        "coda_kp_del",
                        tvs_11ch,
                        bypass_43d,
                        s_f,
                        e_f,
                        target_phone=pa.phoneme,
                    )
                    if badge.status == "sealed_unreleased":
                        flagged = False
                        suppressed_unreleased = True
                if flagged:
                    evidence = f"The final /{pa.phoneme}/ sound was very quiet or dropped."
                elif suppressed_unreleased:
                    evidence = f"Quiet final /{pa.phoneme}/ hold detected."
                else:
                    evidence = f"Clear final /{pa.phoneme}/ sound."
                _record_item(
                    spec_by_id["final_clusters"],
                    word_obj,
                    pa,
                    flagged=flagged,
                    predicted="<deleted>" if flagged else pa.phoneme,
                    margin=coda_margin,
                    evidence_summary=evidence,
                )

    category_to_passage = {
        "voiceless_dental": "dental_fricatives",
        "voiced_dental": "dental_fricatives",
        "labiodental_glide": "labiodental_glide",
        "liquid_contrast": "liquid_contrast",
        "final_clusters": "final_clusters",
        "vowel_pairs": "vowel_pairs",
    }

    for word_obj in words:
        if getattr(word_obj, "not_reached", False):
            continue
        for err in enriched_errors:
            if err["word_context"] != word_obj.word:
                continue
            err_sev = str(
                err.get("severity") or ("red" if float(err["score"]) < red_threshold else "yellow")
            )
            err_start = float(err["start_time"])
            err_end = float(err["end_time"])
            for pa in word_obj.phonemes:
                if (
                    pa.phoneme == err["target_phoneme"]
                    and abs(err_start - pa.start_time) <= 0.015
                    and abs(err_end - pa.end_time) <= 0.015
                ):
                    pa.severity = merge_severity(getattr(pa, "severity", "clear"), err_sev)
                    if err["predicted_phoneme"] == "<deleted>" and (
                        pa.predicted_phoneme is None or pa.predicted_phoneme == pa.phoneme
                    ):
                        pa.predicted_phoneme = "<deleted>"

        syllables = getattr(word_obj, "syllables", None)
        if not syllables:
            continue
        for syl in syllables:
            n_target = len(syl.phonemes_target)
            if (
                not getattr(syl, "phoneme_severities", None)
                or len(syl.phoneme_severities) != n_target
            ):
                syl.phoneme_severities = ["clear"] * n_target

            syl_phs = [
                pa
                for pa in word_obj.phonemes
                if pa.start_time >= syl.start_time - 0.01 and pa.end_time <= syl.end_time + 0.01
            ]
            if len(syl_phs) == n_target:
                for idx, pa in enumerate(syl_phs):
                    syl.phoneme_severities[idx] = merge_severity(
                        syl.phoneme_severities[idx], getattr(pa, "severity", "clear")
                    )
                    if pa.predicted_phoneme == "<deleted>" and idx < len(syl.phonemes_predicted):
                        syl.phonemes_predicted[idx] = "<deleted>"

            for err in enriched_errors:
                if (
                    err["word_context"] == word_obj.word
                    and float(err["start_time"]) >= syl.start_time - 0.01
                    and float(err["end_time"]) <= syl.end_time + 0.01
                ):
                    err_sev = str(
                        err.get("severity")
                        or ("red" if float(err["score"]) < red_threshold else "yellow")
                    )
                    syl.severity = merge_severity(syl.severity, err_sev)
                    if len(syl_phs) != n_target:
                        for idx, target_p in enumerate(syl.phonemes_target):
                            if target_p == err["target_phoneme"]:
                                syl.phoneme_severities[idx] = merge_severity(
                                    syl.phoneme_severities[idx], err_sev
                                )
                                break

            for ph_sev in syl.phoneme_severities:
                syl.severity = merge_severity(syl.severity, ph_sev)

    categories_payload: list[dict[str, Any]] = []
    weakness_summary: list[dict[str, Any]] = []
    for spec in CATEGORIES:
        flagged_items = cat_flagged[spec.id]
        tested = cat_tested[spec.id]
        status = _category_status(len(flagged_items), tested)
        summary_note = (
            "Listen again to the highlighted words. Compare them with the reference."
            if flagged_items
            else (
                "This text did not check this sound."
                if tested == 0
                else "No practice points found for this sound. You can still listen again."
            )
        )
        categories_payload.append(
            {
                "id": spec.id,
                "title": spec.title,
                "contrast": spec.contrast,
                "description": spec.description,
                "status": status,
                "tested_count": tested,
                "flagged_count": len(flagged_items),
                "summary": summary_note,
                "flagged_words": flagged_items,
            }
        )
        if flagged_items:
            word_names = ", ".join(dict.fromkeys(str(item["word"]) for item in flagged_items[:4]))
            weakness_summary.append(
                {
                    "category_id": spec.id,
                    "title": spec.title,
                    "contrast": spec.contrast,
                    "flagged_count": len(flagged_items),
                    "drill_passage_id": category_to_passage.get(spec.id, "full_diagnostic"),
                    "summary_text": f"{spec.title}: listen again to {word_names}. {spec.description}",
                    "sample_word": flagged_items[0],
                }
            )

    weakness_summary.sort(key=lambda x: int(x["flagged_count"]), reverse=True)

    diagnostics_payload = {
        "status": "available",
        "disclaimer": DISCLAIMER_TEXT,
        "categories": categories_payload,
        "weakness_summary": weakness_summary,
        "flagged_count": len(enriched_errors),
    }
    return diagnostics_payload, enriched_errors
