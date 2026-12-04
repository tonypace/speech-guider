"""Tests for 6-category pronunciation diagnostics, diagnostic passages API, and analyze wiring."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
import parselmouth
import torch
from fastapi.testclient import TestClient

from app.main import app
from src.models.alignment import (
    AlignmentResult,
    PhonemeAlignment,
    SentenceAlignment,
    WordAlignment,
)
from src.models.pronunciation_diagnostics import evaluate_pronunciation_diagnostics


def _make_vowel_sound(
    f1_hz: float = 550.0, f2_hz: float = 1750.0, duration_s: float = 0.4
) -> parselmouth.Sound:
    sr = 16000
    t = np.linspace(0.0, duration_s, int(sr * duration_s), endpoint=False)
    wave = 0.3 * np.sin(2 * np.pi * f1_hz * t) + 0.2 * np.sin(2 * np.pi * f2_hz * t)
    return parselmouth.Sound(wave, sampling_frequency=sr)


def test_six_category_diagnostics_flags_each_weakness_neutrally() -> None:
    ipa_map = (
        json.loads(Path("external/mhubert-147/ipa_map.json").read_text(encoding="utf-8"))[
            "phone2id"
        ]
        if Path("external/mhubert-147/ipa_map.json").is_file()
        else {
            "sil": 0,
            "b": 3,
            "d": 4,
            "f": 7,
            "i": 10,
            "k": 12,
            "l": 13,
            "p": 20,
            "r": 21,
            "s": 22,
            "t": 23,
            "v": 26,
            "w": 27,
            "z": 28,
            "æ": 29,
            "ð": 30,
            "ɛ": 36,
            "ɪ": 37,
            "ɹ̩": 38,
            "l̩": 14,
            "θ": 44,
        }
    )
    blank_id = 45
    n_frames = 60
    log_probs = np.full((n_frames, 46), -6.0, dtype=np.float32)
    log_probs[:, blank_id] = -2.0

    # Construct 6 aligned words spanning frames [0..60]
    words = [
        WordAlignment(
            "thick",
            0.00,
            0.16,
            [
                PhonemeAlignment("θ", 0.00, 0.08, -2.5, True, "s", False, False),
                PhonemeAlignment("ɪ", 0.08, 0.16, -1.8, True, "i", True, True),
            ],
        ),
        WordAlignment(
            "they",
            0.16,
            0.30,
            [
                PhonemeAlignment("ð", 0.16, 0.24, -2.2, True, "d", False, True),
                PhonemeAlignment("eɪ", 0.24, 0.30, 0.0, False, "eɪ", True, True),
            ],
        ),
        WordAlignment(
            "van",
            0.30,
            0.46,
            [
                PhonemeAlignment("v", 0.30, 0.40, -2.0, True, "w", False, True),
                PhonemeAlignment("æ", 0.40, 0.46, 0.0, False, "æ", True, True),
            ],
        ),
        WordAlignment(
            "red",
            0.46,
            0.62,
            [
                PhonemeAlignment("r", 0.46, 0.56, -2.1, True, "l", False, True),
                PhonemeAlignment("ɛ", 0.56, 0.62, 0.0, False, "ɛ", True, True),
            ],
        ),
        WordAlignment(
            "work",
            0.62,
            0.80,
            [
                PhonemeAlignment("w", 0.62, 0.70, 0.0, False, "w", False, True),
                PhonemeAlignment("k", 0.70, 0.80, -3.0, True, "<blank>", False, False),
            ],
        ),
        WordAlignment(
            "ship",
            0.80,
            1.00,
            [
                PhonemeAlignment("ɪ", 0.80, 0.96, -2.0, True, "i", True, True),
                PhonemeAlignment("p", 0.96, 1.00, 0.0, False, "p", False, False),
            ],
        ),
    ]

    # Set competing posteriors in each window
    log_probs[0:4, ipa_map["s"]] = -0.1
    log_probs[4:8, ipa_map["i"]] = -0.1
    log_probs[8:12, ipa_map["d"]] = -0.1
    log_probs[15:20, ipa_map["w"]] = -0.1
    log_probs[23:28, ipa_map["l"]] = -0.1
    # Final /k/ blank-dominated
    log_probs[35:40, blank_id] = -0.05
    log_probs[35:40, ipa_map["k"]] = -5.0
    # "ship" /ɪ/ shifted to /i/
    log_probs[40:48, ipa_map["i"]] = -0.1
    # "ship" /p/ clear
    log_probs[48:50, ipa_map["p"]] = -0.1

    ar = AlignmentResult(
        errors=[],
        alignment=SentenceAlignment(
            text="thick they van red work ship", words=words, total_duration=1.0, overall_score=-1.5
        ),
        log_probs=log_probs,
        ipa_to_id=ipa_map,
        id_to_ipa={v: k for k, v in ipa_map.items()},
    )
    sound = _make_vowel_sound(duration_s=1.05)
    tvs_11 = np.full((52, 11), 0.4, dtype=np.float32)

    # Mild competing margin (-0.9 > -1.2) should NOT be over-flagged
    mild_lp = np.full((n_frames, 46), -6.0, dtype=np.float32)
    mild_lp[:, blank_id] = -2.0
    mild_lp[0:4, ipa_map["θ"]] = -1.1
    mild_lp[0:4, ipa_map["s"]] = -0.2
    mild_ar = AlignmentResult(
        errors=[],
        alignment=SentenceAlignment(
            text="thick", words=[words[0]], total_duration=0.2, overall_score=-0.9
        ),
        log_probs=mild_lp,
        ipa_to_id=ipa_map,
        id_to_ipa={v: k for k, v in ipa_map.items()},
    )
    mild_diag, mild_errs = evaluate_pronunciation_diagnostics(mild_ar)
    assert mild_diag["flagged_count"] == 0
    assert mild_errs == []

    # R5 sealed_unreleased coda badge suppresses false deletion on blank-dominated final /k/
    from src.models.r5_badges import BadgeEvaluation

    fake_badges = MagicMock()
    fake_badges.badges = {"coda_kp_del": object()}
    fake_badges.evaluate_badge.return_value = BadgeEvaluation(
        badge_id="coda_kp_del",
        probability=0.2,
        status="sealed_unreleased",
        oral_seal_min=-0.9,
        oral_seal_reached=True,
    )
    bypass_43 = np.zeros((52, 43), dtype=np.float32)
    diag_suppressed, _ = evaluate_pronunciation_diagnostics(
        ar,
        praat_sound=sound,
        tvs_11ch=tvs_11,
        bypass_43d=bypass_43,
        r5_badges=fake_badges,
    )
    assert {c["id"]: c for c in diag_suppressed["categories"]}["final_clusters"][
        "flagged_count"
    ] == 0

    diag, errs = evaluate_pronunciation_diagnostics(
        ar,
        praat_sound=sound,
        tvs_11ch=tvs_11,
    )
    assert diag["status"] == "available"
    assert len(diag["categories"]) == 6
    by_id = {c["id"]: c for c in diag["categories"]}
    for cid in (
        "voiceless_dental",
        "voiced_dental",
        "labiodental_glide",
        "liquid_contrast",
        "final_clusters",
        "vowel_pairs",
    ):
        assert by_id[cid]["flagged_count"] >= 1
        assert by_id[cid]["status"] in {"watch", "needs_focus"}
    # Ensure vowel acoustics (duration + F1/F2) and student-readable wording without raw jargon
    vowel_item = by_id["vowel_pairs"]["flagged_words"][0]
    assert vowel_item["acoustics"]["duration_ms"] > 0
    assert "not a grade" in diag["disclaimer"].lower()
    assert "mistake" in diag["disclaimer"].lower()
    assert "'think' and 'sink'" in by_id["voiceless_dental"]["description"]
    assert "'vest' and 'west'" in by_id["labiodental_glide"]["description"]
    assert "Listen again" in vowel_item["student_feedback"]
    assert "LP=" not in errs[0]["evidence_summary"]
    assert "F1=" not in vowel_item["evidence_summary"]
    assert vowel_item["evidence_summary"]
    assert all("animation_left" in err for err in errs)


def test_diagnostic_passages_endpoint() -> None:
    client = TestClient(app)
    resp = client.get("/api/diagnostic-passages")
    assert resp.status_code == 200
    passages = resp.json()["passages"]
    assert len(passages) == 7
    assert passages[0]["id"] == "quick_diagnostic"
    assert "Thursday" in passages[0]["text"]
    assert 20 <= len(passages[0]["text"].split()) <= 25
    assert len(passages[0]["focus_categories"]) == 6
    assert any(p["id"] == "full_diagnostic" for p in passages)
    page = client.get("/").text
    assert 'value="quick_diagnostic" selected' in page
    assert passages[0]["text"] in page


def test_analyze_endpoint_wires_aligned_prosody_and_graceful_fallback(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    client = TestClient(app)
    wav_path = dummy_wav_factory(duration=1.0, frequency=220.0)

    fake_ssl_predictor = MagicMock()
    fake_ssl_predictor.device = "cpu"
    fake_ssl_predictor.predict_with_metadata.return_value = {
        "tvs": torch.full((50, 9), 0.5),
        "tvs_raw": torch.full((50, 9), 0.5),
        "labiodental_retraction": torch.zeros(50),
        "metadata": {"model_version": "r5", "device": "cpu"},
    }

    fake_ipa_to_id = {"b": 3, "æ": 29, "t": 23, "ɛ": 36, "sil": 0}
    fake_lp = np.full((50, 46), -5.0, dtype=np.float32)
    fake_lp[:, 45] = -1.0
    fake_lp[5:15, 29] = -0.1
    fake_lp[25:35, 36] = -0.1
    fake_alignment = AlignmentResult(
        errors=[],
        alignment=SentenceAlignment(
            text="bat bet",
            words=[
                WordAlignment(
                    "bat",
                    0.04,
                    0.36,
                    [
                        PhonemeAlignment("b", 0.04, 0.12, 0.0, False, "b", False, True),
                        PhonemeAlignment("æ", 0.12, 0.30, 0.0, False, "æ", True, True),
                        PhonemeAlignment("t", 0.30, 0.36, 0.0, False, "t", False, False),
                    ],
                ),
                WordAlignment(
                    "bet",
                    0.40,
                    0.74,
                    [
                        PhonemeAlignment("b", 0.40, 0.50, 0.0, False, "b", False, True),
                        PhonemeAlignment("ɛ", 0.50, 0.68, 0.0, False, "ɛ", True, True),
                        PhonemeAlignment("t", 0.68, 0.74, 0.0, False, "t", False, False),
                    ],
                ),
            ],
            total_duration=1.0,
            overall_score=0.0,
        ),
        log_probs=fake_lp,
        ipa_to_id=fake_ipa_to_id,
        id_to_ipa={v: k for k, v in fake_ipa_to_id.items()},
    )
    fake_aligner = MagicMock()
    fake_aligner.align_with_posteriors.return_value = fake_alignment

    with (
        patch("app.api.analyze.get_ssl_predictor", return_value=fake_ssl_predictor),
        patch("app.api.analyze.get_forced_aligner", return_value=fake_aligner),
    ):
        with wav_path.open("rb") as f:
            resp = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "bat bet"},
            )
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["alignment_meta"]["status"] == "available"
        assert payload["pronunciation_diagnostics"]["status"] == "available"
        assert payload["prosody"]["stress_pattern"] in {"bat", "bet"}
        assert payload["prosody"]["npvi"] is not None

    # Now verify graceful fallback when mHuBERT assets are missing
    with (
        patch("app.api.analyze.get_ssl_predictor", return_value=fake_ssl_predictor),
        patch("app.api.analyze.get_forced_aligner", side_effect=FileNotFoundError("not staged")),
    ):
        with wav_path.open("rb") as f:
            resp_fallback = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "bat bet"},
            )
        assert resp_fallback.status_code == 200
        fb = resp_fallback.json()
        assert fb["success"] is True
        assert fb["pronunciation_diagnostics"]["status"] == "unavailable"
        assert fb["alignment"] is None


def test_weakness_summary_syllable_severity_and_skips_not_reached() -> None:
    from src.models.alignment import (
        AlignmentResult,
        PhonemeAlignment,
        SentenceAlignment,
        SyllableAlignment,
        WordAlignment,
    )
    from src.models.pronunciation_diagnostics import evaluate_pronunciation_diagnostics

    ipa_to_id = {
        "θ": 42,
        "s": 21,
        "ɜ": 34,
        "d": 6,
        "eɪ": 30,
        "ɪ": 37,
        "iː": 38,
        "ʃ": 41,
        "p": 18,
        "sil": 0,
    }
    lp = np.full((50, 46), -5.0, dtype=np.float32)
    lp[:, 45] = -1.0
    # Make θ weak and s strong in frames 2..8
    lp[2:8, 42] = -3.9
    lp[2:8, 21] = -0.1

    sent = SentenceAlignment(
        text="Thursday unread",
        words=[
            WordAlignment(
                word="Thursday",
                start_time=0.04,
                end_time=0.40,
                phonemes=[
                    PhonemeAlignment("θ", 0.04, 0.16, -3.9, False, "s", False, False),
                    PhonemeAlignment("ɜ", 0.16, 0.24, -0.2, False, "ɜ", True, True),
                    PhonemeAlignment("d", 0.24, 0.30, -0.2, False, "d", False, False),
                    PhonemeAlignment("eɪ", 0.30, 0.40, -0.2, False, "eɪ", True, True),
                ],
                not_reached=False,
                syllables=[
                    SyllableAlignment(0, ["θ", "ɜ"], ["s", "ɜ"], 0.04, 0.24, -2.1, "clear"),
                    SyllableAlignment(1, ["d", "eɪ"], ["d", "eɪ"], 0.24, 0.40, -0.2, "clear"),
                ],
            ),
            WordAlignment(
                word="unread",
                start_time=0.0,
                end_time=0.0,
                phonemes=[PhonemeAlignment("θ", 0.0, 0.0, 0.0, False, None, False, False)],
                not_reached=True,
                syllables=[],
            ),
        ],
        total_duration=1.0,
        overall_score=-1.0,
    )
    alignment_res = AlignmentResult(
        errors=[],
        alignment=sent,
        log_probs=lp,
        ipa_to_id=ipa_to_id,
        id_to_ipa={v: k for k, v in ipa_to_id.items()},
    )

    out, enriched = evaluate_pronunciation_diagnostics(alignment_res)
    assert out["status"] == "available"
    assert len(out["weakness_summary"]) >= 1
    first = out["weakness_summary"][0]
    assert first["drill_passage_id"] == "dental_fricatives"
    assert first["sample_word"]["word"] == "Thursday"
    # Mild diagnostic margin (-3.8 between -4.5 and -1.2) should classify yellow,
    # leaving unaffected phonemes clear inside the same syllable.
    assert enriched[0]["severity"] == "yellow"
    assert sent.words[0].phonemes[0].severity == "yellow"
    assert sent.words[0].phonemes[1].severity == "clear"
    assert sent.words[0].syllables[0].severity == "yellow"
    assert sent.words[0].syllables[0].phoneme_severities == ["yellow", "clear"]
    assert sent.words[0].syllables[1].severity == "clear"
    # Unread word should not appear in flagged words
    flagged_words = [fw["word"] for cat in out["categories"] for fw in cat["flagged_words"]]
    assert "unread" not in flagged_words


def test_diagnostics_merge_multiple_errors_per_syllable_and_serialize_in_api(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    from src.models.alignment import SyllableAlignment

    ipa_to_id = {
        "d": 4,
        "ɛ": 36,
        "s": 22,
        "k": 12,
        "sil": 0,
    }
    lp = np.full((50, 46), -6.0, dtype=np.float32)
    lp[:, 45] = -0.5
    # Word "desks" in frames [2..20]: mild vowel substitution (-2.5), dropped final /k/ (-5.5 < -4.5)
    lp[2:6, ipa_to_id["d"]] = -0.1
    lp[6:10, ipa_to_id["ɛ"]] = -2.6
    lp[6:10, 29] = -0.1  # 'æ'
    ipa_to_id["æ"] = 29
    lp[10:15, ipa_to_id["s"]] = -0.1
    lp[15:20, 45] = -0.1  # blank-dominated final /k/
    lp[15:20, ipa_to_id["k"]] = -5.6

    sent = SentenceAlignment(
        text="desk",
        words=[
            WordAlignment(
                word="desk",
                start_time=0.04,
                end_time=0.40,
                phonemes=[
                    PhonemeAlignment("d", 0.04, 0.12, -0.1, False, "d", False, True),
                    PhonemeAlignment("ɛ", 0.12, 0.20, -2.5, False, "æ", True, True, "yellow"),
                    PhonemeAlignment("s", 0.20, 0.30, -0.1, False, "s", False, False),
                    PhonemeAlignment("k", 0.30, 0.40, -0.2, False, "k", False, False),
                ],
                not_reached=False,
                syllables=[
                    SyllableAlignment(
                        0,
                        ["d", "ɛ", "s", "k"],
                        ["d", "æ", "s", "k"],
                        0.04,
                        0.40,
                        -2.5,
                        "clear",
                        ["clear", "yellow", "clear", "clear"],
                    )
                ],
            )
        ],
        total_duration=1.0,
        overall_score=-0.7,
    )
    ar = AlignmentResult(
        errors=[],
        alignment=sent,
        log_probs=lp,
        ipa_to_id=ipa_to_id,
        id_to_ipa={v: k for k, v in ipa_to_id.items()},
    )
    diag, errs = evaluate_pronunciation_diagnostics(ar)
    assert diag["flagged_count"] == 2
    assert [e["severity"] for e in errs] == ["yellow", "red"]
    # Both errors in the single syllable must merge without breaking after the first one.
    assert sent.words[0].syllables[0].severity == "red"
    assert sent.words[0].syllables[0].phoneme_severities == ["clear", "yellow", "clear", "red"]
    assert sent.words[0].phonemes[3].predicted_phoneme == "<deleted>"

    # Verify /api/analyze serializes AFTER evaluate_pronunciation_diagnostics merges severities.
    sent.words[0].syllables[0].severity = "clear"
    sent.words[0].syllables[0].phoneme_severities = ["clear", "yellow", "clear", "clear"]
    sent.words[0].phonemes[3].severity = "clear"
    sent.words[0].phonemes[3].predicted_phoneme = "k"

    client = TestClient(app)
    wav_path = dummy_wav_factory(duration=1.0, frequency=220.0)
    fake_ssl_predictor = MagicMock()
    fake_ssl_predictor.device = "cpu"
    fake_ssl_predictor.predict_with_metadata.return_value = {
        "tvs": torch.full((50, 9), 0.5),
        "tvs_raw": torch.full((50, 9), 0.5),
        "labiodental_retraction": torch.zeros(50),
        "metadata": {"model_version": "r5", "device": "cpu"},
    }
    fake_aligner = MagicMock()
    fake_aligner.align_with_posteriors.return_value = ar

    with (
        patch("app.api.analyze.get_ssl_predictor", return_value=fake_ssl_predictor),
        patch("app.api.analyze.get_forced_aligner", return_value=fake_aligner),
    ):
        with wav_path.open("rb") as f:
            resp = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "desk"},
            )
    assert resp.status_code == 200
    payload = resp.json()
    syl_payload = payload["alignment"]["words"][0]["syllables"][0]
    assert syl_payload["severity"] == "red"
    assert syl_payload["phoneme_severities"] == ["clear", "yellow", "clear", "red"]
    assert payload["alignment"]["words"][0]["phonemes"][3]["severity"] == "red"
