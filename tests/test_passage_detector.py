"""Unit and API tests for offline known-passage detection."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
import pytest
import torch
from fastapi.testclient import TestClient

from app.main import app
from src.models.alignment import ForcedAligner
from src.models.diagnostic_passages import all_known_passages
from src.models.g2p import OfflineEnglishG2P
from src.models.mhubert_encoder import DEFAULT_MHUBERT_BUNDLE
from src.models.passage_detector import (
    decode_greedy_ctc_phones,
    detect_known_passage,
    score_text_match,
)


def _fake_vocab(g2p: OfflineEnglishG2P) -> tuple[dict[str, int], dict[int, str], int]:
    phones: set[str] = set()
    for passage in all_known_passages():
        for wp in g2p.text_to_words(passage.text):
            phones.update(wp.phonemes)
    sorted_phones = sorted(phones)
    ipa_to_id = {"sil": 0}
    for idx, phone in enumerate(sorted_phones, start=1):
        ipa_to_id[phone] = idx
    blank_id = len(ipa_to_id) + 1
    id_to_ipa = {v: k for k, v in ipa_to_id.items()}
    return ipa_to_id, id_to_ipa, blank_id


def _synthesize_log_probs_for_phones(
    phones: list[str],
    ipa_to_id: dict[str, int],
    blank_id: int,
    *,
    drop_every: int | None = None,
) -> np.ndarray:
    seq: list[int] = [blank_id]
    for idx, phone in enumerate(phones):
        if drop_every and idx % drop_every == 1:
            continue
        tok_id = ipa_to_id[phone]
        seq.extend([tok_id, tok_id, blank_id])
    lp = np.full((len(seq), blank_id + 1), -6.0, dtype=np.float32)
    for t, tok_id in enumerate(seq):
        lp[t, tok_id] = -0.05
    return lp


def test_decode_greedy_ctc_phones_collapses_repeats_blanks_and_silence() -> None:
    id_to_ipa = {0: "sil", 1: "k", 2: "æ", 3: "t"}
    blank_id = 4
    lp = np.full((8, 5), -5.0, dtype=np.float32)
    for t, tok in enumerate([0, 1, 1, 4, 2, 3, 3, 0]):
        lp[t, tok] = -0.1
    assert decode_greedy_ctc_phones(lp, id_to_ipa, blank_id) == ["k", "æ", "t"]


def test_detect_known_passage_matches_all_11_passages_partial_and_noisy() -> None:
    cmudict = DEFAULT_MHUBERT_BUNDLE / "cmudict_ipa.json"
    g2p = OfflineEnglishG2P(cmudict_path=cmudict if cmudict.is_file() else None)
    ipa_to_id, id_to_ipa, blank_id = _fake_vocab(g2p)

    for passage in all_known_passages():
        cand_phones = [p for wp in g2p.text_to_words(passage.text) for p in wp.phonemes]
        lp_exact = _synthesize_log_probs_for_phones(cand_phones, ipa_to_id, blank_id)
        match = detect_known_passage(lp_exact, ipa_to_id, id_to_ipa, g2p, blank_id=blank_id)
        assert match is not None
        assert match.passage.id == passage.id
        assert match.confidence > 0.9

    # Noisy input (every 5th phoneme dropped) on quick_diagnostic
    quick = all_known_passages()[0]
    quick_phones = [p for wp in g2p.text_to_words(quick.text) for p in wp.phonemes]
    lp_noisy = _synthesize_log_probs_for_phones(quick_phones, ipa_to_id, blank_id, drop_every=5)
    noisy_match = detect_known_passage(lp_noisy, ipa_to_id, id_to_ipa, g2p, blank_id=blank_id)
    assert noisy_match is not None
    assert noisy_match.passage.id == "quick_diagnostic"

    # Partial prefix (first 6 words of full_diagnostic)
    full = all_known_passages()[1]
    prefix_text = " ".join(full.text.split()[:6])
    prefix_phones = [p for wp in g2p.text_to_words(prefix_text) for p in wp.phonemes]
    lp_prefix = _synthesize_log_probs_for_phones(prefix_phones, ipa_to_id, blank_id)
    prefix_match = detect_known_passage(lp_prefix, ipa_to_id, id_to_ipa, g2p, blank_id=blank_id)
    assert prefix_match is not None
    assert prefix_match.passage.id == "full_diagnostic"

    # Reject short/silent input
    lp_silence = np.full((20, blank_id + 1), -6.0, dtype=np.float32)
    lp_silence[:, blank_id] = -0.05
    assert detect_known_passage(lp_silence, ipa_to_id, id_to_ipa, g2p, blank_id=blank_id) is None

    # Reject completely unrelated short utterance
    unrelated = [p for wp in g2p.text_to_words("banana helicopter umbrella") for p in wp.phonemes]
    lp_unrelated = _synthesize_log_probs_for_phones(unrelated, ipa_to_id, blank_id)
    assert detect_known_passage(lp_unrelated, ipa_to_id, id_to_ipa, g2p, blank_id=blank_id) is None
    assert score_text_match(
        unrelated, "banana helicopter umbrella", ipa_to_id, g2p
    ) == pytest.approx(1.0)


def test_analyze_endpoint_auto_detect_and_suggestion_modes(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    client = TestClient(app)
    wav_path = dummy_wav_factory(duration=1.0, frequency=220.0)
    g2p = OfflineEnglishG2P(cmudict_path="/nonexistent/cmudict.json")
    ipa_to_id, id_to_ipa, blank_id = _fake_vocab(g2p)
    target_passage = next(p for p in all_known_passages() if p.id == "g2_block_c_labiodentals")
    target_phones = [p for wp in g2p.text_to_words(target_passage.text) for p in wp.phonemes]
    lp_match = _synthesize_log_probs_for_phones(target_phones, ipa_to_id, blank_id)

    class _FakeEncoder:
        def extract_features(
            self, audio_tensor: torch.Tensor, sample_rate: int = 16000
        ) -> torch.Tensor:
            del audio_tensor, sample_rate
            return torch.zeros((lp_match.shape[0], 768), dtype=torch.float32)

    class _FakeHead:
        def __init__(self, lp: np.ndarray) -> None:
            self._lp = lp
            self.ipa_to_id = ipa_to_id
            self.id_to_ipa = id_to_ipa
            self.blank_id = blank_id

        def predict_log_probs(self, hidden_states: torch.Tensor) -> np.ndarray:
            del hidden_states
            return self._lp

    fake_ssl_predictor = MagicMock()
    fake_ssl_predictor.device = "cpu"
    fake_ssl_predictor.predict_with_metadata.return_value = {
        "tvs": torch.full((50, 9), 0.5),
        "tvs_raw": torch.full((50, 9), 0.5),
        "labiodental_retraction": torch.zeros(50),
        "metadata": {"model_version": "r5", "device": "cpu"},
    }

    aligner_hit = ForcedAligner(encoder=_FakeEncoder(), ctc_head=_FakeHead(lp_match), g2p=g2p)
    with (
        patch("app.api.analyze.get_ssl_predictor", return_value=fake_ssl_predictor),
        patch("app.api.analyze.get_forced_aligner", return_value=aligner_hit),
    ):
        # Mode 1: auto_detect=True with empty target_text picks the spoken passage
        with wav_path.open("rb") as f:
            resp = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "", "auto_detect": "true"},
            )
        assert resp.status_code == 200
        data = resp.json()
        assert data["target_text"] == target_passage.text
        assert data["detected_passage"]["id"] == "g2_block_c_labiodentals"
        assert data["detected_passage"]["auto_applied"] is True

        # Mode 2: auto_detect=False with mismatched target_text suggests switch
        with wav_path.open("rb") as f:
            resp_suggest = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "Wait right here until the cold rain clears."},
            )
        assert resp_suggest.status_code == 200
        suggest = resp_suggest.json()
        assert suggest["detected_passage"]["id"] == "g2_block_c_labiodentals"
        assert suggest["detected_passage"]["auto_applied"] is False

    # Mode 3: auto_detect=True on unmatched speech returns HTTP 400
    lp_blank = np.full((25, blank_id + 1), -6.0, dtype=np.float32)
    lp_blank[:, blank_id] = -0.05
    aligner_miss = ForcedAligner(encoder=_FakeEncoder(), ctc_head=_FakeHead(lp_blank), g2p=g2p)
    with (
        patch("app.api.analyze.get_ssl_predictor", return_value=fake_ssl_predictor),
        patch("app.api.analyze.get_forced_aligner", return_value=aligner_miss),
    ):
        with wav_path.open("rb") as f:
            resp_miss = client.post(
                "/api/analyze",
                files={"audio": ("test.wav", f, "audio/wav")},
                data={"target_text": "", "auto_detect": "true"},
            )
        assert resp_miss.status_code == 400
