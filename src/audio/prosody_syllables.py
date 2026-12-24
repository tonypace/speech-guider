"""Acoustic syllable nucleus, P-center, and pause-span detection for Prosody Lab."""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import parselmouth
from scipy.ndimage import gaussian_filter1d
from scipy.signal import butter, find_peaks, sosfiltfilt


def _framed_energy(y: np.ndarray, frame_length: int = 2048, hop_length: int = 256) -> np.ndarray:
    """Compute energy per frame using sliding window."""
    if y.size == 0:
        return np.array([], dtype=np.float64)
    padded = np.pad(y, (0, max(0, frame_length - len(y))), mode="constant")
    frames = np.lib.stride_tricks.sliding_window_view(padded, frame_length)[::hop_length]
    return cast(np.ndarray, np.mean(np.abs(frames), axis=1))


def _heuristic_pause_spans(y: np.ndarray, sr: int) -> list[dict[str, float]]:
    """Estimate silent spans for pause visualization."""
    if y.size == 0:
        return []
    energy = _framed_energy(y)
    if energy.size == 0:
        return []

    hop_length = 256
    silence_threshold = max(energy.max() * 0.18, 1e-6)
    silent = energy < silence_threshold
    spans: list[dict[str, float]] = []
    start_index: int | None = None

    def _append_span(start_i: int, end_i: int) -> None:
        duration = (end_i - start_i) * hop_length / sr
        if duration > 0.08:
            spans.append(
                {
                    "start_time": float(start_i * hop_length / sr),
                    "end_time": float(end_i * hop_length / sr),
                    "duration": float(duration),
                }
            )

    for index, is_silent in enumerate(silent):
        if is_silent and start_index is None:
            start_index = index
        elif not is_silent and start_index is not None:
            _append_span(start_index, index)
            start_index = None

    if start_index is not None:
        _append_span(start_index, len(silent))
    return spans


def _bandpass_filter(
    y: np.ndarray, sr: int, low_hz: float, high_hz: float, order: int = 4
) -> np.ndarray:
    """Apply zero-phase Butterworth bandpass filter."""
    nyq = 0.5 * sr
    lo = max(20.0 / nyq, min(0.96, low_hz / nyq))
    hi = max(lo + 0.01, min(0.99, high_hz / nyq))
    sos = butter(order, [lo, hi], btype="bandpass", output="sos")
    return cast(np.ndarray, sosfiltfilt(sos, y.astype(np.float64)))


def _compute_rms_db_envelope(
    y: np.ndarray,
    sr: int,
    hop_sec: float = 0.005,
    win_sec: float = 0.025,
    smooth_sigma: float = 1.5,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute smoothed RMS envelope in dB at fixed time step."""
    hop = max(1, int(round(hop_sec * sr)))
    win = max(hop, int(round(win_sec * sr)))
    if win % 2 == 1:
        win += 1
    padded = np.pad(y.astype(np.float64), (win // 2, win // 2), mode="constant")
    if len(padded) < win:
        return np.array([0.0]), np.array([-100.0])
    window = np.hanning(win)
    window_norm = np.sum(window**2) / win
    frames = np.lib.stride_tricks.sliding_window_view(padded, win)[::hop]
    power = np.mean((frames * window) ** 2, axis=1) / max(window_norm, 1e-12)
    db = 10.0 * np.log10(np.maximum(power, 1e-12))
    if smooth_sigma > 0 and len(db) > 3:
        db = gaussian_filter1d(db, sigma=smooth_sigma)
    times = np.arange(len(db), dtype=np.float64) * (hop / sr)
    return times, db


def _normalize_prominences(raw_scores: list[float]) -> list[float]:
    """Normalize prominence scores into [0.15, 1.0] while preserving flat contrast."""
    if not raw_scores:
        return []
    if len(raw_scores) == 1:
        return [0.65]
    arr = np.asarray(raw_scores, dtype=np.float64)
    lo = float(np.min(arr))
    hi = float(np.max(arr))
    span = hi - lo
    if span < 1e-6:
        return [0.50 for _ in raw_scores]
    mid = 0.5 * (lo + hi)
    denom = max(span, 0.36)
    normed = np.clip(0.50 + 0.85 * ((arr - mid) / denom), 0.15, 1.0)
    return [round(float(x), 4) for x in normed]


def _compute_vocalic_npvi(durations: list[float]) -> float | None:
    """Compute normalized Pairwise Variability Index (nPVI) over vocalic durations."""
    from src.audio.metrics import compute_npvi

    return compute_npvi(durations, decimals=2)


def _build_praat_pitch(sound: parselmouth.Sound) -> parselmouth.Pitch:
    """Extract Praat autocorrelation pitch object with Prosody Lab settings."""
    # Praat autocorrelation requires room for three periods at the pitch floor.
    if sound.total_duration < 3.0 / 65.0:
        raise ValueError("Recording is too short for pitch analysis; record at least 47 ms.")
    return sound.to_pitch_ac(
        time_step=0.008,
        pitch_floor=65.0,
        max_number_of_candidates=15,
        very_accurate=False,
        silence_threshold=0.02,
        voicing_threshold=0.33,
        octave_cost=0.01,
        octave_jump_cost=0.35,
        voiced_unvoiced_cost=0.14,
        pitch_ceiling=500.0,
    )


def _empty_syllable_result() -> dict[str, Any]:
    return {
        "nuclei_times": [],
        "p_center_times": [],
        "consonant_onset_times": [],
        "vowel_durations": [],
        "prominences": [],
        "stress_contrast": None,
        "syllable_details": [],
    }


def _extract_syllable_envelopes(
    y: np.ndarray,
    sr: int,
    hop_sec: float = 0.005,
    win_sec: float = 0.026,
) -> dict[str, Any]:
    y_voc = _bandpass_filter(y, sr, 200.0, min(3200.0, 0.47 * sr), order=4)
    y_lf = _bandpass_filter(y, sr, 80.0, min(850.0, 0.45 * sr), order=3)

    times, voc_db = _compute_rms_db_envelope(
        y_voc, sr, hop_sec=hop_sec, win_sec=win_sec, smooth_sigma=1.5
    )
    _, lf_db = _compute_rms_db_envelope(
        y_lf, sr, hop_sec=hop_sec, win_sec=win_sec, smooth_sigma=1.5
    )
    _, full_db = _compute_rms_db_envelope(y, sr, hop_sec=hop_sec, win_sec=0.016, smooth_sigma=1.0)
    if 0.5 * sr > 3700.0:
        y_sib = _bandpass_filter(y, sr, 3500.0, min(7800.0, 0.48 * sr), order=4)
        _, sib_db = _compute_rms_db_envelope(
            y_sib, sr, hop_sec=hop_sec, win_sec=0.018, smooth_sigma=1.2
        )
    else:
        sib_db = voc_db - 20.0

    subbands = [(200.0, 600.0), (600.0, 1200.0), (1200.0, 2200.0), (2200.0, 3400.0)]
    b_list = [
        _compute_rms_db_envelope(
            _bandpass_filter(y, sr, lo_b, min(hi_b, 0.47 * sr), order=3),
            sr,
            hop_sec=hop_sec,
            win_sec=win_sec,
            smooth_sigma=1.5,
        )[1]
        for lo_b, hi_b in subbands
    ]
    b_matrix = np.stack(b_list, axis=1)
    return {
        "times": times,
        "voc_db": voc_db,
        "lf_db": lf_db,
        "full_db": full_db,
        "sib_db": sib_db,
        "b_norm": b_matrix - np.mean(b_matrix, axis=1, keepdims=True),
    }


def _required_dip_db(
    curr_pk: int,
    next_pk: int,
    val_idx: int,
    *,
    env: dict[str, Any],
    voiced_mask: np.ndarray,
    q98_voc: float,
) -> float:
    voc_db = env["voc_db"]
    times = env["times"]
    b_norm = env["b_norm"]
    dt = float(times[next_pk] - times[curr_pk])
    v_rat = float(np.mean(voiced_mask[curr_pk : next_pk + 1]))
    timbre_shift = float(
        np.linalg.norm(b_norm[next_pk] - b_norm[curr_pk])
        + np.linalg.norm(b_norm[val_idx] - 0.5 * (b_norm[curr_pk] + b_norm[next_pk]))
    )
    if v_rat >= 0.90 and timbre_shift < 10.5:
        return 6.20
    if dt < 0.095:
        return 3.20
    if min(float(voc_db[curr_pk]), float(voc_db[next_pk])) < q98_voc - 12.5:
        return 3.00
    if v_rat < 0.85 or timbre_shift >= 12.0:
        return 1.38
    return 2.15


def _filter_peak_candidates(
    env: dict[str, Any],
    voiced_mask: np.ndarray,
    q98_voc: float,
    silence_thresh_db: float,
) -> list[int]:
    voc_db = env["voc_db"]
    times = env["times"]
    sib_db = env["sib_db"]
    n_frames = len(times)
    raw_peaks, _ = find_peaks(voc_db, height=silence_thresh_db, distance=12, prominence=0.45)

    cands = [
        int(pk)
        for pk in raw_peaks
        if np.any(voiced_mask[max(0, int(pk) - 3) : min(n_frames, int(pk) + 4)])
        and sib_db[int(pk)] <= voc_db[int(pk)] + 1.0
    ]

    filtered: list[int] = []
    for i, pk_i in enumerate(cands):
        if voc_db[pk_i] < q98_voc - 14.5:
            prev_dom = (
                i > 0
                and (times[pk_i] - times[cands[i - 1]]) < 0.145
                and (voc_db[cands[i - 1]] - voc_db[pk_i]) > 11.5
            )
            next_dom = (
                i + 1 < len(cands)
                and (times[cands[i + 1]] - times[pk_i]) < 0.145
                and (voc_db[cands[i + 1]] - voc_db[pk_i]) > 11.5
            )
            if prev_dom or next_dom:
                continue
        filtered.append(pk_i)
    return filtered


def _select_validated_peaks(
    env: dict[str, Any],
    voiced_mask: np.ndarray,
    q98_voc: float,
    silence_thresh_db: float,
) -> list[int]:
    voc_db = env["voc_db"]
    filtered_cands = _filter_peak_candidates(env, voiced_mask, q98_voc, silence_thresh_db)
    validated: list[int] = []
    if filtered_cands:
        curr_pk = filtered_cands[0]
        for next_pk in filtered_cands[1:]:
            val_idx = curr_pk + int(np.argmin(voc_db[curr_pk : next_pk + 1]))
            dip = min(
                float(voc_db[curr_pk] - voc_db[val_idx]),
                float(voc_db[next_pk] - voc_db[val_idx]),
            )
            req_dip = _required_dip_db(
                curr_pk, next_pk, val_idx, env=env, voiced_mask=voiced_mask, q98_voc=q98_voc
            )
            if dip >= req_dip:
                validated.append(curr_pk)
                curr_pk = next_pk
            elif voc_db[next_pk] > voc_db[curr_pk]:
                curr_pk = next_pk
        validated.append(curr_pk)

    # Fallback for steady pure-tone synthetic fixtures that have no internal dip.
    if not validated and np.any(voiced_mask):
        voiced_idx = np.where(voiced_mask)[0]
        best_idx = int(voiced_idx[np.argmax(voc_db[voiced_idx])])
        if voc_db[best_idx] >= silence_thresh_db - 6.0:
            validated.append(best_idx)
    return validated


def _find_p_center_idx(
    pk: int,
    prev_limit: int,
    voc_db: np.ndarray,
    silence_thresh_db: float,
    hop_sec: float,
) -> int:
    back_start = max(prev_limit, pk - int(round(0.160 / hop_sec)))
    valley_idx = back_start + int(np.argmin(voc_db[back_start : pk + 1])) if pk > back_start else pk
    if pk <= valley_idx:
        return pk
    rise_seg = voc_db[valley_idx : pk + 1]
    deriv = np.diff(rise_seg)
    valid_rise = np.where(rise_seg[:-1] >= max(silence_thresh_db - 2.0, float(voc_db[pk] - 16.0)))[
        0
    ]
    if len(valid_rise) > 0:
        return valley_idx + int(valid_rise[np.argmax(deriv[valid_rise])])
    return valley_idx + int(np.argmax(deriv))


def _find_consonant_onset_idx(
    pk: int,
    p_idx: int,
    prev_limit: int,
    idx_pos: int,
    env: dict[str, Any],
    noise_floor_db: float,
    hop_sec: float,
) -> int:
    c_search_start = max(prev_limit + 1 if idx_pos > 0 else 0, p_idx - int(round(0.130 / hop_sec)))
    if p_idx <= c_search_start:
        return p_idx
    cons_threshold = max(noise_floor_db + 8.0, env["voc_db"][pk] - 24.0)
    full_db = env["full_db"]
    sib_db = env["sib_db"]
    c_idx = p_idx
    for scan_i in range(p_idx - 1, c_search_start - 1, -1):
        if full_db[scan_i] < cons_threshold and sib_db[scan_i] < cons_threshold - 2.0:
            break
        c_idx = scan_i
    return min(p_idx, c_idx)


def _find_vowel_end_idx(
    pk: int,
    next_limit: int,
    voc_db: np.ndarray,
    silence_thresh_db: float,
    hop_sec: float,
) -> int:
    fwd_end = min(next_limit, pk + int(round(0.280 / hop_sec)))
    if fwd_end <= pk:
        return pk
    fall_seg = voc_db[pk : fwd_end + 1]
    below = np.where(fall_seg <= max(silence_thresh_db, float(voc_db[pk] - 6.5)))[0]
    if len(below) > 0:
        return pk + int(below[0])
    return pk + int(np.argmin(fall_seg))


def _measure_peak_f0(
    f0_track: np.ndarray,
    pk: int,
    p_idx: int,
    end_idx: int,
    mean_f0: float,
) -> tuple[float | None, float, float]:
    n_frames = len(f0_track)
    win_f0 = f0_track[max(0, p_idx) : min(n_frames, end_idx + 1)]
    win_f0_v = win_f0[np.isfinite(win_f0) & (win_f0 > 0)]
    if len(win_f0_v) == 0:
        near_f0 = f0_track[max(0, pk - 3) : min(n_frames, pk + 4)]
        win_f0_v = near_f0[np.isfinite(near_f0) & (near_f0 > 0)]
    if len(win_f0_v) == 0 or mean_f0 <= 0:
        return None, 0.0, 0.0
    med_f0 = float(np.median(win_f0_v))
    pitch_st = float(12.0 * np.log2(med_f0 / mean_f0))
    pitch_slope = float(12.0 * np.log2(win_f0_v[-1] / win_f0_v[0])) if len(win_f0_v) >= 2 else 0.0
    return round(med_f0, 2), round(pitch_st, 2), round(pitch_slope, 2)


def _compute_stress_contrast(raw_proms: list[float]) -> float | None:
    if len(raw_proms) >= 4:
        span_robust = float(np.percentile(raw_proms, 85) - np.percentile(raw_proms, 15))
        return round(float(min(1.0, span_robust / 0.36)), 3)
    if len(raw_proms) >= 2:
        return round(float(min(1.0, (max(raw_proms) - min(raw_proms)) / 0.36)), 3)
    return None


def _assemble_syllable_metrics(
    validated_peaks: list[int],
    env: dict[str, Any],
    f0_track: np.ndarray,
    has_f0: np.ndarray,
    *,
    silence_thresh_db: float,
    noise_floor_db: float,
    hop_sec: float = 0.005,
) -> dict[str, Any]:
    times = env["times"]
    voc_db = env["voc_db"]
    n_frames = len(times)
    voiced_f0_all = f0_track[has_f0]
    mean_f0 = float(np.median(voiced_f0_all)) if len(voiced_f0_all) else 130.0
    med_voc_db = (
        float(np.median([voc_db[pk] for pk in validated_peaks])) if validated_peaks else 0.0
    )

    nuclei: list[float] = []
    p_centers: list[float] = []
    c_onsets: list[float] = []
    durations: list[float] = []
    raw_proms: list[float] = []
    syllable_f0s: list[float | None] = []
    syllable_pitch_sts: list[float] = []
    syllable_slopes: list[float] = []
    syllable_energy_rels: list[float] = []

    for idx_pos, pk in enumerate(validated_peaks):
        prev_limit = validated_peaks[idx_pos - 1] if idx_pos > 0 else 0
        next_limit = (
            validated_peaks[idx_pos + 1] if idx_pos + 1 < len(validated_peaks) else n_frames - 1
        )
        p_idx = _find_p_center_idx(pk, prev_limit, voc_db, silence_thresh_db, hop_sec)
        c_idx = _find_consonant_onset_idx(
            pk, p_idx, prev_limit, idx_pos, env, noise_floor_db, hop_sec
        )
        end_idx = _find_vowel_end_idx(pk, next_limit, voc_db, silence_thresh_db, hop_sec)
        p_t = float(times[p_idx])
        v_dur = max(0.035, float(times[end_idx] - p_t))
        f0_hz, pitch_st, pitch_slope = _measure_peak_f0(f0_track, pk, p_idx, end_idx, mean_f0)

        nuclei.append(round(float(times[pk]), 4))
        p_centers.append(round(p_t, 4))
        c_onsets.append(round(float(times[c_idx]), 4))
        durations.append(round(v_dur, 4))
        syllable_f0s.append(f0_hz)
        syllable_pitch_sts.append(pitch_st)
        syllable_slopes.append(pitch_slope)
        syllable_energy_rels.append(round(float(voc_db[pk]) - med_voc_db, 2))

        int_score = float(np.clip((float(voc_db[pk]) - silence_thresh_db) / 22.0, 0.0, 1.0))
        dur_score = min(1.0, v_dur / 0.22)
        f0_score = float(np.clip((pitch_st + 2.0) / 8.0, 0.0, 1.0))
        raw_proms.append(0.45 * int_score + 0.35 * dur_score + 0.20 * f0_score)

    prominences = _normalize_prominences(raw_proms)
    details = [
        {
            "index": idx,
            "nucleus_time": nuclei[idx],
            "p_center_time": p_centers[idx],
            "consonant_onset_time": c_onsets[idx],
            "pre_duration": round(max(0.0, p_centers[idx] - c_onsets[idx]), 4),
            "vowel_duration": durations[idx],
            "prominence": prominences[idx],
            "raw_prominence": round(float(raw_proms[idx]), 4),
            "energy_rel_db": syllable_energy_rels[idx],
            "is_stressed": bool(
                len(nuclei) == 1
                or prominences[idx] >= 0.60
                or (
                    0 < idx < len(prominences) - 1
                    and prominences[idx] >= 0.56
                    and (prominences[idx] - min(prominences[idx - 1], prominences[idx + 1])) >= 0.12
                )
            ),
            "f0_hz": syllable_f0s[idx],
            "pitch_st": syllable_pitch_sts[idx],
            "pitch_slope": syllable_slopes[idx],
        }
        for idx in range(len(nuclei))
    ]
    return {
        "nuclei_times": nuclei,
        "p_center_times": p_centers,
        "consonant_onset_times": c_onsets,
        "vowel_durations": durations,
        "prominences": prominences,
        "stress_contrast": _compute_stress_contrast(raw_proms),
        "syllable_details": details,
    }


def detect_syllables_and_pcenters(
    y: np.ndarray,
    sr: int,
    sound: parselmouth.Sound | None = None,
    pitch: parselmouth.Pitch | None = None,
) -> dict[str, Any]:
    """Detect syllable nuclei, perceptual centers (V_onset), consonant onsets, and durations."""
    if y.size == 0 or len(y) < max(64, int(0.06 * sr)):
        return _empty_syllable_result()

    if sound is None:
        sound = parselmouth.Sound(y.astype(np.float64), sampling_frequency=float(sr))
    env = _extract_syllable_envelopes(y, sr)
    times = env["times"]
    if len(times) < 5:
        return _empty_syllable_result()

    if pitch is None:
        pitch = _build_praat_pitch(sound)
    f0_track = np.array([pitch.get_value_at_time(float(t)) for t in times], dtype=np.float64)
    voc_db = env["voc_db"]
    lf_db = env["lf_db"]
    sib_db = env["sib_db"]
    q98_voc = float(np.percentile(voc_db, 98))
    silence_thresh_db = q98_voc - 19.5
    noise_floor_db = float(np.percentile(env["full_db"], 10))

    has_f0 = np.isfinite(f0_track) & (f0_track > 0.0)
    has_voice_bar = (lf_db >= q98_voc - 14.0) & (sib_db <= voc_db - 5.0) & (lf_db >= sib_db + 6.0)
    voiced_mask = has_f0 | has_voice_bar

    validated_peaks = _select_validated_peaks(env, voiced_mask, q98_voc, silence_thresh_db)
    return _assemble_syllable_metrics(
        validated_peaks,
        env,
        f0_track,
        has_f0,
        silence_thresh_db=silence_thresh_db,
        noise_floor_db=noise_floor_db,
    )
