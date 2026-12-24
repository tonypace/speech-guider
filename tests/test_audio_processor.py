"""Test audio processor module for prosody analysis."""

import math
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from app.api.analyze import _extract_aligned_intervals, serialize_prosody
from src.audio.processor import (
    AudioContext,
    PitchContour,
    ProsodyAnalyzer,
    ProsodyMetrics,
    RhythmMetrics,
)


def test_audio_context(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test AudioContext initialization and downsampled tensor extraction."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    samples = context.get_downsampled_tensor()

    assert context.total_duration > 0
    assert len(samples) > 0
    assert samples.dtype == np.float32
    assert np.max(np.abs(samples)) <= 1.0


def test_pitch_analysis(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test pitch (F0) extraction."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    analyzer = ProsodyAnalyzer(context)
    pitch = analyzer.analyze_pitch()

    assert pitch is not None
    assert len(pitch.f0_values) > 0
    assert pitch.f0_range >= 0


def test_rhythm_analysis(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test rhythm analysis using nPVI."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    analyzer = ProsodyAnalyzer(context)

    vowel_timestamps = [
        (0.0, 0.1),
        (0.2, 0.25),
        (0.4, 0.55),
        (0.6, 0.75),
        (0.9, 1.0),
    ]

    rhythm = analyzer.analyze_rhythm(vowel_timestamps)

    assert rhythm is not None
    assert rhythm.npvi is not None
    assert rhythm.npvi >= 0.0
    assert rhythm.classification in [
        "stress-timed",
        "syllable-timed",
        "insufficient_data",
    ]
    assert len(rhythm.vowel_durations) == len(vowel_timestamps)


def test_stress_analysis(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test stress pattern analysis."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    analyzer = ProsodyAnalyzer(context)

    word_timestamps = [
        ("hello", 0.0, 0.2),
        ("world", 0.3, 0.5),
        ("test", 0.6, 0.8),
    ]

    stress = analyzer.analyze_stress(word_timestamps)

    assert stress is not None
    assert stress.primary_stress_word in [w[0] for w in word_timestamps]
    assert stress.primary_stress_time >= 0.0
    assert stress.prominence_score > 0.0


def test_stress_uses_word_intensity_frames(dummy_wav_factory: Callable[..., Path]) -> None:
    """Equal-pitch words should retain their local intensity difference."""
    sample_rate = 16000
    times = np.arange(2 * sample_rate) / sample_rate
    waveform = np.sin(2 * np.pi * 200 * times) * np.where(times < 1.0, 0.04, 0.6)
    path = dummy_wav_factory(sample_rate=sample_rate, waveform=waveform)
    analyzer = ProsodyAnalyzer(AudioContext(str(path)))

    soft = analyzer.analyze_stress([("soft", 0.2, 0.8)])
    loud = analyzer.analyze_stress([("loud", 1.2, 1.8)])
    assert soft is not None
    assert loud is not None
    assert loud.prominence_score - soft.prominence_score > 0.2
    stress = analyzer.analyze_stress([("soft", 0.2, 0.8), ("loud", 1.2, 1.8)])
    assert stress is not None
    assert stress.primary_stress_word == "loud"


def test_complete_prosody_analysis(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test complete prosody analysis pipeline with voice quality."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    analyzer = ProsodyAnalyzer(context)

    vowel_timestamps = [(0.0, 0.1), (0.2, 0.3), (0.4, 0.5), (0.6, 0.7)]
    word_timestamps = [("hello", 0.0, 0.2), ("world", 0.3, 0.5), ("test", 0.6, 0.8)]

    prosody = analyzer.analyze_complete(vowel_timestamps, word_timestamps)

    assert prosody is not None
    assert prosody.pitch is not None
    assert prosody.rhythm is not None
    assert prosody.stress is not None
    assert prosody.voice_quality is not None


def test_voice_quality_analysis(dummy_wav_factory: Callable[..., Path]) -> None:
    """Test voice quality metrics extraction."""
    wav_path = dummy_wav_factory(duration=2.0, frequency=200.0, modulated=True)

    context = AudioContext(str(wav_path))
    analyzer = ProsodyAnalyzer(context)
    vq = analyzer.analyze_voice_quality()

    assert vq is not None
    assert isinstance(vq.jitter_local, float)
    assert isinstance(vq.shimmer_local, float)
    assert isinstance(vq.cpps, float)
    assert math.isfinite(vq.cpps)
    assert vq.cpps > 0.0
    assert isinstance(vq.spectral_tilt, float)
    assert vq.jitter_local >= 0
    assert vq.shimmer_local >= 0


def test_spectral_tilt_downmixes_stereo_and_scales_db_per_octave() -> None:
    import parselmouth

    sr = 16000
    n = sr
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    mag = np.where(freqs > 0, 1.0 / np.maximum(freqs, 1.0), 0.0)
    mono = np.fft.irfft(mag * len(freqs), n=n).astype(np.float64)
    mono_sound = parselmouth.Sound(mono, sampling_frequency=sr)
    stereo_sound = parselmouth.Sound(np.vstack([mono, mono]), sampling_frequency=sr)

    ctx = AudioContext.__new__(AudioContext)
    ctx.audio_filepath = Path("synthetic.wav")
    ctx.total_duration = 1.0
    ctx.praat_sound = mono_sound
    ctx.original_sample_rate = sr
    analyzer = ProsodyAnalyzer(ctx)

    mono_tilt = analyzer._compute_spectral_tilt(mono_sound)
    stereo_tilt = analyzer._compute_spectral_tilt(stereo_sound)
    assert stereo_tilt == mono_tilt or math.isclose(stereo_tilt, mono_tilt, rel_tol=1e-4)
    # 1/f amplitude spectrum decays at -6.02 dB/octave.
    assert -6.5 < mono_tilt < -5.5


@pytest.mark.parametrize("rate", [16000, 24000])
def test_waveform_contains_every_mono_sample(
    rate: int, dummy_wav_factory: Callable[..., Path]
) -> None:
    """AudioContext must preserve the waveform sample axis during resampling."""
    wav_path = dummy_wav_factory(
        "waveform.wav", duration=1.0, sample_rate=rate, frequency=220.0, amplitude=0.5
    )
    samples = AudioContext(str(wav_path)).get_downsampled_tensor()
    assert samples.shape == (16000,)
    assert samples.dtype == np.float32
    assert np.std(samples) > 0.3


@pytest.mark.parametrize("base", [100.0, 200.0])
def test_coaching_uses_frequency_ratio_and_keeps_hz_payload(base: float) -> None:
    pitch = PitchContour([0.0, base, base * 2, float("nan")], base, base * 1.5, 1.0)
    assert pitch.range_semitones == pytest.approx(12.0)
    rhythm = RhythmMetrics(npvi=None, vowel_durations=[], classification="insufficient_data")
    payload = serialize_prosody(ProsodyMetrics(pitch=pitch, rhythm=rhythm, stress=None))
    assert payload["pitch_range"] == base
    assert payload["pitch_range_semitones"] == pytest.approx(12.0)
    assert payload["pitch_range_label"] == "measured pitch range"


def test_praat_tracks_known_octave_sweep(tmp_path: Path) -> None:
    rate = 16000
    time = np.arange(rate * 2) / rate
    # Integrate a linear 120 -> 240 Hz sweep; phase is cycles, not instantaneous F0*t.
    phase = 120 * time + 0.5 * 60 * time**2
    signal = 0.5 * np.sin(2 * math.pi * phase)
    path = tmp_path / "octave.wav"
    sf.write(path, signal, rate)
    pitch = ProsodyAnalyzer(AudioContext(str(path))).analyze_pitch()
    assert 10.0 < pitch.range_semitones <= 12.5
    assert 165 < pitch.mean_f0 < 195


def test_unvoiced_pitch_has_zero_movement() -> None:
    assert PitchContour([0.0, float("nan")], 0, 0, 0).range_semitones == 0.0


@pytest.mark.parametrize(
    ("intervals", "expected"),
    [
        ([], None),
        ([(0.0, 0.1)], None),
        ([(0.0, 0.1), (0.2, 0.3)], 0.0),
        ([(0.0, 0.1), (0.2, 0.4)], 200 / 3),
        ([(0.0, 0.0), (0.2, 0.3)], None),
        ([(0.0, float("nan")), (0.2, 0.3)], None),
        ([(0.0, 0.3), (0.2, 0.4)], None),
    ],
)
def test_npvi_reference_values(
    intervals: list[tuple[float, float]], expected: float | None
) -> None:
    analyzer = object.__new__(ProsodyAnalyzer)
    result = analyzer.analyze_rhythm(intervals)
    if expected is None:
        assert result.npvi is None
    else:
        assert result.npvi == pytest.approx(expected, abs=1e-10)


def test_ctc_single_frame_vowel_spikes_yield_nonzero_npvi(
    dummy_wav_factory: Callable[..., Path],
) -> None:
    """Voronoi gap expansion prevents 20ms CTC spikes from collapsing nPVI to ~0."""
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
