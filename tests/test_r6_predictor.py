"""Unit and integration tests for R6 streaming predictor and R6-default selection."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import soundfile as sf
import torch

from src.models.aai_adapter import r4_trajectory_to_canonical_frames
from src.models.r6_predictor import (
    DEFAULT_R6_BUNDLE,
    R6_CHANNELS_13,
    R6AAIPredictor,
    apply_place_heads,
    stitch_ov2,
)
from src.services import model_cache

HAS_R6_BUNDLE = (DEFAULT_R6_BUNDLE / "configs" / "r6_streaming_contract.json").is_file()
HAS_R6_COREML = any(
    (DEFAULT_R6_BUNDLE / f"coreml_{p}" / "r6_mhubert_l8.mlpackage" / "Manifest.json").is_file()
    for p in ("fp16", "fp32")
)


def test_stitch_ov2_blends_two_overlap_frames_causally() -> None:
    hops = np.zeros((2, 7, 1), dtype=np.float32)
    hops[0, :5, 0] = [1, 2, 3, 4, 5]
    hops[0, 5:7, 0] = [10, 20]
    hops[1, :5, 0] = [1, 5, 6, 7, 8]
    stitched = stitch_ov2(hops)
    assert stitched.shape == (10, 1)
    assert np.allclose(stitched[:5, 0], [1, 2, 3, 4, 5])
    assert stitched[5, 0] == pytest.approx((2.0 / 3.0) * 10.0 + (1.0 / 3.0) * 1.0)
    assert stitched[6, 0] == pytest.approx((1.0 / 3.0) * 20.0 + (2.0 / 3.0) * 5.0)
    assert np.allclose(stitched[7:, 0], [6, 7, 8])


def test_apply_place_heads_gates_dental_and_labiodental_channels() -> None:
    frames = np.zeros((2, 13), dtype=np.float32)
    frames[:, 2] = -0.02  # LAB_RET negative baseline
    frames[:, 3] = 0.40  # APX_S
    frames[:, 4] = 0.30  # APX_CD
    probs = np.array([[1.0, 0.0], [0.0, 1.0]], dtype=np.float32)
    gated = apply_place_heads(frames, probs, dental_threshold=0.85, labiodental_threshold=0.75)
    assert gated[0, 2] == pytest.approx(0.0)
    assert gated[0, 3] == pytest.approx(0.06)
    assert gated[0, 4] == pytest.approx(0.14)
    assert gated[1, 2] == pytest.approx(0.85)
    assert gated[1, 3] == pytest.approx(0.40)
    assert gated[1, 4] == pytest.approx(0.30)


def test_r6_contract_validation_rejects_bad_contract(tmp_path: Path) -> None:
    cfg_dir = tmp_path / "configs"
    cfg_dir.mkdir(parents=True)
    predictor = R6AAIPredictor(bundle_path=tmp_path)
    with pytest.raises(FileNotFoundError):
        predictor.load()

    (cfg_dir / "r6_streaming_contract.json").write_text(
        json.dumps({"format_version": "wrong", "channels_13": list(R6_CHANNELS_13)}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Unsupported R6 streaming contract"):
        predictor.load()


def test_resolve_ssl_model_version_prefers_r6_then_r5_then_r4(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for env_key in (
        "SSL_AAI_MODEL_VERSION",
        "R6_BUNDLE_PATH",
        "R5_BUNDLE_PATH",
        "SSL_AAI_BUNDLE_PATH",
        "SSL_AAI_CHECKPOINT_PATH",
    ):
        monkeypatch.delenv(env_key, raising=False)
    monkeypatch.setattr(model_cache, "SSLAAIPredictor", model_cache._ORIG_SSL_PREDICTOR_CLS)
    monkeypatch.setattr(model_cache, "_has_r6_bundle", lambda _p: True)
    monkeypatch.setattr(model_cache, "_has_r5_bundle", lambda _p: True)
    assert model_cache.resolve_ssl_model_version() == "r6"

    monkeypatch.setattr(model_cache, "_has_r6_bundle", lambda _p: False)
    assert model_cache.resolve_ssl_model_version() == "r5"

    monkeypatch.setattr(model_cache, "_has_r5_bundle", lambda _p: False)
    assert model_cache.resolve_ssl_model_version() == "r4"

    monkeypatch.setenv("R5_BUNDLE_PATH", "/tmp/r5")
    monkeypatch.setattr(model_cache, "_has_r6_bundle", lambda _p: True)
    monkeypatch.setattr(model_cache, "_has_r5_bundle", lambda _p: True)
    assert model_cache.resolve_ssl_model_version() == "r5"

    monkeypatch.setenv("R6_BUNDLE_PATH", "/tmp/r6")
    assert model_cache.resolve_ssl_model_version() == "r6"

    monkeypatch.setenv("SSL_AAI_MODEL_VERSION", "r4")
    assert model_cache.resolve_ssl_model_version() == "r4"

    monkeypatch.delenv("SSL_AAI_MODEL_VERSION")
    monkeypatch.setattr(model_cache, "SSLAAIPredictor", object())
    assert model_cache.resolve_ssl_model_version() == "r4"


def test_canonical_frames_include_r6_blade_and_pitch_channels() -> None:
    tvs = np.full((3, 9), 0.5, dtype=np.float32)
    frames = r4_trajectory_to_canonical_frames(
        tvs,
        np.array([0.1, 0.2, 1.5], dtype=np.float32),
        sibilance=np.array([0.0, 0.5, 0.8], dtype=np.float32),
        tongue_tip_pitch=np.array([0.2, 0.5, 0.9], dtype=np.float32),
        tongue_blade_constriction_location=np.array([0.3, 0.4, 0.6], dtype=np.float32),
        tongue_blade_constriction_degree=np.array([0.1, 0.7, 1.2], dtype=np.float32),
    )
    assert len(frames) == 3
    assert frames[2]["labiodental_retraction"] == pytest.approx(1.0)
    assert frames[2]["tongue_tip_pitch"] == pytest.approx(0.9)
    assert frames[0]["tongue_blade_constriction_location"] == pytest.approx(0.3)
    assert frames[2]["tongue_blade_constriction_degree"] == pytest.approx(1.0)


@pytest.mark.skipif(not HAS_R6_BUNDLE, reason="Local R6 bundle not staged")
@pytest.mark.parametrize("fixture_name", ["ffes0_001_val", "silence_control"])
def test_r6_torchscript_matches_bundled_fixture_parity(fixture_name: str) -> None:
    fdir = DEFAULT_R6_BUNDLE / "fixtures" / fixture_name
    wav, sr = sf.read(fdir / "audio.wav", dtype="float32")
    ref_ov = np.load(fdir / "ref_stitched_ov2_13ch.npy")

    predictor = R6AAIPredictor(bundle_path=DEFAULT_R6_BUNDLE, runtime_backend="torchscript")
    predictor.load()
    try:
        out: dict[str, Any] = predictor.predict_with_metadata(
            torch.from_numpy(wav), sr, capture_parity=True
        )
    finally:
        predictor.cleanup()

    tvs_13 = out["tvs_13ch"].numpy()
    assert tvs_13.shape == ref_ov.shape
    assert np.isfinite(tvs_13).all()
    assert out["metadata"]["model_version"] == "r6"
    assert float(np.max(np.abs(tvs_13 - ref_ov))) < 1e-4
    assert out["parity_capture"]["committed_11ch"].shape[2] == 11


@pytest.mark.skipif(
    not (HAS_R6_BUNDLE and HAS_R6_COREML), reason="Local R6 Core ML package not staged"
)
@pytest.mark.parametrize("fixture_name", ["ffes0_001_val", "silence_control"])
def test_r6_coreml_matches_bundled_fixture_parity(fixture_name: str) -> None:
    fdir = DEFAULT_R6_BUNDLE / "fixtures" / fixture_name
    wav, sr = sf.read(fdir / "audio.wav", dtype="float32")
    ref_ov = np.load(fdir / "ref_stitched_ov2_13ch.npy")

    predictor = R6AAIPredictor(bundle_path=DEFAULT_R6_BUNDLE, runtime_backend="coreml_split")
    predictor.load()
    try:
        out: dict[str, Any] = predictor.predict_with_metadata(torch.from_numpy(wav), sr)
    finally:
        predictor.cleanup()

    tvs_13 = out["tvs_13ch"].numpy()
    assert tvs_13.shape == ref_ov.shape
    assert np.isfinite(tvs_13).all()
    assert out["metadata"]["model_version"] == "r6"
    assert out["metadata"]["runtime_backend"] == "coreml_split"
    assert float(np.mean(np.abs(tvs_13 - ref_ov))) < 5e-3


def test_r6_inference_uses_13ch_state_unblended_bypass_and_short_audio() -> None:
    from app.services.ssl_inference import run_ssl_prediction

    class _FakeR6Predictor:
        def __init__(self) -> None:
            self.bundle_path = Path("/tmp/r6")

        def predict_with_metadata(
            self,
            audio_tensor: torch.Tensor,
            sample_rate: int = 16000,
            **_: Any,
        ) -> dict[str, Any]:
            del audio_tensor, sample_rate
            tvs_13 = torch.tensor(
                [[0.2, 0.3, 0.85, 0.12, 0.08, 0.91, 0.44, 0.27, 0.66, 0.55, 0.11, 0.33, 0.77]],
                dtype=torch.float32,
            )
            return {
                "tvs": tvs_13[:, [0, 1, 3, 4, 8, 9, 10, 11, 12]],
                "tvs_13ch": tvs_13,
                "sibilance": torch.tensor([0.4], dtype=torch.float32),
                "metadata": {"model_version": "r6", "normalization": "physical_arc_v3"},
            }

    res = run_ssl_prediction(
        torch.zeros(1600, dtype=torch.float32),
        16000,
        return_trajectory=True,
        predictor_loader=_FakeR6Predictor,
    )
    anim = res["animation_state"]
    assert anim["labiodental_retraction"] == pytest.approx(0.85)
    assert anim["tongue_tip_pitch"] == pytest.approx(0.91)
    assert anim["tongue_blade_constriction_location"] == pytest.approx(0.44)
    assert anim["tongue_blade_constriction_degree"] == pytest.approx(0.27)
    assert res["metadata"]["normalization"] == "physical_arc_v3"
    assert res["frames"][0]["sibilance"] == pytest.approx(0.4)

    class _HopBypassPredictor(R6AAIPredictor):
        def _run_windows(self, windows: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
            n = len(windows)
            h13 = np.full((n, 7, 13), 0.5, dtype=np.float32)
            hbyp = np.zeros((n, 7, 43), dtype=np.float32)
            if n >= 2:
                hbyp[0, 5, 0] = 9.0
                hbyp[1, 0, 0] = 1.0
            hp2 = np.zeros((n, 7, 2), dtype=np.float32)
            return h13, hbyp, hp2

    pred = _HopBypassPredictor(bundle_path=Path("/tmp/unused"))
    pred._loaded = True
    out = pred.predict_with_metadata(torch.zeros(3200, dtype=torch.float32), 16000)
    assert out["bypass_43d"][5, 0].item() == pytest.approx(1.0)
    assert out["metadata"]["normalization"] == "physical_arc_v3"

    short_windows, short_frames = pred._build_windows(np.zeros(50, dtype=np.float32))
    assert short_windows.shape == (1, 19200)
    assert short_frames == 1
    short_out = pred.predict_with_metadata(torch.zeros(50, dtype=torch.float32), 16000)
    assert short_out["tvs_13ch"].shape == (1, 13)
