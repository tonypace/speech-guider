"""Resolve separately installed desktop assets without loading models at startup."""

import os
from pathlib import Path

DEFAULT_R6_BUNDLE = Path(__file__).resolve().parents[2] / "external" / "R6_CoreML_Export_v1"


def desktop_asset_dir() -> Path | None:
    configured = os.getenv("SPEECH_GUIDER_ASSET_DIR")
    return Path(configured).expanduser().resolve() if configured else None


def asset_override(env_name: str, relative_path: str) -> str | None:
    if configured := os.getenv(env_name):
        return str(Path(configured).expanduser().resolve())
    root = desktop_asset_dir()
    return str(root / relative_path) if root is not None else None


def has_r6_bundle(bundle: Path) -> bool:
    """Return True when `bundle` contains an R6 contract and at least one runtime."""
    has_coreml = (
        any(
            (bundle / f"coreml_{precision}" / "r6_mhubert_l8.mlpackage" / "Manifest.json").is_file()
            for precision in ("fp16", "fp32")
        )
        and (bundle / "torchscript" / "r6_bypass_decoder.ts.pt").is_file()
    )
    has_runtime = (
        has_coreml
        or (bundle / "torchscript" / "r6_end_to_end.ts.pt").is_file()
        or (bundle / "onnx" / "r6_end_to_end.onnx").is_file()
    )
    return (bundle / "configs" / "r6_streaming_contract.json").is_file() and has_runtime


def _has_r6_assets(root: Path) -> bool:
    return has_r6_bundle(Path(asset_override("R6_BUNDLE_PATH", "r6") or root / "r6"))


def desktop_assets_missing() -> list[str]:
    """List actionable feature prerequisites without running local executables."""
    root = desktop_asset_dir()
    if root is None:
        return []
    missing = []
    if not _has_r6_assets(root):
        missing.append("R6 (articulatory analysis): install the R6 bundle under r6/.")
    binary = Path(asset_override("OMNIVOICE_TTS_PATH", "omnivoice/omnivoice-tts") or "")
    if not (binary.is_file() and os.access(binary, os.X_OK)) or not all(
        Path(asset_override(env_name, relative_path) or "").is_file()
        for env_name, relative_path in (
            ("OMNIVOICE_MODEL_PATH", "omnivoice/models/omnivoice-base-Q8_0.gguf"),
            ("OMNIVOICE_CODEC_PATH", "omnivoice/models/omnivoice-tokenizer-F32.gguf"),
        )
    ):
        missing.append(
            "OmniVoice (reference speech): install its executable and models under omnivoice/."
        )
    return missing
