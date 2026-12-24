"""Six-category pronunciation diagnostics combining CTC posteriors, Praat formants, and R6 cues."""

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
from src.models.diagnostic_rules import (
    _CATEGORY_TO_PASSAGE,
    _CODA_TARGET_PHONES,
    _CONTRAST_RULE_BY_PHONEME,
    _VOWEL_PAIR_PROMPTS,
)
from src.models.diagnostic_rules import (
    CATEGORIES as CATEGORIES,
)
from src.models.diagnostic_rules import (
    DISCLAIMER_TEXT as DISCLAIMER_TEXT,
)
from src.models.diagnostic_rules import (
    FRAME_RATE_HZ as FRAME_RATE_HZ,
)
from src.models.diagnostic_rules import (
    CategorySpec as CategorySpec,
)
from src.models.realization_badges import RealizationBadges

logger = logging.getLogger(__name__)


@dataclass
class _DiagnosticContext:
    log_probs: np.ndarray
    ipa_to_id: dict[str, int]
    blank_id: int
    praat_sound: parselmouth.Sound | None
    tvs_raw: np.ndarray | None
    tvs_11ch: np.ndarray | None
    bypass_43d: np.ndarray | None
    realization_badges: RealizationBadges | None
    margin_threshold: float
    coda_blank_margin: float
    red_threshold: float
    spec_by_id: dict[str, CategorySpec]
    cat_tested: dict[str, int]
    cat_flagged: dict[str, list[dict[str, Any]]]
    enriched_errors: list[dict[str, Any]]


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
        f1_vals = [float(v) for t in xs if math.isfinite(v := formant.get_value_at_time(1, t))]
        f2_vals = [float(v) for t in xs if math.isfinite(v := formant.get_value_at_time(2, t))]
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
    """Sample median articulatory channels over an aligned span for modal display."""
    tvs = tvs_11ch[:, :9] if tvs_11ch is not None else tvs_raw
    if tvs is None or len(tvs) == 0:
        return None
    s, e = _span_frames(start_time, end_time, len(tvs))
    if e <= s:
        return None
    return {
        "normalization": "speaker_z_normalized",
        "values": [round(float(v), 4) for v in np.median(tvs[s:e], axis=0)],
    }


def _comparison_prompt_for(category_id: str, word: str) -> str:
    if category_id == "vowel_pairs":
        return _VOWEL_PAIR_PROMPTS.get(word.lower(), word)
    return word


def _category_status(flagged_count: int, tested_count: int) -> str:
    if tested_count == 0:
        return "not_tested"
    if flagged_count >= 2:
        return "needs_focus"
    if flagged_count == 1:
        return "watch"
    return "clear"


def _record_item(
    ctx: _DiagnosticContext,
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
    ctx.cat_tested[spec.id] += 1
    if not flagged:
        return
    anim_left = _sample_animation_left(
        pa.start_time, pa.end_time, tvs_raw=ctx.tvs_raw, tvs_11ch=ctx.tvs_11ch
    )
    feedback_text = (
        f"Listen again to the end of '{word_obj.word}' — the /{pa.phoneme}/ was very quiet or dropped. {spec.description}"
        if predicted == "<deleted>"
        else f"Listen again to '{word_obj.word}' — your /{pa.phoneme}/ sounded closer to /{predicted}/. {spec.description}"
    )
    severity = "red" if margin < ctx.red_threshold else "yellow"
    err_index = len(ctx.enriched_errors)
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
    ctx.enriched_errors.append(item)
    ctx.cat_flagged[spec.id].append(
        {
            "word": word_obj.word,
            "target_phoneme": pa.phoneme,
            "predicted_phoneme": predicted,
            "start_time": pa.start_time,
            "end_time": pa.end_time,
            "error_index": err_index,
            "severity": severity,
            "evidence_summary": evidence_summary,
            "student_feedback": feedback_text,
            "comparison_prompt": item["comparison_prompt"],
            "acoustics": acoustics,
        }
    )


def _check_contrast(
    ctx: _DiagnosticContext,
    word_obj: WordAlignment,
    pa: PhonemeAlignment,
    mean_lp: np.ndarray,
    target_lp: float,
) -> None:
    rule = _CONTRAST_RULE_BY_PHONEME.get(pa.phoneme)
    if rule is None:
        return
    comp_lp, comp_phone = _max_group_lp(
        mean_lp, ctx.ipa_to_id, rule.competitors_by_phoneme[pa.phoneme]
    )
    margin = target_lp - comp_lp
    flagged = margin < ctx.margin_threshold
    acoustics: dict[str, float] | None = None
    ac_note = ""
    if rule.include_acoustics:
        acoustics = _extract_praat_vowel_acoustics(ctx.praat_sound, pa.start_time, pa.end_time)
        if acoustics and acoustics.get("duration_ms"):
            ac_note = f" ({acoustics['duration_ms']:.0f} ms)"
    evidence = (
        f"Your /{pa.phoneme}/ sounded closer to /{comp_phone}/{ac_note}."
        if flagged
        else f"Clear /{pa.phoneme}/ {rule.kind_noun}{ac_note}."
    )
    _record_item(
        ctx,
        ctx.spec_by_id[rule.category_id],
        word_obj,
        pa,
        flagged=flagged,
        predicted=comp_phone if flagged else pa.phoneme,
        margin=margin,
        evidence_summary=evidence,
        acoustics=acoustics,
    )


def _check_coda_obstruent(
    ctx: _DiagnosticContext,
    word_obj: WordAlignment,
    p_idx: int,
    pa: PhonemeAlignment,
    mean_lp: np.ndarray,
    target_id: int,
    target_lp: float,
) -> None:
    n_ph = len(word_obj.phonemes)
    if pa.phoneme not in _CODA_TARGET_PHONES or p_idx < max(1, n_ph - 2):
        return
    # Only treat penultimate phone as coda cluster member when trailing phone is also a consonant.
    if p_idx == n_ph - 2 and n_ph >= 2 and word_obj.phonemes[p_idx + 1].is_vowel:
        return
    s_f, e_f = _span_frames(pa.start_time, pa.end_time, int(ctx.log_probs.shape[0]))
    peak_target = float(np.max(ctx.log_probs[s_f:e_f, target_id])) if e_f > s_f else target_lp
    coda_margin = peak_target - float(mean_lp[ctx.blank_id])
    flagged = coda_margin < -ctx.coda_blank_margin
    suppressed = False
    if (
        flagged
        and pa.phoneme in {"k", "p"}
        and ctx.realization_badges is not None
        and ctx.tvs_11ch is not None
        and ctx.bypass_43d is not None
        and "coda_kp_del" in ctx.realization_badges.badges
    ):
        badge = ctx.realization_badges.evaluate_badge(
            "coda_kp_del", ctx.tvs_11ch, ctx.bypass_43d, s_f, e_f, target_phone=pa.phoneme
        )
        if badge.status == "sealed_unreleased":
            flagged = False
            suppressed = True
    if flagged:
        evidence = f"The final /{pa.phoneme}/ sound was very quiet or dropped."
    elif suppressed:
        evidence = f"Quiet final /{pa.phoneme}/ hold detected."
    else:
        evidence = f"Clear final /{pa.phoneme}/ sound."
    _record_item(
        ctx,
        ctx.spec_by_id["final_clusters"],
        word_obj,
        pa,
        flagged=flagged,
        predicted="<deleted>" if flagged else pa.phoneme,
        margin=coda_margin,
        evidence_summary=evidence,
    )


def _apply_err_to_phonemes(
    word_obj: WordAlignment,
    err: dict[str, Any],
    red_threshold: float,
) -> None:
    err_sev = str(
        err.get("severity") or ("red" if float(err["score"]) < red_threshold else "yellow")
    )
    err_start, err_end = float(err["start_time"]), float(err["end_time"])
    for pa in word_obj.phonemes:
        matches = (
            pa.phoneme == err["target_phoneme"]
            and abs(err_start - pa.start_time) <= 0.015
            and abs(err_end - pa.end_time) <= 0.015
        )
        if not matches:
            continue
        pa.severity = merge_severity(getattr(pa, "severity", "clear"), err_sev)
        if err["predicted_phoneme"] == "<deleted>" and (
            pa.predicted_phoneme is None or pa.predicted_phoneme == pa.phoneme
        ):
            pa.predicted_phoneme = "<deleted>"


def _propagate_syllable_severities(
    word_obj: WordAlignment,
    word_errors: list[dict[str, Any]],
    red_threshold: float,
) -> None:
    syllables = getattr(word_obj, "syllables", None)
    if not syllables:
        return
    for syl in syllables:
        n_target = len(syl.phonemes_target)
        if not getattr(syl, "phoneme_severities", None) or len(syl.phoneme_severities) != n_target:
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
        _apply_errors_to_syllable(syl, word_errors, len(syl_phs) != n_target, red_threshold)
        for ph_sev in syl.phoneme_severities:
            syl.severity = merge_severity(syl.severity, ph_sev)


def _apply_errors_to_syllable(
    syl: Any,
    word_errors: list[dict[str, Any]],
    fallback_match: bool,
    red_threshold: float,
) -> None:
    for err in word_errors:
        in_span = (
            float(err["start_time"]) >= syl.start_time - 0.01
            and float(err["end_time"]) <= syl.end_time + 0.01
        )
        if not in_span:
            continue
        err_sev = str(
            err.get("severity") or ("red" if float(err["score"]) < red_threshold else "yellow")
        )
        syl.severity = merge_severity(syl.severity, err_sev)
        if not fallback_match:
            continue
        for idx, target_p in enumerate(syl.phonemes_target):
            if target_p == err["target_phoneme"]:
                syl.phoneme_severities[idx] = merge_severity(syl.phoneme_severities[idx], err_sev)
                break


def _build_categories_summary(
    cat_tested: dict[str, int],
    cat_flagged: dict[str, list[dict[str, Any]]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    categories_payload: list[dict[str, Any]] = []
    weakness_summary: list[dict[str, Any]] = []
    for spec in CATEGORIES:
        flagged_items = cat_flagged[spec.id]
        tested = cat_tested[spec.id]
        if flagged_items:
            summary_note = "Listen again to the highlighted words. Compare them with the reference."
        elif tested == 0:
            summary_note = "This text did not check this sound."
        else:
            summary_note = "No practice points found for this sound. You can still listen again."
        categories_payload.append(
            {
                "id": spec.id,
                "title": spec.title,
                "contrast": spec.contrast,
                "description": spec.description,
                "status": _category_status(len(flagged_items), tested),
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
                    "drill_passage_id": _CATEGORY_TO_PASSAGE.get(spec.id, "full_diagnostic"),
                    "summary_text": f"{spec.title}: listen again to {word_names}. {spec.description}",
                    "sample_word": flagged_items[0],
                }
            )
    weakness_summary.sort(key=lambda x: int(x["flagged_count"]), reverse=True)
    return categories_payload, weakness_summary


def evaluate_pronunciation_diagnostics(
    alignment_result: AlignmentResult,
    *,
    praat_sound: parselmouth.Sound | None = None,
    tvs_raw: np.ndarray | None = None,
    tvs_11ch: np.ndarray | None = None,
    bypass_43d: np.ndarray | None = None,
    realization_badges: RealizationBadges | None = None,
    margin_threshold: float = -1.2,
    coda_blank_margin: float = 1.4,
    red_threshold: float = DEFAULT_GOP_ERROR_THRESHOLD,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Evaluate 6 learner-weakness categories and produce enriched UI error entries."""
    log_probs = alignment_result.log_probs
    ctx = _DiagnosticContext(
        log_probs=log_probs,
        ipa_to_id=alignment_result.ipa_to_id,
        blank_id=int(log_probs.shape[1] - 1),
        praat_sound=praat_sound,
        tvs_raw=tvs_raw,
        tvs_11ch=tvs_11ch,
        bypass_43d=bypass_43d,
        realization_badges=realization_badges,
        margin_threshold=margin_threshold,
        coda_blank_margin=coda_blank_margin,
        red_threshold=red_threshold,
        spec_by_id={spec.id: spec for spec in CATEGORIES},
        cat_tested={spec.id: 0 for spec in CATEGORIES},
        cat_flagged={spec.id: [] for spec in CATEGORIES},
        enriched_errors=[],
    )
    words: list[WordAlignment] = alignment_result.alignment.words

    for word_obj in words:
        if getattr(word_obj, "not_reached", False):
            continue
        for p_idx, pa in enumerate(word_obj.phonemes):
            target_id = ctx.ipa_to_id.get(pa.phoneme)
            if target_id is None:
                continue
            mean_lp = _mean_log_probs(log_probs, pa.start_time, pa.end_time)
            target_lp = float(mean_lp[target_id])
            _check_contrast(ctx, word_obj, pa, mean_lp, target_lp)
            _check_coda_obstruent(ctx, word_obj, p_idx, pa, mean_lp, target_id, target_lp)

    for word_obj in words:
        if getattr(word_obj, "not_reached", False):
            continue
        word_errors = [e for e in ctx.enriched_errors if e["word_context"] == word_obj.word]
        for err in word_errors:
            _apply_err_to_phonemes(word_obj, err, red_threshold)
        _propagate_syllable_severities(word_obj, word_errors, red_threshold)

    categories_payload, weakness_summary = _build_categories_summary(
        ctx.cat_tested, ctx.cat_flagged
    )
    return (
        {
            "status": "available",
            "disclaimer": DISCLAIMER_TEXT,
            "categories": categories_payload,
            "weakness_summary": weakness_summary,
            "flagged_count": len(ctx.enriched_errors),
        },
        ctx.enriched_errors,
    )
