"""Offline target-passage detection from mHuBERT-147 + ctc_v1 frame posteriors."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from src.models.diagnostic_passages import DiagnosticPassage, all_known_passages
from src.models.g2p import OfflineEnglishG2P


@dataclass(frozen=True)
class PassageMatch:
    """Best matching curated passage decoded from speech posteriors."""

    passage: DiagnosticPassage
    confidence: float
    margin: float
    matched_prefix_words: int
    total_words: int


def decode_greedy_ctc_phones(
    log_probs: np.ndarray,
    id_to_ipa: dict[int, str],
    blank_id: int = 45,
) -> list[str]:
    """Greedy CTC collapse removing repeats, blanks, and silence tokens."""
    if log_probs.ndim != 2 or log_probs.shape[0] == 0:
        return []
    frame_ids = np.argmax(log_probs, axis=1)
    phones: list[str] = []
    prev_id = -1
    for raw_id in frame_ids:
        tok_id = int(raw_id)
        if tok_id == prev_id:
            continue
        prev_id = tok_id
        if tok_id == blank_id:
            continue
        phone = id_to_ipa.get(tok_id)
        if not phone or phone == "sil":
            continue
        phones.append(phone)
    return phones


def _passage_token_layout(
    text: str,
    ipa_to_id: dict[str, int],
    g2p: OfflineEnglishG2P,
) -> tuple[list[str], list[int]]:
    cand_phones: list[str] = []
    word_end_counts: list[int] = []
    for wp in g2p.text_to_words(text):
        for phone in wp.phonemes:
            if phone in ipa_to_id:
                cand_phones.append(phone)
        word_end_counts.append(len(cand_phones))
    return cand_phones, word_end_counts


def score_passage_phones(
    obs_phones: list[str],
    cand_phones: list[str],
    word_end_counts: list[int],
) -> tuple[float, int]:
    """Compute normalized phoneme edit similarity over full text and word prefixes."""
    n_obs = len(obs_phones)
    n_cand = len(cand_phones)
    if n_obs == 0 or n_cand == 0:
        return 0.0, 0

    # One Levenshtein pass exposes edit distances to every candidate prefix cand[:j].
    prev = list(range(n_cand + 1))
    for i, obs_p in enumerate(obs_phones, start=1):
        curr = [i] + [0] * n_cand
        for j, cand_p in enumerate(cand_phones, start=1):
            sub_cost = prev[j - 1] if obs_p == cand_p else prev[j - 1] + 1
            del_cost = prev[j] + 1
            ins_cost = curr[j - 1] + 1
            curr[j] = min(sub_cost, del_cost, ins_cost)
        prev = curr

    total_words = len(word_end_counts)
    full_sim = max(0.0, 1.0 - prev[n_cand] / float(max(n_obs, n_cand)))
    best_score = full_sim
    matched_words = total_words

    min_prefix_phones = max(4, int(0.5 * n_obs))
    for w_idx, end_tok in enumerate(word_end_counts[:-1], start=1):
        if total_words >= 2 and w_idx < 2:
            continue
        if end_tok < min_prefix_phones:
            continue
        prefix_sim = max(0.0, 1.0 - prev[end_tok] / float(max(n_obs, end_tok)))
        weighted = 0.96 * prefix_sim
        if weighted > best_score:
            best_score = weighted
            matched_words = w_idx

    return best_score, matched_words


def score_text_match(
    obs_phones: list[str],
    text: str,
    ipa_to_id: dict[str, int],
    g2p: OfflineEnglishG2P,
) -> float:
    """Score observed CTC phones against an arbitrary target text."""
    cand_phones, word_end_counts = _passage_token_layout(text, ipa_to_id, g2p)
    score, _ = score_passage_phones(obs_phones, cand_phones, word_end_counts)
    return score


def detect_known_passage(
    log_probs: np.ndarray,
    ipa_to_id: dict[str, int],
    id_to_ipa: dict[int, str],
    g2p: OfflineEnglishG2P,
    *,
    blank_id: int = 45,
    passages: Sequence[DiagnosticPassage] | None = None,
    min_confidence: float = 0.45,
    min_margin: float = 0.06,
) -> PassageMatch | None:
    """Identify which curated passage the speaker most likely read, or None."""
    obs_phones = decode_greedy_ctc_phones(log_probs, id_to_ipa, blank_id)
    if len(obs_phones) < 4:
        return None

    candidates = passages if passages is not None else all_known_passages()
    ranked: list[tuple[float, int, int, DiagnosticPassage]] = []
    for passage in candidates:
        cand_phones, word_end_counts = _passage_token_layout(passage.text, ipa_to_id, g2p)
        score, matched_words = score_passage_phones(obs_phones, cand_phones, word_end_counts)
        ranked.append((score, matched_words, len(word_end_counts), passage))

    if not ranked:
        return None

    ranked.sort(key=lambda item: item[0], reverse=True)
    best_score, best_words, best_total, best_passage = ranked[0]
    second_score = ranked[1][0] if len(ranked) > 1 else 0.0
    margin = best_score - second_score

    if best_score < min_confidence:
        return None
    if margin < min_margin and best_score < 0.70:
        return None

    return PassageMatch(
        passage=best_passage,
        confidence=best_score,
        margin=margin,
        matched_prefix_words=best_words,
        total_words=best_total,
    )
