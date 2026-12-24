"""Orthographic syllabification, beat-aligned phrase building, and fallback TTS."""

from __future__ import annotations

import io
import re
from typing import Any, cast

import numpy as np
from scipy.io import wavfile as scipy_wavfile
from scipy.signal import butter, sosfiltfilt

_FUNCTION_WORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "the",
        "to",
        "of",
        "in",
        "on",
        "at",
        "for",
        "with",
        "and",
        "or",
        "but",
        "if",
        "is",
        "was",
        "are",
        "were",
        "be",
        "been",
        "we",
        "you",
        "they",
        "it",
        "he",
        "she",
        "i",
        "that",
        "as",
        "by",
        "from",
    }
)
_ONSET_DIGRAPHS: frozenset[str] = frozenset(
    {
        "bl",
        "br",
        "ch",
        "cl",
        "cr",
        "dr",
        "fl",
        "fr",
        "gl",
        "gr",
        "ph",
        "pl",
        "pr",
        "qu",
        "sc",
        "sh",
        "sk",
        "sl",
        "sm",
        "sn",
        "sp",
        "st",
        "sw",
        "th",
        "tr",
        "tw",
        "wh",
        "wr",
    }
)
_TWO_CHAR_ONSETS: frozenset[str] = frozenset({"ch", "sh", "th", "ph", "wh", "qu"})


def _find_vowel_runs(word: str) -> list[tuple[int, int]]:
    """Locate contiguous vowel nuclei runs in an English word."""
    vowels = set("aeiouyAEIOUY")
    runs: list[tuple[int, int]] = []
    n = len(word)
    i = 0
    while i < n:
        ch = word[i]
        is_vowel = ch in vowels and not (
            ch in {"y", "Y"} and i == 0 and i + 1 < n and word[i + 1] in vowels
        )
        if not is_vowel:
            i += 1
            continue
        start = i
        while i < n and word[i] in vowels:
            i += 1
        runs.append((start, i))

    if len(runs) >= 2:
        last_start, last_end = runs[-1]
        tail = word[last_start:last_end].lower()
        is_syllabic_le = (
            last_end == n
            and tail == "e"
            and last_start >= 2
            and word[last_start - 1].lower() == "l"
            and word[last_start - 2].lower() not in set("aeiouylrw")
        )
        if last_end == n and tail == "e" and not is_syllabic_le:
            runs.pop()
    return runs


def _consonant_split_index(e_curr: int, s_next: int, cons: str) -> int:
    c_len = len(cons)
    if c_len <= 1:
        return e_curr
    if c_len == 2:
        return e_curr if cons.lower() in _TWO_CHAR_ONSETS else e_curr + 1
    return s_next - 2 if cons[-2:].lower() in _ONSET_DIGRAPHS else s_next - 1


def _split_word_into_syllables(word: str) -> list[str]:
    """Split a single alphabetic word into orthographic syllables."""
    clean = re.sub(r"[^A-Za-z']", "", word)
    if not clean:
        return []
    runs = _find_vowel_runs(clean)
    if len(runs) <= 1:
        return [clean]
    boundaries = [0]
    for idx in range(len(runs) - 1):
        _, e_curr = runs[idx]
        s_next, _ = runs[idx + 1]
        boundaries.append(_consonant_split_index(e_curr, s_next, clean[e_curr:s_next]))
    boundaries.append(len(clean))
    return [
        part
        for k in range(len(boundaries) - 1)
        if (part := clean[boundaries[k] : boundaries[k + 1]])
    ]


def _split_onset_and_rhyme(syllable: str) -> tuple[str, str]:
    """Split a syllable into lowercase consonant onset (`pre`) and vowel+coda (`vowel`)."""
    clean = re.sub(r"[^A-Za-z']", "", syllable)
    if not clean:
        return "", syllable
    vowels = set("aeiouyAEIOUY")
    for idx, ch in enumerate(clean):
        if ch in {"y", "Y"} and idx == 0 and idx + 1 < len(clean) and clean[idx + 1] in vowels:
            continue
        if ch in vowels:
            return clean[:idx].lower(), clean[idx:]
    return "", clean


def _syllable_dicts_for_token(token: str) -> list[dict[str, Any]]:
    m = re.match(r"^([A-Za-z'-]+)(.*)$", token)
    if not m:
        return []
    word_part, punct = m.group(1), m.group(2)
    explicit_chunks = [c for c in word_part.split("-") if re.sub(r"[^A-Za-z']", "", c)]
    if not explicit_chunks:
        return []

    is_func = re.sub(r"[^A-Za-z']", "", word_part).lower() in _FUNCTION_WORDS
    has_pause = any(p in punct for p in ("...", ",", ";", ".", "?", "!", ":", "—", "--"))
    has_ellipsis = "..." in punct
    word_syllables = (
        [re.sub(r"[^A-Za-z']", "", c) for c in explicit_chunks]
        if len(explicit_chunks) > 1
        else _split_word_into_syllables(explicit_chunks[0])
    )
    out: list[dict[str, Any]] = []
    for idx, syl_raw in enumerate(word_syllables):
        is_last = idx == len(word_syllables) - 1
        pre, vowel = _split_onset_and_rhyme(syl_raw)
        display_text = (
            f"{syl_raw}-" if not is_last else (f"{syl_raw}..." if has_ellipsis else syl_raw)
        )
        out.append(
            {
                "text": display_text,
                "pre": pre,
                "vowel": vowel,
                "is_function_word": bool(is_func and len(word_syllables) == 1),
                "has_pause_after": bool(is_last and has_pause),
            }
        )
    return out


def syllabify_english_text(text: str) -> list[dict[str, Any]]:
    """Split English text into syllable dicts with onset, vowel nucleus, function flag, and pauses."""
    syllables: list[dict[str, Any]] = []
    for token in re.findall(r"[A-Za-z'-]+[^\sA-Za-z'-]*", text):
        syllables.extend(_syllable_dicts_for_token(token))
    if not syllables:
        fallback = text.strip() or "AH"
        syllables.append(
            {
                "text": fallback,
                "pre": "",
                "vowel": fallback,
                "is_function_word": False,
                "has_pause_after": False,
            }
        )
    return syllables


def _map_orthography_to_timing(
    orth: list[dict[str, Any]],
    details: list[dict[str, Any]],
) -> dict[str, list[Any]]:
    n_syl = len(orth)
    mapped_times: list[float] = []
    mapped_pre_sec: list[float] = []
    mapped_v_sec: list[float] = []
    mapped_prom: list[float] = []
    mapped_stressed: list[bool] = []
    mapped_pitch_st: list[float] = []

    if details:
        m_det = len(details)
        for i, item in enumerate(orth):
            pos = (i * (m_det - 1) / max(1, n_syl - 1)) if n_syl > 1 and m_det > 1 else 0.0
            lo_idx = min(m_det - 1, int(np.floor(pos)))
            hi_idx = min(m_det - 1, int(np.ceil(pos)))
            frac = pos - lo_idx
            d_lo, d_hi = details[lo_idx], details[hi_idx]

            def _interp(key: str, default: float, d_lo=d_lo, d_hi=d_hi, frac=frac) -> float:
                return float(
                    (1.0 - frac) * float(d_lo.get(key, default))
                    + frac * float(d_hi.get(key, default))
                )

            prom = _interp("prominence", 0.5)
            p_st = _interp("pitch_st", 0.0)
            ac_stress = bool(d_lo.get("is_stressed") if frac < 0.5 else d_hi.get("is_stressed"))
            if item["is_function_word"]:
                is_stressed = False
                prom = min(prom, 0.28)
                p_st = min(p_st, -0.8)
            else:
                is_stressed = ac_stress or (not item["text"].endswith("-") and prom >= 0.48)
            mapped_times.append(_interp("p_center_time", 0.2))
            mapped_pre_sec.append(_interp("pre_duration", 0.03) if item["pre"] else 0.0)
            mapped_v_sec.append(_interp("vowel_duration", 0.14))
            mapped_prom.append(prom)
            mapped_stressed.append(is_stressed)
            mapped_pitch_st.append(p_st)
    else:
        cursor_t = 0.18
        for i, item in enumerate(orth):
            is_stressed = not item["is_function_word"] and (i % 2 == 0 or i == n_syl - 1)
            v_s = 0.22 if is_stressed else 0.11
            mapped_times.append(cursor_t)
            mapped_pre_sec.append((0.05 if is_stressed else 0.03) if item["pre"] else 0.0)
            mapped_v_sec.append(v_s)
            mapped_prom.append(0.88 if is_stressed else 0.20)
            mapped_stressed.append(is_stressed)
            mapped_pitch_st.append(3.0 if is_stressed else -1.4)
            cursor_t += v_s + (0.24 if item["has_pause_after"] else 0.08)

    if not any(mapped_stressed) and n_syl > 0:
        best_idx = max(
            range(n_syl), key=lambda idx: (not orth[idx]["is_function_word"], mapped_prom[idx])
        )
        mapped_stressed[best_idx] = True
        mapped_prom[best_idx] = max(0.82, mapped_prom[best_idx])

    return {
        "times": mapped_times,
        "pre_sec": mapped_pre_sec,
        "v_sec": mapped_v_sec,
        "prom": mapped_prom,
        "stressed": mapped_stressed,
        "pitch_st": mapped_pitch_st,
    }


def _format_syllable_label(raw_text: str, raw_vowel: str, *, is_stressed: bool) -> tuple[str, str]:
    if not is_stressed:
        return raw_text, raw_vowel.lower()
    has_hyph = raw_text.endswith("-")
    has_ell = raw_text.endswith("...")
    core = re.sub(r"[-.]+$", "", raw_text).upper()
    syl_text = f"{core}-" if has_hyph else (f"{core}..." if has_ell else core)
    return syl_text, raw_vowel.upper()


def _find_pause_gate(
    orth: list[dict[str, Any]],
    phrase_syllables: list[dict[str, Any]],
) -> dict[str, Any] | None:
    for idx in range(len(orth) - 1):
        if not orth[idx]["has_pause_after"]:
            continue
        cur_s, nxt_s = phrase_syllables[idx], phrase_syllables[idx + 1]
        g_start = round(min(3.60, float(cur_s["beat"]) + float(cur_s["dur"])), 2)
        g_end = round(max(g_start + 0.18, float(nxt_s["beat"]) - 0.02), 2)
        if g_end > g_start:
            return {
                "startBeat": g_start,
                "endBeat": min(3.88, g_end),
                "label": "|| Phrase Pause Gate",
            }
    return None


def _build_metric_feet(phrase_syllables: list[dict[str, Any]]) -> list[dict[str, Any]]:
    stressed_indices = [i for i, s in enumerate(phrase_syllables) if not s["isGhost"]]
    if not stressed_indices:
        return []
    feet: list[dict[str, Any]] = []
    first_st = stressed_indices[0]
    if first_st > 0:
        pickup_text = " ".join(str(phrase_syllables[k]["text"]) for k in range(first_st))
        feet.append(
            {
                "label": f"Pickup: {pickup_text}",
                "startBeat": 0.0,
                "endBeat": round(float(phrase_syllables[first_st]["beat"]), 2),
            }
        )
    for f_num, st_idx in enumerate(stressed_indices, start=1):
        next_st_idx = (
            stressed_indices[f_num] if f_num < len(stressed_indices) else len(phrase_syllables)
        )
        start_b = 0.0 if (f_num == 1 and first_st == 0) else float(phrase_syllables[st_idx]["beat"])
        end_b = (
            4.0
            if next_st_idx >= len(phrase_syllables)
            else float(phrase_syllables[next_st_idx]["beat"])
        )
        foot_words = " ".join(str(phrase_syllables[k]["text"]) for k in range(st_idx, next_st_idx))
        feet.append(
            {
                "label": f"Foot {f_num}: {foot_words}",
                "startBeat": round(start_b, 2),
                "endBeat": round(max(start_b + 0.2, end_b), 2),
            }
        )
    return feet


def build_prosody_phrase_from_text_and_analysis(
    target_text: str,
    analysis: dict[str, Any],
) -> dict[str, Any]:
    """Align orthographic syllables with analyzed acoustic syllable details onto a 4.0-beat bar."""
    orth = syllabify_english_text(target_text)
    details: list[dict[str, Any]] = list(analysis.get("syllable_details") or [])
    n_syl = len(orth)
    target_beats = 4.0
    mapped = _map_orthography_to_timing(orth, details)

    first_t = max(0.0, mapped["times"][0] - 0.10)
    last_end_t = max(first_t + 0.40, mapped["times"][-1] + mapped["v_sec"][-1] + 0.10)
    scale = (target_beats - 0.34) / max(0.40, last_end_t - first_t)

    phrase_syllables: list[dict[str, Any]] = []
    min_next_beat = 0.16
    min_step = min(0.12, 3.50 / max(1, n_syl))
    for idx, item in enumerate(orth):
        is_stressed = bool(mapped["stressed"][idx])
        raw_beat = 0.16 + (mapped["times"][idx] - first_t) * scale
        max_allowed = 3.82 - (n_syl - 1 - idx) * min_step
        beat = round(float(max(min_next_beat, min(max_allowed, raw_beat))), 2)
        dur = round(
            float(max(0.24 if is_stressed else 0.10, min(0.54, mapped["v_sec"][idx] * scale))), 2
        )
        pause_step = min(0.22, min_step * 1.5) if item["has_pause_after"] else 0.02
        next_step = max(min_step, min(dur * 0.85, min_step * 2.0))
        min_next_beat = round(min(3.86, beat + next_step + pause_step), 2)
        pre_dur = (
            round(float(max(0.03, min(0.12, mapped["pre_sec"][idx] * scale))), 2)
            if item["pre"]
            else 0.0
        )
        syl_text, vowel_str = _format_syllable_label(
            str(item["text"]), str(item["vowel"]), is_stressed=is_stressed
        )
        phrase_syllables.append(
            {
                "index": idx,
                "text": syl_text,
                "pre": str(item["pre"]),
                "preDur": pre_dur,
                "vowel": vowel_str,
                "beat": beat,
                "dur": dur,
                "stress": round(float(mapped["prom"][idx]), 2),
                "pitchST": round(float(mapped["pitch_st"][idx]), 1),
                "isGhost": not is_stressed,
                "isFinal": bool(idx == n_syl - 1 or item["has_pause_after"]),
            }
        )

    return {
        "id": "custom",
        "title": target_text.strip(),
        "vibeLabel": "Custom Target Sentence",
        "bpm": 88,
        "pauseGate": _find_pause_gate(orth, phrase_syllables),
        "feet": _build_metric_feet(phrase_syllables),
        "syllables": phrase_syllables,
    }


def _build_fallback_events(
    orth: list[dict[str, Any]],
) -> tuple[list[tuple[float, float, float, float, float]], float]:
    n_syl = len(orth)
    events: list[tuple[float, float, float, float, float]] = []
    cursor = 0.16
    seen_stressed_in_word = False
    for idx, item in enumerate(orth):
        if not (idx > 0 and str(orth[idx - 1]["text"]).endswith("-")):
            seen_stressed_in_word = False
        is_stressed = not item["is_function_word"] and not seen_stressed_in_word
        if is_stressed:
            seen_stressed_in_word = True
        pre_dur = (0.045 if is_stressed else 0.025) if item["pre"] else 0.0
        v_dur = 0.21 if is_stressed else 0.09
        if idx == n_syl - 1 or item["has_pause_after"]:
            v_dur += 0.05
        declination = 12.0 * (idx / max(1, n_syl - 1))
        f0 = (152.0 - declination) if is_stressed else (122.0 - 0.6 * declination)
        amp = 0.72 if is_stressed else 0.36
        v_start = cursor + pre_dur
        events.append((v_start, v_dur, f0, amp, pre_dur))
        cursor = v_start + v_dur + (0.28 if item["has_pause_after"] else 0.085)
    return events, max(0.8, cursor + 0.22)


def _render_fallback_event(
    y: np.ndarray,
    event: tuple[float, float, float, float, float],
    sample_rate: int,
    rng: np.random.Generator,
) -> None:
    v_start, v_dur, f0, amp, pre_dur = event
    n_samples = len(y)
    if pre_dur > 0.0:
        p_idx = max(0, int(round((v_start - pre_dur) * sample_rate)))
        n_p = max(1, int(round(pre_dur * sample_rate)))
        if p_idx + n_p <= n_samples:
            sos_c = butter(
                3,
                [3600.0 / (0.5 * sample_rate), min(0.95, 7200.0 / (0.5 * sample_rate))],
                btype="bandpass",
                output="sos",
            )
            cons_sig = cast(np.ndarray, sosfiltfilt(sos_c, rng.standard_normal(n_p)))
            cons_sig /= max(float(np.max(np.abs(cons_sig))), 1e-6)
            y[p_idx : p_idx + n_p] += 0.20 * amp * cons_sig

    s_idx = int(round(v_start * sample_rate))
    n_v = max(1, int(round(v_dur * sample_rate)))
    if s_idx + n_v > n_samples:
        return
    f0_curve = f0 * (1.0 + 0.04 * np.sin(np.pi * np.linspace(0.0, 1.0, n_v)))
    phase = 2.0 * np.pi * np.cumsum(f0_curve) / sample_rate
    sig = np.zeros(n_v, dtype=np.float64)
    for h in range(1, 16):
        if h * f0 >= 3200.0:
            break
        sig += (1.0 / (h**0.68)) * np.sin(h * phase)

    sos_v = butter(
        3,
        [320.0 / (0.5 * sample_rate), 2400.0 / (0.5 * sample_rate)],
        btype="bandpass",
        output="sos",
    )
    sig = cast(np.ndarray, sosfiltfilt(sos_v, sig))
    sig /= max(float(np.max(np.abs(sig))), 1e-6)
    env = np.ones(n_v, dtype=np.float64)
    atk = min(int(0.018 * sample_rate), max(2, n_v // 4))
    rel = min(int(0.028 * sample_rate), max(2, n_v // 3))
    env[:atk] = 0.5 * (1.0 - np.cos(np.pi * np.arange(atk) / atk))
    env[-rel:] = 0.5 * (1.0 + np.cos(np.pi * np.arange(rel) / rel))
    y[s_idx : s_idx + n_v] += amp * sig * env


def _synthesize_fallback_prosody_wav(target_text: str, sample_rate: int = 16000) -> bytes:
    """Synthesize a clean 16kHz mono WAV reference with stress-timed vowel formants and F0 contour."""
    events, total_dur = _build_fallback_events(syllabify_english_text(target_text))
    y = np.zeros(int(round(total_dur * sample_rate)), dtype=np.float64)
    rng = np.random.default_rng(42)
    for event in events:
        _render_fallback_event(y, event, sample_rate, rng)
    y = np.clip(y, -0.96, 0.96)
    buf = io.BytesIO()
    scipy_wavfile.write(buf, sample_rate, (y * 32767.0).astype(np.int16))
    return buf.getvalue()
