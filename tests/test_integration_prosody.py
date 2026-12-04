"""Integration test for prosody analysis in the application."""

from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest
import torch

from src.audio import AudioContext, ProsodyAnalyzer
from src.models.alignment import ForcedAligner
from src.models.g2p import CTC_V1_PHONES, OfflineEnglishG2P


def test_prosody_extraction_from_audio(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test prosody metrics can be extracted from real audio."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    audio_context = AudioContext(str(wav_path))
    prosody_analyzer = ProsodyAnalyzer(audio_context)

    prosody = prosody_analyzer.analyze_complete(vowel_timestamps=[], word_timestamps=[])

    assert prosody is not None
    assert hasattr(prosody, "pitch")
    assert hasattr(prosody, "rhythm")
    assert hasattr(prosody, "stress")
    assert prosody.pitch is not None
    assert prosody.pitch.f0_range >= 0.0
    assert len(prosody.pitch.f0_values) > 0


def test_forced_aligner_placeholder() -> None:
    """Test forced aligner returns alignment results using offline stubs without downloaded weights."""
    audio_tensor = torch.linspace(0.0, 2.0, int(16_000 * 2.0))
    waveform = torch.sin(2 * torch.pi * 440 * audio_tensor).float()

    phones = sorted(CTC_V1_PHONES)
    blank_id = len(phones)
    ipa_to_id = {p: i for i, p in enumerate(phones)}
    id_to_ipa = {i: p for p, i in ipa_to_id.items()}

    class _StubEncoder:
        def extract_features(
            self, audio_tensor: torch.Tensor, sample_rate: int = 16000
        ) -> torch.Tensor:
            del sample_rate
            n_frames = max(1, int(audio_tensor.numel() // 320))
            return torch.zeros((n_frames, 768), dtype=torch.float32)

    class _StubHead:
        def __init__(self) -> None:
            self.ipa_to_id = ipa_to_id
            self.id_to_ipa = id_to_ipa
            self.blank_id = blank_id

        def predict_log_probs(self, hidden_states: torch.Tensor) -> np.ndarray:
            n_frames = int(hidden_states.shape[0])
            lp = np.full((n_frames, blank_id + 1), -4.0, dtype=np.float32)
            lp[:, blank_id] = -0.2
            return lp

    aligner = ForcedAligner(
        encoder=_StubEncoder(),
        ctc_head=_StubHead(),
        g2p=OfflineEnglishG2P(cmudict_path="/nonexistent/cmudict.json"),
    )
    _errors, alignment = aligner.analyze_pronunciation(waveform, "the weather is hot")

    assert alignment is not None
    assert alignment.total_duration == 2.0


def test_ctc_single_frame_vowel_spikes_yield_nonzero_npvi(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    """Voronoi gap expansion prevents 20ms CTC spikes from collapsing nPVI to ~0."""
    from types import SimpleNamespace

    from app.api.analyze import _extract_aligned_intervals

    words = [
        SimpleNamespace(
            word="the",
            start_time=0.10,
            end_time=0.22,
            not_reached=False,
            phonemes=[
                SimpleNamespace(phoneme="ð", start_time=0.10, end_time=0.12, is_vowel=False),
                SimpleNamespace(phoneme="ə", start_time=0.18, end_time=0.20, is_vowel=True),
            ],
        ),
        SimpleNamespace(
            word="sheep",
            start_time=0.30,
            end_time=0.66,
            not_reached=False,
            phonemes=[
                SimpleNamespace(phoneme="ʃ", start_time=0.30, end_time=0.32, is_vowel=False),
                SimpleNamespace(phoneme="i", start_time=0.44, end_time=0.46, is_vowel=True),
                SimpleNamespace(phoneme="p", start_time=0.64, end_time=0.66, is_vowel=False),
            ],
        ),
        SimpleNamespace(
            word="left",
            start_time=0.80,
            end_time=1.00,
            not_reached=False,
            phonemes=[
                SimpleNamespace(phoneme="l", start_time=0.80, end_time=0.82, is_vowel=False),
                SimpleNamespace(phoneme="ɛ", start_time=0.88, end_time=0.90, is_vowel=True),
                SimpleNamespace(phoneme="f", start_time=0.94, end_time=0.96, is_vowel=False),
                SimpleNamespace(phoneme="t", start_time=0.98, end_time=1.00, is_vowel=False),
            ],
        ),
    ]
    alignment_result = SimpleNamespace(alignment=SimpleNamespace(words=words))
    vowel_intervals, word_timestamps = _extract_aligned_intervals(alignment_result)

    assert len(vowel_intervals) == 3
    assert len(word_timestamps) == 3

    wav_path = dummy_wav_factory(duration=1.2, frequency=200.0)
    analyzer = ProsodyAnalyzer(AudioContext(str(wav_path)))
    rhythm = analyzer.analyze_rhythm(vowel_intervals)
    assert rhythm.npvi is not None
    assert rhythm.npvi > 25.0


def test_equal_vowel_durations_suppress_ieee754_noise(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    """Truly equal vowel durations should yield exact 0.0, not ~1e-12."""
    wav_path = dummy_wav_factory(duration=1.2, frequency=200.0)
    analyzer = ProsodyAnalyzer(AudioContext(str(wav_path)))
    rhythm = analyzer.analyze_rhythm([(0.10, 0.12), (0.30, 0.32), (0.50, 0.52), (0.70, 0.72)])
    assert rhythm.npvi == 0.0


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
