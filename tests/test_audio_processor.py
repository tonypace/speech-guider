"""Test audio processor module for prosody analysis."""

import math
from collections.abc import Callable
from pathlib import Path

import numpy as np

from src.audio.processor import AudioContext, ProsodyAnalyzer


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
