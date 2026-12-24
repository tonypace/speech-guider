"""Unit and integration tests for R6 streaming predictor and R6-default selection."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import soundfile as sf
import torch

from app.services.ssl_inference import run_ssl_prediction
from src.models.aai_adapter import (
    r4_trajectory_to_canonical_frames,
    r6_representative_canonical_state,
    r6_trajectory_to_canonical_frames,
)
from src.models.r6_predictor import (
    DEFAULT_R6_BUNDLE,
    INCISOR_LOCATION,
    R6_CHANNELS_13,
    R6AAIPredictor,
    apply_place_head_to_13ch,
    apply_place_heads,
    stitch_ov2,
    stitch_rolling_packets,
)
from src.services import desktop_assets, model_cache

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


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _write_r6_contract(
    bundle_dir: Path, *, baked_in_place: bool = False, include_export_slice: bool = False
) -> None:
    (bundle_dir / "configs").mkdir(parents=True, exist_ok=True)
    contract: dict[str, Any] = {
        "format_version": "r6_streaming_contract_v1",
        "sample_rate_hz": 16000,
        "frame_rate_hz": 50,
        "hop_samples": 1600,
        "window_samples": 19200,
        "lookahead_samples": 1600,
        "feature_frames": 59,
        "committed_slice": [49, 54],
        "do_normalize_waveform": False,
        "rms_floor_dbfs": -55.0,
        "channels_13": list(R6_CHANNELS_13),
        "bypass_dim": 43,
        "seam_blend": "ov2",
        "place_head": {
            "baked_in": baked_in_place,
            "dental_threshold": 0.85,
            "labiodental_threshold": 0.75,
        },
    }
    if include_export_slice:
        contract["export_slice"] = [49, 56]
    (bundle_dir / "configs" / "r6_streaming_contract.json").write_text(
        json.dumps(contract, indent=2), encoding="utf-8"
    )


class _DummyR6E2E3Tuple59(torch.nn.Module):
    def forward(self, raw_window: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        b = raw_window.shape[0]
        pred_13 = torch.full((b, 59, 13), 0.45, dtype=torch.float32)
        pred_13[:, :, 2] = 0.0
        pred_13[:, :, 12] = 0.0
        byp_43 = torch.zeros((b, 59, 43), dtype=torch.float32)
        byp_43[:, :, 40] = -6.0
        byp_43[:, :, 41] = 0.40
        byp_43[:, :, 42] = 0.30
        probs_2 = torch.zeros((b, 59, 2), dtype=torch.float32)
        probs_2[:, :, 0] = 0.95  # strong dental
        return pred_13, byp_43, probs_2


class _DummyR6E2E2Tuple7Frame(torch.nn.Module):
    def forward(self, raw_window: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        b = raw_window.shape[0]
        pred_13 = torch.full((b, 7, 13), 0.50, dtype=torch.float32)
        byp_43 = torch.zeros((b, 7, 43), dtype=torch.float32)
        return pred_13, byp_43


class _DummyR6E2E2Tuple5Frame(torch.nn.Module):
    def forward(self, raw_window: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        b = raw_window.shape[0]
        pred_13 = torch.full((b, 5, 13), 0.40, dtype=torch.float32)
        byp_43 = torch.zeros((b, 5, 43), dtype=torch.float32)
        return pred_13, byp_43


def _build_synthetic_r6_bundle(
    bundle_dir: Path,
    *,
    variant: str = "59_3tuple",
    baked_in_place: bool = False,
) -> None:
    _write_r6_contract(bundle_dir, baked_in_place=baked_in_place)
    ts_dir = bundle_dir / "torchscript"
    ts_dir.mkdir(parents=True, exist_ok=True)
    mod: torch.nn.Module
    if variant == "59_3tuple":
        mod = _DummyR6E2E3Tuple59()
    elif variant == "7_2tuple":
        mod = _DummyR6E2E2Tuple7Frame()
    else:
        mod = _DummyR6E2E2Tuple5Frame()
    traced = torch.jit.trace(mod.eval(), torch.zeros((1, 19200), dtype=torch.float32))
    e2e_path = ts_dir / "r6_end_to_end.ts.pt"
    traced.save(str(e2e_path))

    rel_paths = (
        "configs/r6_streaming_contract.json",
        "torchscript/r6_end_to_end.ts.pt",
    )
    lines = [f"{_sha256_file(bundle_dir / rel)}  {rel}" for rel in rel_paths]
    (bundle_dir / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")


def test_r6_checksum_rejection(tmp_path: Path) -> None:
    tampered = tmp_path / "tampered_r6"
    _build_synthetic_r6_bundle(tampered)
    (tampered / "torchscript" / "r6_end_to_end.ts.pt").write_bytes(b"corrupted")
    bad_cksum = R6AAIPredictor(bundle_path=tampered, runtime_backend="torchscript")
    with pytest.raises(ValueError, match="checksum mismatch"):
        bad_cksum.load()


def test_stitch_rolling_packets_ov2_and_none() -> None:
    preds = np.zeros((2, 59, 13), dtype=np.float32)
    preds[0, 54, :] = 0.9
    preds[0, 55, :] = 0.6
    preds[1, 49, :] = 0.0
    preds[1, 50, :] = 0.0

    ov2 = stitch_rolling_packets(preds, slice(49, 54), seam_blend="ov2")
    assert ov2.shape == (10, 13)
    assert np.allclose(ov2[5], 0.6, atol=1e-5)
    assert np.allclose(ov2[6], 0.2, atol=1e-5)

    raw = stitch_rolling_packets(preds, slice(49, 54), seam_blend="none")
    assert np.allclose(raw[5], 0.0)


def test_apply_place_head_to_13ch_exact_soft_gating() -> None:
    pred = np.full((2, 13), 0.50, dtype=np.float32)
    pred[:, 2] = 0.0
    probs = np.array([[0.95, 0.10], [0.10, 0.95]], dtype=np.float32)
    adj = apply_place_head_to_13ch(pred, probs, dental_threshold=0.85, labiodental_threshold=0.75)
    # g_den = (0.95 - 0.85) / (1.0 - 0.85) = 2/3
    expected_apx_s = (1.0 / 3.0) * 0.50 + (2.0 / 3.0) * INCISOR_LOCATION
    assert adj[0, 3] == pytest.approx(expected_apx_s, abs=1e-5)
    assert adj[0, 4] < pred[0, 4]
    assert adj[1, 2] == pytest.approx(0.85 * ((0.95 - 0.75) / 0.25), abs=1e-5)


def test_r6_predictor_59_7_5_frame_variants_and_baked_in_place(tmp_path: Path) -> None:
    bundle_59 = tmp_path / "r6_59"
    _build_synthetic_r6_bundle(bundle_59, variant="59_3tuple", baked_in_place=False)
    pred = R6AAIPredictor(bundle_path=bundle_59, runtime_backend="torchscript")
    pred.load()
    try:
        res = pred.predict_with_metadata(
            torch.zeros(4800, dtype=torch.float32), 16000, capture_parity=True
        )
        assert res["tvs"].shape == (15, 9)
        assert res["tvs_13ch"].shape == (15, 13)
        assert res["tvs_11ch"].shape == (15, 11)
        assert res["bypass_43d"].shape == (15, 43)
        assert res["channel_names"] == R6_CHANNELS_13
        assert res["metadata"]["channel_schema"] == "thirteen_channel_physical_arc_v3"
        assert res["metadata"]["seam_blend"] == "ov2"
        assert res["metadata"]["place_heads_enabled"] is True
        assert res["tvs_13ch"][0, 3].item() < 0.25
        assert res["parity_capture"]["committed_13ch"].shape[1:] == (5, 13)
        assert res["parity_capture"]["committed_11ch"].shape[1:] == (5, 11)
        assert res["parity_capture"]["channel_names"] == list(R6_CHANNELS_13)
    finally:
        pred.cleanup()

    bundle_baked = tmp_path / "r6_baked"
    _build_synthetic_r6_bundle(bundle_baked, variant="59_3tuple", baked_in_place=True)
    baked_pred = R6AAIPredictor(
        bundle_path=bundle_baked, runtime_backend="torchscript", seam_blend="none"
    )
    baked_pred.load()
    try:
        res_baked = baked_pred.predict_with_metadata(torch.zeros(3200, dtype=torch.float32), 16000)
        assert res_baked["metadata"]["seam_blend"] == "none"
        assert res_baked["tvs_13ch"][0, 3].item() == pytest.approx(0.45)
    finally:
        baked_pred.cleanup()

    for variant in ("7_2tuple", "5_2tuple"):
        bdir = tmp_path / f"r6_{variant}"
        _build_synthetic_r6_bundle(bdir, variant=variant)
        p = R6AAIPredictor(bundle_path=bdir, runtime_backend="torchscript")
        p.load()
        try:
            out = p.predict_with_metadata(torch.zeros(3200, dtype=torch.float32), 16000)
            assert out["tvs_13ch"].shape == (10, 13)
            assert out["metadata"]["place_heads_enabled"] is False
        finally:
            p.cleanup()


def test_r6_schema_keyed_canonical_mapping() -> None:
    arr = np.zeros((3, 13), dtype=np.float32)
    arr[:, 0] = 0.21
    arr[:, 1] = 0.32
    arr[:, 2] = 0.85
    arr[:, 3] = 0.12
    arr[:, 4] = 0.08
    arr[:, 5] = 0.91
    arr[:, 6] = 0.44
    arr[:, 7] = 0.27
    arr[:, 8] = 0.66
    arr[:, 9] = 0.55
    arr[:, 10] = 0.11
    arr[:, 11] = 0.33
    arr[:, 12] = 0.77

    frames = r6_trajectory_to_canonical_frames(arr, sibilance=[0.1, 0.2, 0.3])
    assert len(frames) == 3
    assert frames[0]["labiodental_retraction"] == pytest.approx(0.85)
    assert frames[0]["tongue_tip_pitch"] == pytest.approx(0.91)
    assert frames[0]["tongue_blade_constriction_location"] == pytest.approx(0.44)
    assert frames[0]["sibilance"] == pytest.approx(0.1)

    rep = r6_representative_canonical_state(arr)
    assert rep["tongue_blade_constriction_location"] == pytest.approx(0.44)


def test_r6_onnx_detection_and_ssl_inference_cache_identity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    onnx_bundle = tmp_path / "r6"
    _write_r6_contract(onnx_bundle)
    (onnx_bundle / "onnx").mkdir(parents=True)
    (onnx_bundle / "onnx" / "r6_end_to_end.onnx").write_bytes(b"placeholder")
    monkeypatch.setenv("SPEECH_GUIDER_ASSET_DIR", str(tmp_path))
    monkeypatch.delenv("R6_BUNDLE_PATH", raising=False)
    monkeypatch.delenv("R5_BUNDLE_PATH", raising=False)
    assert desktop_assets._has_r6_assets(tmp_path) is True
    assert model_cache._has_r6_bundle(onnx_bundle) is True

    ts_bundle = tmp_path / "r6_ts"
    _build_synthetic_r6_bundle(ts_bundle)
    monkeypatch.setenv("SSL_AAI_MODEL_VERSION", "auto")
    monkeypatch.setenv("R6_BUNDLE_PATH", str(ts_bundle))
    monkeypatch.setenv("R6_SEAM_BLEND", "none")
    model_cache.reset_model_cache()
    try:
        assert model_cache.resolve_ssl_model_version() == "r6"
        ident = model_cache.get_ssl_cache_identity()
        assert ident["model_version"] == "r6"
        assert ident["seam_blend"] == "none"
        assert "e2e_onnx" in ident

        res = run_ssl_prediction(
            torch.zeros(3200, dtype=torch.float32), 16000, return_trajectory=True
        )
        assert res["metadata"]["model_version"] == "r6"
        assert len(res["frames"]) == 10
        assert "tongue_blade_constriction_location" in res["frames"][0]
    finally:
        model_cache.reset_model_cache()
