"""IPA voicing/vowel classification and monotonic Viterbi CTC alignment helpers."""

from __future__ import annotations

import numpy as np


def _classify_phoneme(phoneme: str) -> tuple[bool, bool]:
    """Classify phoneme as (is_vowel, is_voiced) for voice quality and rhythm analysis."""
    vowels = {
        "i",
        "ɪ",
        "e",
        "ɛ",
        "æ",
        "a",
        "ɶ",
        "ə",
        "ɚ",
        "ɜ",
        "ɝ",
        "ɨ",
        "ᵻ",
        "ɘ",
        "ɐ",
        "ɵ",
        "ɑ",
        "ɒ",
        "ɔ",
        "o",
        "ʊ",
        "u",
        "ʌ",
        "ɯ",
        "y",
        "ʏ",
        "ø",
        "œ",
        "iː",
        "uː",
        "eː",
        "oː",
        "ɔː",
        "ɑː",
        "ɜː",
        "æː",
        "yː",
        "ɛː",
        "øː",
        "ʊː",
        "ɪː",
        "aː",
        "əː",
        "ɑ̃",
        "ɔ̃",
        "ɛ̃",
        "œ̃",
        "ɐ̃",
        "ũ",
        "ĩ",
        "ã",
        "ẽ",
        "õ",
        "ũ",
        "ã",
        "ɛɹ",
        "ɪɹ",
        "ʊɹ",
        "ɑɹ",
        "ɔɹ",
        "oɹ",
        "aɪ",
        "eɪ",
        "oʊ",
        "aʊ",
        "ɔɪ",
        "iə",
        "ʊə",
        "eʊ",
        "ɪu",
        "əɪ",
        "uɪ",
        "æi",
        "ɛɪ",
        "iʊ",
        "eə",
        "oɪ",
        "əʊ",
        "aɪɚ",
        "aɪə",
        "ɹ̩",
    }

    voiced_consonants = {
        "b",
        "d",
        "g",
        "ɡ",
        "ɟ",
        "ɖ",
        "bʰ",
        "dʰ",
        "ɡʰ",
        "bʲ",
        "dʲ",
        "ɡʲ",
        "dʲʲ",
        "v",
        "ð",
        "z",
        "ʒ",
        "ɣ",
        "ʐ",
        "ʑ",
        "ɦ",
        "ʝ",
        "β",
        "vʲ",
        "ɦʲ",
        "m",
        "n",
        "ŋ",
        "ɲ",
        "ɳ",
        "ɴ",
        "mʲ",
        "nʲ",
        "ŋʲ",
        "l",
        "ɹ",
        "ɻ",
        "j",
        "w",
        "ʋ",
        "ʎ",
        "ɫ",
        "lʲ",
        "rʲ",
        "ʎʲ",
        "ɭ",
        "ɾ",
        "ɽ",
        "r",
        "ʀ",
        "r̝",
        "dʒ",
        "dʑ",
        "dZ",
        "dʒʲ",
        "dʑʲ",
        "n̩",
        "l̩",
        "r̩",
        "m̩",
        "ɓ",
        "ɗ",
        "ɠ",
    }

    clean_phone = phoneme.strip().strip("/")
    is_vowel = clean_phone in vowels
    is_voiced = is_vowel or (clean_phone in voiced_consonants)
    return is_vowel, is_voiced


def _run_viterbi_dp(
    log_probs: np.ndarray,
    expanded: np.ndarray,
    blank_id: int,
) -> tuple[np.ndarray, np.ndarray]:
    n_frames = int(log_probs.shape[0])
    state_len = len(expanded)
    neg_inf = -1e9
    dp = np.full((n_frames, state_len), neg_inf, dtype=np.float64)
    back = np.zeros((n_frames, state_len), dtype=np.int64)
    dp[0, 0] = float(log_probs[0, blank_id])
    dp[0, 1] = float(log_probs[0, expanded[1]])

    can_skip = np.zeros(state_len, dtype=bool)
    for s in range(3, state_len, 2):
        if expanded[s] != expanded[s - 2]:
            can_skip[s] = True

    emit = log_probs[:, expanded]
    s_idx = np.arange(state_len)
    s_minus_1, s_minus_2 = s_idx - 1, s_idx - 2
    best_prev = np.empty(state_len, dtype=np.float64)
    best_src = np.empty(state_len, dtype=np.int64)
    cand1 = np.empty(state_len, dtype=np.float64)
    cand2 = np.empty(state_len, dtype=np.float64)
    cand1[0], cand2[:2] = neg_inf, neg_inf
    take1 = np.empty(state_len, dtype=bool)
    take2 = np.empty(state_len, dtype=bool)
    for t in range(1, n_frames):
        prev = dp[t - 1]
        np.copyto(best_prev, prev)
        np.copyto(best_src, s_idx)
        cand1[1:] = prev[:-1]
        np.greater(cand1, best_prev, out=take1)
        np.copyto(best_prev, cand1, where=take1)
        np.copyto(best_src, s_minus_1, where=take1)
        cand2[2:] = prev[:-2]
        np.greater(cand2, best_prev, out=take2)
        np.logical_and(take2, can_skip, out=take2)
        np.copyto(best_prev, cand2, where=take2)
        np.copyto(best_src, s_minus_2, where=take2)
        np.add(best_prev, emit[t], out=dp[t])
        back[t] = best_src
    return dp, back


def _backtrack_path(back: np.ndarray, end_state: int) -> np.ndarray:
    n_frames = int(back.shape[0])
    path = np.empty(n_frames, dtype=np.int64)
    cur = end_state
    for t in range(n_frames - 1, -1, -1):
        path[t] = cur
        cur = int(back[t, cur]) if t > 0 else cur
    return path


def _select_partial_prefix(
    log_probs: np.ndarray,
    token_ids: list[int],
    dp: np.ndarray,
    full_path: np.ndarray,
    cur: int,
    blank_id: int,
    word_end_token_counts: list[int],
) -> tuple[int, int]:
    n_frames = int(log_probs.shape[0])
    n_tokens = len(token_ids)
    # Only allow early prefix truncation when the audio actually goes silent after the prefix.
    speech_slice = log_probs[:, 1:blank_id] if blank_id > 1 else log_probs[:, :blank_id]
    speech_frames = (
        np.flatnonzero(np.max(speech_slice, axis=1) > -2.5)
        if speech_slice.shape[1] > 0
        else np.asarray([], dtype=np.int64)
    )
    last_speech_frame = int(speech_frames[-1]) if speech_frames.size > 0 else n_frames - 1
    full_score = float(dp[-1, cur])
    best_score, best_state, best_words = full_score, cur, len(word_end_token_counts)

    for w_idx, tok_count in enumerate(word_end_token_counts[:-1], start=1):
        if tok_count <= 0:
            continue
        s_tok, s_blk = 2 * tok_count - 1, 2 * tok_count
        cand_state = s_blk if dp[-1, s_blk] >= dp[-1, s_tok] else s_tok
        cand_score = float(dp[-1, cand_state])
        if cand_score - full_score <= 3.5 * (n_tokens - tok_count) or cand_score <= best_score:
            continue
        # Verify against the full alignment's word end frame so active trailing words aren't truncated.
        tok_frames = np.flatnonzero(full_path == s_tok)
        full_word_end = int(tok_frames[-1]) if tok_frames.size > 0 else n_frames - 1
        tail_frames = log_probs[full_word_end + 1 :, token_ids[tok_count:]]
        tail_has_strong_phone = tail_frames.size > 0 and float(np.max(tail_frames)) > -2.0
        if last_speech_frame - full_word_end <= 5 and not tail_has_strong_phone:
            best_score, best_state, best_words = cand_score, cand_state, w_idx
    return best_state, best_words


def viterbi_ctc_align(
    log_probs: np.ndarray,
    token_ids: list[int],
    blank_id: int = 45,
    *,
    word_end_token_counts: list[int] | None = None,
    allow_partial: bool = False,
) -> list[tuple[int, int]] | tuple[list[tuple[int, int]], int]:
    """Monotonic Viterbi CTC forced alignment returning `(start_frame, end_frame)` per token."""
    n_frames = int(log_probs.shape[0])
    n_tokens = len(token_ids)
    if n_tokens == 0:
        return ([], 0) if allow_partial else []
    if n_frames == 0:
        empty = [(0, 0) for _ in range(n_tokens)]
        return (empty, 0) if allow_partial else empty

    # If fewer frames than target tokens, fall back to proportional monotonic slices.
    if n_frames < n_tokens:
        spans = [
            (
                min((i * n_frames) // n_tokens, n_frames - 1),
                min(
                    max((i * n_frames) // n_tokens + 1, ((i + 1) * n_frames) // n_tokens), n_frames
                ),
            )
            for i in range(n_tokens)
        ]
        return (
            (spans, len(word_end_token_counts) if word_end_token_counts else 0)
            if allow_partial
            else spans
        )

    state_len = 2 * n_tokens + 1
    expanded = np.full(state_len, blank_id, dtype=np.int64)
    expanded[1::2] = np.asarray(token_ids, dtype=np.int64)
    dp, back = _run_viterbi_dp(log_probs, expanded, blank_id)

    cur = state_len - 1 if dp[-1, state_len - 1] >= dp[-1, state_len - 2] else state_len - 2
    path = _backtrack_path(back, cur)
    reached_words = len(word_end_token_counts) if word_end_token_counts else 0
    if allow_partial and word_end_token_counts and len(word_end_token_counts) >= 2:
        new_cur, reached_words = _select_partial_prefix(
            log_probs, token_ids, dp, path, cur, blank_id, word_end_token_counts
        )
        if new_cur != cur:
            path = _backtrack_path(back, new_cur)

    active_tokens = (
        word_end_token_counts[reached_words - 1]
        if (allow_partial and word_end_token_counts and reached_words > 0)
        else (0 if allow_partial and word_end_token_counts else n_tokens)
    )
    raw_spans: list[tuple[int, int]] = []
    for k in range(active_tokens):
        frames = np.flatnonzero(path == 2 * k + 1)
        if frames.size > 0:
            raw_spans.append((int(frames[0]), int(frames[-1]) + 1))
        else:
            s_frame = min(raw_spans[-1][1] if raw_spans else 0, n_frames - 1)
            raw_spans.append((s_frame, min(s_frame + 1, n_frames)))
    raw_spans.extend([(n_frames, n_frames)] * (n_tokens - len(raw_spans)))
    return (raw_spans, reached_words) if allow_partial else raw_spans
