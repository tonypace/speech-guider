"""R6 streaming articulatory predictor (mHuBERT-147 L1..L8 + 43-d acoustic bypass + place heads)."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import platform
from pathlib import Path
from threading import RLock
from typing import Any, Literal, cast

import numpy as np
import torch

from app.services.parity_trace import artifact_manifest, build_packet_index
from src.models.r5_badges import R5Stage5Badges
from src.models.ssl_common import clear_torch_device_cache
from src.services.desktop_assets import DEFAULT_R6_BUNDLE as DEFAULT_R6_BUNDLE

logger = logging.getLogger(__name__)

R6_CHANNELS_13: tuple[str, ...] = (
    "LP",
    "LA",
    "LAB_RET",
    "APX_S",
    "APX_CD",
    "APX_PITCH",
    "BLCL",
    "BLCD",
    "TBCL",
    "TBCD",
    "VEL",
    "GLO",
    "LAT",
)
# Map R6 13ch indices into legacy 9ch (LP, LA, TTCL, TTCD, TBCL, TBCD, VEL, GLO, LAT)
# and R5-compatible 11ch (+ BLCL, BLCD) layouts.
R6_TO_9_INDICES: tuple[int, ...] = (0, 1, 3, 4, 8, 9, 10, 11, 12)
R6_TO_11_INDICES: tuple[int, ...] = (0, 1, 3, 4, 8, 9, 10, 11, 12, 6, 7)
R6_TO_CANONICAL_9_INDICES: tuple[int, ...] = R6_TO_9_INDICES
R6_TO_R5_11_INDICES: tuple[int, ...] = R6_TO_11_INDICES
INCISOR_LOCATION: float = 0.06
VALID_SEAM_BLENDS: tuple[str, ...] = ("ov2", "none")


def _sha256_file(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def stitch_rolling_packets(
    window_preds: np.ndarray,
    committed_slice: slice,
    *,
    seam_blend: str = "ov2",
) -> np.ndarray:
    """Stitch [N, F, C] rolling window predictions into a [N * E, C] trajectory.

    With ``seam_blend="ov2"``, each hop's 2 lookahead frames immediately following
    ``committed_slice`` (e.g. ``[54, 55]`` for ``slice(49, 54)``, or ``[5, 6]`` for
    pre-sliced 7-frame windows ``slice(0, 5)``) are crossfaded with the next hop's
    first two committed frames using weights ``(2/3, 1/3)`` and ``(1/3, 2/3)``,
    adding 0 ms of latency.
    """
    if seam_blend not in VALID_SEAM_BLENDS:
        raise ValueError(
            f"Unsupported seam_blend={seam_blend!r}; expected one of {VALID_SEAM_BLENDS}"
        )
    arr = np.asarray(window_preds, dtype=np.float32)
    if arr.ndim != 3:
        raise ValueError(f"window_preds must have shape [N, F, C], got {arr.shape}")
    if arr.shape[0] == 0:
        return np.empty((0, arr.shape[2]), dtype=np.float32)

    start, stop, step = committed_slice.indices(arr.shape[1])
    if step != 1 or stop <= start:
        raise ValueError(
            f"committed_slice must be a contiguous non-empty slice, got {committed_slice}"
        )

    if seam_blend == "none":
        return arr[:, start:stop, :].reshape(-1, arr.shape[2]).copy()

    if stop - start < 2:
        raise ValueError("seam_blend='ov2' requires at least 2 committed frames per packet")
    if stop + 2 > arr.shape[1]:
        raise ValueError(
            f"seam_blend='ov2' requires 2 lookahead frames after committed_slice.stop ({stop}), "
            f"but window only has {arr.shape[1]} frames"
        )

    out = arr[:, start:stop, :].copy()
    if arr.shape[0] > 1:
        out[1:, 0, :] = (2.0 / 3.0) * arr[:-1, stop, :] + (1.0 / 3.0) * arr[1:, start, :]
        out[1:, 1, :] = (1.0 / 3.0) * arr[:-1, stop + 1, :] + (2.0 / 3.0) * arr[1:, start + 1, :]
    return out.reshape(-1, arr.shape[2])


def stitch_ov2(hop_outputs: np.ndarray) -> np.ndarray:
    """Apply causal 2-frame overlap-add seam blending (`ov2`) across 7-frame hops."""
    return stitch_rolling_packets(hop_outputs, slice(0, 5), seam_blend="ov2")


def apply_place_heads(
    stitched_13: np.ndarray,
    stitched_place_probs: np.ndarray,
    *,
    dental_threshold: float = 0.85,
    labiodental_threshold: float = 0.75,
) -> np.ndarray:
    """Apply Stage 4 dental/labiodental place-head gating onto stitched 13ch frames."""
    if len(stitched_13) == 0:
        return stitched_13.copy()
    out = stitched_13.astype(np.float32, copy=True)
    p_dent = stitched_place_probs[:, 0]
    p_lab = stitched_place_probs[:, 1]
    a_dent = np.clip((p_dent - dental_threshold) / max(1e-6, 1.0 - dental_threshold), 0.0, 1.0)
    a_lab = np.clip(
        (p_lab - labiodental_threshold) / max(1e-6, 1.0 - labiodental_threshold), 0.0, 1.0
    )
    out[:, 3] = np.where(
        out[:, 3] > INCISOR_LOCATION,
        out[:, 3] * (1.0 - a_dent) + INCISOR_LOCATION * a_dent,
        out[:, 3],
    )
    out[:, 4] = np.where(out[:, 4] > 0.14, out[:, 4] * (1.0 - a_dent) + 0.14 * a_dent, out[:, 4])
    out[:, 2] = np.maximum(np.maximum(out[:, 2], 0.0), 0.85 * a_lab)
    return out


apply_place_head_to_13ch = apply_place_heads


def project_r6_13ch_to_9ch(tvs_13ch: torch.Tensor) -> torch.Tensor:
    """Project 13-ch physical_arc_v3 tensor to canonical 9-ch display order."""
    return tvs_13ch[:, list(R6_TO_CANONICAL_9_INDICES)]


def project_r6_13ch_to_r5_11ch(tvs_13ch: torch.Tensor) -> torch.Tensor:
    """Project 13-ch physical_arc_v3 tensor to R5-compatible 11-ch order."""
    return tvs_13ch[:, list(R6_TO_R5_11_INDICES)]


class R6AAIPredictor:
    """Predict 13-ch articulatory trajectories + 43-d bypass + place probs under R6's contract.

    Uses 1.2 s (19,200-sample) rolling windows with 100 ms (1,600-sample) hops,
    7-frame hop exports (5 committed + 2 lookahead seam overlap frames), causal
    ``ov2`` stitching, and Stage 4 dental/labiodental place-head gating.
    """

    SAMPLE_RATE = 16000
    NUM_TVS = 9
    NUM_R5_CHANNELS = 11
    NUM_R6_CHANNELS = 13
    BYPASS_DIM = 43
    PLACE_DIM = 2
    FRAME_RATE = 50
    HOP_SAMPLES = 1600
    WINDOW_SAMPLES = 19200
    LOOKAHEAD_SAMPLES = 1600
    STRIDE_SAMPLES = 320
    FEATURE_FRAMES = 59
    COMMITTED_SLICE = slice(49, 54)
    EXPORT_SLICE = slice(49, 56)

    def __init__(
        self,
        bundle_path: str | Path | None = None,
        *,
        runtime_backend: Literal["auto", "coreml_split", "torchscript", "onnx"] | None = None,
        compute_units: str | None = None,
        seam_blend: Literal["ov2", "none"] | None = None,
        verify_checksums: bool = True,
    ) -> None:
        self.bundle_path = Path(bundle_path or DEFAULT_R6_BUNDLE).expanduser().resolve()
        env_backend = os.getenv("R6_RUNTIME_BACKEND", "auto").strip().lower()
        selected_backend = (runtime_backend or env_backend or "auto").lower()
        if selected_backend not in {"auto", "coreml_split", "torchscript", "onnx"}:
            raise ValueError(
                "R6 runtime_backend must be 'auto', 'coreml_split', 'torchscript', or 'onnx', "
                f"got {selected_backend!r}"
            )
        self.requested_backend = selected_backend
        raw_cu = (
            compute_units
            if compute_units is not None
            else os.getenv("R6_COREML_COMPUTE_UNITS", "ALL")
        )
        self.compute_units_name = raw_cu.strip().upper()
        env_seam = os.getenv("R6_SEAM_BLEND", "").strip().lower()
        selected_seam = (seam_blend or env_seam or "").lower()
        if selected_seam and selected_seam not in VALID_SEAM_BLENDS:
            raise ValueError(f"R6 seam_blend must be 'ov2' or 'none', got {selected_seam!r}")
        self._requested_seam_blend: str | None = selected_seam or None
        self.seam_blend: str = self._requested_seam_blend or "ov2"
        env_prec = os.getenv("R6_COREML_PRECISION", "").strip().lower()
        if env_prec and env_prec not in {"fp16", "fp32"}:
            raise ValueError(f"R6_COREML_PRECISION must be 'fp16' or 'fp32', got {env_prec!r}")
        self._requested_coreml_precision: str | None = env_prec or None
        self.verify_checksums = verify_checksums
        self.device = "cpu"
        self.active_backend: str = "unloaded"
        self._contract: dict[str, Any] = {}
        self._manifest: dict[str, Any] = {}
        self._coreml_encoder: Any = None
        self._encoder_precision: str = "fp32"
        self._ts_decoder: Any = None
        self._ts_e2e: Any = None
        self._onnx_session: Any = None
        self._encoder_path: Path | None = None
        self._decoder_path: Path | None = None
        self._fallback_reason: str | None = None
        self._coreml_version: str | None = None
        self._badges: R5Stage5Badges | None = None
        self._cached_runtime_build_info: dict[str, Any] | None = None
        self._dental_threshold: float = 0.85
        self._labiodental_threshold: float = 0.75
        self._loaded = False
        self._lock = RLock()

    def _validate_contract(self) -> dict[str, Any]:
        contract_path = self.bundle_path / "configs" / "r6_streaming_contract.json"
        if not contract_path.is_file():
            raise FileNotFoundError(f"R6 streaming contract not found: {contract_path}")
        contract = json.loads(contract_path.read_text(encoding="utf-8"))
        if not isinstance(contract, dict):
            raise ValueError("Unsupported R6 streaming contract")
        export_slice = contract.get("export_slice")
        seam_default = str(contract.get("seam_blend", "ov2"))
        rms_floor = contract.get("rms_floor_dbfs", -55.0)
        if (
            contract.get("format_version") != "r6_streaming_contract_v1"
            or contract.get("sample_rate_hz") != self.SAMPLE_RATE
            or contract.get("frame_rate_hz") != self.FRAME_RATE
            or contract.get("hop_samples") != self.HOP_SAMPLES
            or contract.get("window_samples") != self.WINDOW_SAMPLES
            or contract.get("lookahead_samples") != self.LOOKAHEAD_SAMPLES
            or contract.get("feature_frames") != self.FEATURE_FRAMES
            or contract.get("committed_slice") != [49, 54]
            or (export_slice is not None and export_slice != [49, 56])
            or contract.get("do_normalize_waveform") is not False
            or seam_default not in VALID_SEAM_BLENDS
            or tuple(contract.get("channels_13", ())) != R6_CHANNELS_13
            or contract.get("bypass_dim") != self.BYPASS_DIM
            or isinstance(rms_floor, bool)
            or not isinstance(rms_floor, (int, float))
            or not np.isfinite(float(rms_floor))
        ):
            raise ValueError("Unsupported R6 streaming contract")
        return contract

    def _verify_bundle_checksums(self, rel_paths: tuple[str, ...]) -> None:
        if not self.verify_checksums:
            return
        sums_path = self.bundle_path / "SHA256SUMS"
        if not sums_path.is_file():
            raise FileNotFoundError(f"R6 SHA256SUMS not found: {sums_path}")
        hashes: dict[str, str] = {}
        for line in sums_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            digest, rel = line.split(maxsplit=1)
            hashes[rel.removeprefix("*").removeprefix("./")] = digest
        for rel in rel_paths:
            target = self.bundle_path / rel
            if rel not in hashes:
                raise ValueError(f"R6 artifact missing from SHA256SUMS: {rel}")
            if not target.is_file():
                raise FileNotFoundError(f"R6 artifact missing: {target}")
            if _sha256_file(target) != hashes[rel]:
                raise ValueError(f"R6 checksum mismatch for {rel}")

    def _find_coreml_package(
        self, contract: dict[str, Any] | None = None
    ) -> tuple[Path, str] | None:
        if self._requested_coreml_precision is not None:
            order: tuple[str, ...] = (
                ("fp16", "fp32") if self._requested_coreml_precision == "fp16" else ("fp32", "fp16")
            )
        else:
            pref = str((contract or {}).get("coreml_precision", "")).strip().lower()
            order = ("fp16", "fp32") if pref != "fp32" else ("fp32", "fp16")
        for precision in order:
            pkg = self.bundle_path / f"coreml_{precision}" / "r6_mhubert_l8.mlpackage"
            if (pkg / "Manifest.json").is_file():
                return pkg, precision
        return None

    def _coreml_available(self, contract: dict[str, Any] | None = None) -> bool:
        dec = self.bundle_path / "torchscript" / "r6_bypass_decoder.ts.pt"
        if self._find_coreml_package(contract) is None or not dec.is_file():
            return False
        try:
            import coremltools  # type: ignore[import-untyped]  # noqa: F401
        except ImportError:
            return False
        return True

    def _onnx_available(self) -> bool:
        onnx_path = self.bundle_path / "onnx" / "r6_end_to_end.onnx"
        if not onnx_path.is_file():
            return False
        try:
            import onnxruntime  # type: ignore[import-not-found]  # noqa: F401
        except ImportError:
            return False
        return True

    def _resolve_coreml_compute_units(self, ct_module: Any) -> Any:
        mapping = {
            "ALL": ct_module.ComputeUnit.ALL,
            "CPU_AND_GPU": ct_module.ComputeUnit.CPU_AND_GPU,
            "CPU_AND_NE": ct_module.ComputeUnit.CPU_AND_NE,
            "CPU_ONLY": ct_module.ComputeUnit.CPU_ONLY,
        }
        if self.compute_units_name not in mapping:
            raise ValueError(f"Unsupported R6_COREML_COMPUTE_UNITS: {self.compute_units_name!r}")
        return mapping[self.compute_units_name]

    def load(self) -> None:
        """Load R6 artifacts locally after contract and SHA-256 verification."""
        with self._lock:
            contract = self._validate_contract()
            place_cfg = contract.get("place_head") or {}
            dental_thr = float(place_cfg.get("dental_threshold", 0.85))
            lab_thr = float(place_cfg.get("labiodental_threshold", 0.75))
            manifest_path = self.bundle_path / "export_manifest.json"
            manifest = (
                json.loads(manifest_path.read_text(encoding="utf-8"))
                if manifest_path.is_file()
                else {}
            )

            self.seam_blend = self._requested_seam_blend or str(contract.get("seam_blend", "ov2"))
            use_coreml = self.requested_backend == "coreml_split" or (
                self.requested_backend == "auto" and self._coreml_available(contract)
            )
            use_onnx = self.requested_backend == "onnx" or (
                self.requested_backend == "auto"
                and not use_coreml
                and not (self.bundle_path / "torchscript" / "r6_end_to_end.ts.pt").is_file()
                and self._onnx_available()
            )
            to_verify = ["configs/r6_streaming_contract.json"]
            badge_rel = "weights/realization_badges_r6_v1.json"
            if (self.bundle_path / badge_rel).is_file():
                to_verify.append(badge_rel)

            coreml_encoder = None
            ts_decoder = None
            ts_e2e = None
            onnx_session = None
            encoder_path: Path | None = None
            decoder_path: Path | None = None
            encoder_precision = "fp32"
            coreml_version: str | None = None
            fallback_reason: str | None = None
            active_backend: str

            if use_coreml:
                import coremltools as ct  # type: ignore[import-untyped]

                pkg_info = self._find_coreml_package(contract)
                dec_path = self.bundle_path / "torchscript" / "r6_bypass_decoder.ts.pt"
                if pkg_info is None:
                    raise FileNotFoundError(
                        f"R6 Core ML package not found under {self.bundle_path}"
                    )
                pkg, encoder_precision = pkg_info
                to_verify.append("torchscript/r6_bypass_decoder.ts.pt")
                self._verify_bundle_checksums(tuple(to_verify))
                cu = self._resolve_coreml_compute_units(ct)
                coreml_encoder = ct.models.MLModel(str(pkg), compute_units=cu)
                ts_decoder = torch.jit.load(str(dec_path), map_location="cpu").eval()
                encoder_path = pkg
                decoder_path = dec_path
                coreml_version = str(getattr(ct, "__version__", "")) or None
                active_backend = "coreml_split"
                device_label = f"coreml:{self.compute_units_name}"
            elif use_onnx:
                import onnxruntime as ort  # type: ignore[import-not-found]

                onnx_rel = "onnx/r6_end_to_end.onnx"
                onnx_path = self.bundle_path / onnx_rel
                to_verify.append(onnx_rel)
                self._verify_bundle_checksums(tuple(to_verify))
                onnx_session = ort.InferenceSession(str(onnx_path))
                decoder_path = onnx_path
                if self.requested_backend == "auto":
                    fallback_reason = "coreml_and_torchscript_unavailable_used_onnx"
                active_backend = "onnx"
                device_label = "onnx"
            else:
                e2e_rel = "torchscript/r6_end_to_end.ts.pt"
                to_verify.append(e2e_rel)
                self._verify_bundle_checksums(tuple(to_verify))
                e2e_path = self.bundle_path / e2e_rel
                ts_e2e = torch.jit.load(str(e2e_path), map_location="cpu").eval()
                decoder_path = e2e_path
                if self.requested_backend == "auto":
                    fallback_reason = "coreml_unavailable_used_torchscript"
                active_backend = "torchscript"
                device_label = "cpu"

            badges = (
                R5Stage5Badges.from_file(self.bundle_path / badge_rel)
                if (self.bundle_path / badge_rel).is_file()
                else None
            )

            self._contract = contract
            self._manifest = manifest
            self._dental_threshold = dental_thr
            self._labiodental_threshold = lab_thr
            self._coreml_encoder = coreml_encoder
            self._encoder_precision = encoder_precision
            self._ts_decoder = ts_decoder
            self._ts_e2e = ts_e2e
            self._onnx_session = onnx_session
            self._encoder_path = encoder_path
            self._decoder_path = decoder_path
            self._coreml_version = coreml_version
            self._fallback_reason = fallback_reason
            self._badges = badges
            self.active_backend = active_backend
            self.device = device_label
            self._loaded = True
            self._cached_runtime_build_info = self._compute_runtime_build_info()
            logger.info("R6 loaded (%s) from %s", device_label, self.bundle_path)

    @property
    def badges(self) -> R5Stage5Badges | None:
        return self._badges

    def _compute_runtime_build_info(self) -> dict[str, Any]:
        sys_name = platform.system()
        machine = platform.machine()
        os_ver = platform.mac_ver()[0] if sys_name == "Darwin" else platform.platform()
        if not os_ver:
            os_ver = platform.platform()

        if self.active_backend == "coreml_split":
            kind = (
                "apple_silicon_coreml"
                if sys_name == "Darwin" and machine == "arm64"
                else "coreml_split"
            )
            info: dict[str, Any] = {
                "kind": kind,
                "machine": machine,
                "os": os_ver,
                "compute_units": self.compute_units_name,
                "encoder_precision": self._encoder_precision,
                "encoder": artifact_manifest(self._encoder_path),
                "decoder_kind": "torchscript_cpu",
                "decoder": artifact_manifest(self._decoder_path),
                "fallback": self._fallback_reason,
            }
            if self._coreml_version:
                info["coremltools"] = self._coreml_version
            return info

        return {
            "kind": f"{self.active_backend}_cpu"
            if self.active_backend != "unloaded"
            else "unloaded",
            "machine": machine,
            "os": os_ver,
            "compute_units": "CPU_ONLY",
            "encoder_precision": "fp32",
            "encoder": artifact_manifest(self._encoder_path),
            "decoder_kind": f"{self.active_backend}_e2e_cpu",
            "decoder": artifact_manifest(self._decoder_path),
            "fallback": self._fallback_reason,
        }

    def runtime_build_info(self) -> dict[str, Any]:
        """Return cached runtime and artifact metadata."""
        with self._lock:
            if self._cached_runtime_build_info is None:
                self._cached_runtime_build_info = self._compute_runtime_build_info()
            return dict(self._cached_runtime_build_info)

    def _build_windows(self, samples: np.ndarray) -> tuple[np.ndarray, int]:
        """Slice raw unnormalized audio into R6's 1.2s/100ms rolling windows."""
        frame_count = (
            max(1, (len(samples) + self.STRIDE_SAMPLES // 2 - 1) // self.STRIDE_SAMPLES)
            if len(samples) > 0
            else 0
        )
        hops = (len(samples) + self.HOP_SAMPLES - 1) // self.HOP_SAMPLES
        padded = np.pad(samples, (0, (hops + 1) * self.HOP_SAMPLES - len(samples)))
        window = np.zeros(self.WINDOW_SAMPLES, dtype=np.float32)
        windows: list[np.ndarray] = []
        for hop_index in range(hops + 1):
            offset = hop_index * self.HOP_SAMPLES
            hop = padded[offset : offset + self.HOP_SAMPLES]
            window[: -self.HOP_SAMPLES] = window[self.HOP_SAMPLES :]
            window[-self.HOP_SAMPLES :] = hop
            if hop_index >= 1:
                windows.append(window.copy())
        if not windows:
            return np.zeros((0, self.WINDOW_SAMPLES), dtype=np.float32), 0
        return np.stack(windows, axis=0), frame_count

    @staticmethod
    def _unpack_outputs(raw_out: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray | None]:
        if not isinstance(raw_out, (tuple, list)) or len(raw_out) not in (2, 3):
            raise ValueError("R6 model must return (pred_13ch, bypass_43d[, place_probs_2ch])")
        o13 = np.asarray(
            raw_out[0].detach().to("cpu", dtype=torch.float32).numpy()
            if isinstance(raw_out[0], torch.Tensor)
            else raw_out[0],
            dtype=np.float32,
        )
        obyp = np.asarray(
            raw_out[1].detach().to("cpu", dtype=torch.float32).numpy()
            if isinstance(raw_out[1], torch.Tensor)
            else raw_out[1],
            dtype=np.float32,
        )
        oprob: np.ndarray | None = None
        if len(raw_out) == 3 and raw_out[2] is not None:
            oprob = np.asarray(
                raw_out[2].detach().to("cpu", dtype=torch.float32).numpy()
                if isinstance(raw_out[2], torch.Tensor)
                else raw_out[2],
                dtype=np.float32,
            )
        return o13, obyp, oprob

    def _run_windows(self, windows: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray | None]:
        if len(windows) == 0:
            return (
                np.zeros((0, 7, self.NUM_R6_CHANNELS), dtype=np.float32),
                np.zeros((0, 7, self.BYPASS_DIM), dtype=np.float32),
                None,
            )
        hops_13: list[np.ndarray] = []
        hops_byp: list[np.ndarray] = []
        hops_p2: list[np.ndarray] = []
        if self.active_backend == "coreml_split":
            assert self._coreml_encoder is not None and self._ts_decoder is not None
            for i in range(len(windows)):
                x_np = windows[i : i + 1]
                ssl = self._coreml_encoder.predict({"raw_window": x_np})["ssl_layers"].astype(
                    np.float32
                )
                raw_out = self._ts_decoder(torch.from_numpy(x_np), torch.from_numpy(ssl))
                o13, obyp, op2 = self._unpack_outputs(raw_out)
                hops_13.append(o13[0].copy())
                hops_byp.append(obyp[0].copy())
                if op2 is not None:
                    hops_p2.append(op2[0].copy())
        elif self.active_backend == "onnx":
            assert self._onnx_session is not None
            in_name = self._onnx_session.get_inputs()[0].name
            for i in range(len(windows)):
                x_np = windows[i : i + 1]
                raw_out = self._onnx_session.run(None, {in_name: x_np})
                o13, obyp, op2 = self._unpack_outputs(raw_out)
                hops_13.append(o13[0].copy())
                hops_byp.append(obyp[0].copy())
                if op2 is not None:
                    hops_p2.append(op2[0].copy())
        else:
            assert self._ts_e2e is not None
            for i in range(len(windows)):
                x_t = torch.from_numpy(windows[i : i + 1])
                raw_out = self._ts_e2e(x_t)
                o13, obyp, op2 = self._unpack_outputs(raw_out)
                hops_13.append(o13[0].copy())
                hops_byp.append(obyp[0].copy())
                if op2 is not None:
                    hops_p2.append(op2[0].copy())
        probs_stack = (
            np.stack(hops_p2, axis=0).astype(np.float32, copy=False)
            if len(hops_p2) == len(windows)
            else None
        )
        return (
            np.stack(hops_13, axis=0).astype(np.float32, copy=False),
            np.stack(hops_byp, axis=0).astype(np.float32, copy=False),
            probs_stack,
        )

    def predict_with_metadata(
        self,
        audio_tensor: torch.Tensor,
        sample_rate: int = 16000,
        *,
        contact_enabled: bool = False,
        capture_parity: bool = False,
        **_: Any,
    ) -> dict[str, Any]:
        """Return 9-ch display/raw, 11-ch R5-compat, 13-ch R6, place probs, and 43-d bypass."""
        del contact_enabled
        with self._lock, torch.inference_mode():
            if not self._loaded:
                raise RuntimeError("R6 predictor not loaded. Call load() first.")
            if sample_rate != self.SAMPLE_RATE:
                raise ValueError("Audio sample rate must be 16000Hz")
            audio = audio_tensor.detach().to("cpu", dtype=torch.float32)
            if audio.ndim == 2 and audio.shape[0] == 1:
                audio = audio[0]
            if audio.ndim != 1 or audio.numel() == 0:
                raise ValueError("Audio must be one nonempty mono waveform")
            if not torch.isfinite(audio).all():
                raise ValueError("Audio contains NaN or Inf values")

            samples = audio.numpy()
            windows, frame_count = self._build_windows(samples)
            hops_13, hops_byp, hops_p2 = self._run_windows(windows)

            n_frames_out = hops_13.shape[1]
            if n_frames_out == self.FEATURE_FRAMES:
                committed_slice = self.COMMITTED_SLICE
            elif n_frames_out in (5, 7):
                committed_slice = slice(0, 5)
            else:
                raise ValueError(f"Unexpected R6 per-window frame count: {n_frames_out}")

            effective_blend = "none" if n_frames_out == 5 else self.seam_blend
            stitched_13_full = stitch_rolling_packets(
                hops_13, committed_slice, seam_blend=effective_blend
            )
            stitched_byp_full = stitch_rolling_packets(hops_byp, committed_slice, seam_blend="none")
            stitched_p2_full: np.ndarray | None = None
            if hops_p2 is not None and len(hops_p2) == len(windows):
                stitched_p2_full = stitch_rolling_packets(
                    hops_p2, committed_slice, seam_blend=effective_blend
                )
                place_cfg = self._contract.get("place_head") or {}
                if not place_cfg.get("baked_in", False):
                    stitched_13_full = apply_place_heads(
                        stitched_13_full,
                        stitched_p2_full,
                        dental_threshold=self._dental_threshold,
                        labiodental_threshold=self._labiodental_threshold,
                    )
            hops_13_committed = (
                stitched_13_full.reshape(len(windows), 5, self.NUM_R6_CHANNELS).copy()
                if len(windows)
                else np.zeros((0, 5, self.NUM_R6_CHANNELS), dtype=np.float32)
            )

            tvs_13 = torch.from_numpy(stitched_13_full[:frame_count])
            bypass_43 = torch.from_numpy(stitched_byp_full[:frame_count])
            place_2: torch.Tensor | None = (
                torch.from_numpy(stitched_p2_full[:frame_count])
                if stitched_p2_full is not None
                else None
            )

            if tvs_13.shape != (frame_count, self.NUM_R6_CHANNELS):
                raise ValueError(f"Unexpected R6 13ch shape: {tuple(tvs_13.shape)}")
            if not torch.isfinite(tvs_13).all():
                raise ValueError("R6 predictor output contains NaN or Inf values")

            raw_9 = project_r6_13ch_to_9ch(tvs_13)
            tvs_11 = project_r6_13ch_to_r5_11ch(tvs_13)
            outside = (raw_9 < 0.0) | (raw_9 > 1.0)
            if bypass_43.shape == (frame_count, self.BYPASS_DIM) and frame_count > 0:
                log_rms = bypass_43[:, 40]
                hf_fric = bypass_43[:, 41]
                zcr = bypass_43[:, 42]
                energy = torch.clamp((log_rms + 8.0) / 3.0, 0.0, 1.0)
                hf_score = torch.clamp((hf_fric - 0.15) / 0.50, 0.0, 1.0)
                zcr_score = torch.clamp((zcr - 0.15) / 0.25, 0.0, 1.0)
                sibilance = energy * torch.sqrt(hf_score * zcr_score)
            else:
                sibilance = torch.zeros(frame_count, dtype=torch.float32)

            result: dict[str, Any] = {
                "tvs": raw_9.clamp(0.0, 1.0),
                "tvs_raw": raw_9,
                "tvs_11ch": tvs_11,
                "tvs_13ch": tvs_13,
                "channel_names": R6_CHANNELS_13,
                "bypass_43d": bypass_43,
                "sibilance": sibilance,
                "labiodental_retraction": tvs_13[:, 2].clamp(0.0, 1.0),
                "tongue_tip_pitch": tvs_13[:, 5].clamp(0.0, 1.0),
                "tongue_blade_constriction_location": tvs_13[:, 6].clamp(0.0, 1.0),
                "tongue_blade_constriction_degree": tvs_13[:, 7].clamp(0.0, 1.0),
                "center_samples": torch.arange(frame_count) * self.STRIDE_SAMPLES + 160,
                "metadata": {
                    "model_version": "r6",
                    "decoder": "r6_v3_1_3b_stateful",
                    "encoder": self._contract.get("encoder_id", "utter-project/mHuBERT-147"),
                    "runtime_backend": self.active_backend,
                    "compute_units": self.compute_units_name
                    if self.active_backend == "coreml_split"
                    else "CPU",
                    "device": self.device,
                    "layers": list(range(1, int(self._contract.get("max_layer", 8)) + 1)),
                    "channels": self.NUM_R6_CHANNELS,
                    "channel_schema": "thirteen_channel_physical_arc_v3",
                    "normalization": "physical_arc_v3",
                    "frame_rate": self.FRAME_RATE,
                    "lookahead_ms": 100,
                    "seam_blend": self.seam_blend,
                    "contact_augmentation": "native_r6",
                    "place_heads_enabled": place_2 is not None,
                    "clip_fraction": float(outside.float().mean().item()) if frame_count else 0.0,
                    "source_trunk_sha256": self._manifest.get("source_trunk_sha256"),
                },
            }
            if place_2 is not None:
                result["place_probs_2ch"] = place_2
            if capture_parity:
                committed_11 = (
                    hops_13_committed[:, :, list(R6_TO_11_INDICES)].astype(np.float32, copy=True)
                    if len(hops_13_committed)
                    else np.zeros((0, 5, self.NUM_R5_CHANNELS), dtype=np.float32)
                )
                result["parity_capture"] = {
                    "input_pcm": samples.astype(np.float32, copy=True),
                    "raw_windows": windows.astype(np.float32, copy=True),
                    "committed_11ch": committed_11,
                    "committed_13ch": hops_13_committed,
                    "channel_names": list(R6_CHANNELS_13),
                    "packets": build_packet_index(len(windows), len(samples)),
                    "trunk_sha256": self._manifest.get("source_trunk_sha256"),
                    "runtime": self.runtime_build_info(),
                }
            return result

    def predict(
        self, audio_tensor: torch.Tensor, sample_rate: int = 16000, *, contact_enabled: bool = False
    ) -> torch.Tensor:
        return cast(
            torch.Tensor,
            self.predict_with_metadata(audio_tensor, sample_rate, contact_enabled=contact_enabled)[
                "tvs"
            ],
        )

    def cleanup(self) -> None:
        with self._lock:
            self._coreml_encoder = None
            self._ts_decoder = None
            self._ts_e2e = None
            self._onnx_session = None
            self._encoder_path = None
            self._decoder_path = None
            self._coreml_version = None
            self._fallback_reason = None
            self._badges = None
            self._cached_runtime_build_info = None
            self._contract = {}
            self._manifest = {}
            self.active_backend = "unloaded"
            self._loaded = False
            clear_torch_device_cache("cpu")
