"""Shared SSL backbone config and device utilities."""

import hashlib
from dataclasses import dataclass
from pathlib import Path


def sha256_file(path: Path) -> str:
    """Return lowercase hex SHA-256 digest of a file."""
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def parse_sha256sums(sums_path: Path) -> dict[str, str]:
    """Parse a SHA256SUMS manifest into a mapping of relative paths to hex digests."""
    hashes: dict[str, str] = {}
    for line in sums_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        digest, rel = line.split(maxsplit=1)
        hashes[rel.removeprefix("*").removeprefix("./")] = digest
    return hashes


@dataclass(frozen=True)
class SSLFeatureConfig:
    """SSL backbone configuration.

    Attributes:
        model_name: HuggingFace model identifier
        sample_rate: Required audio sample rate in Hz
        frame_rate: Output frame rate in Hz
        feature_dim: Hidden state dimension
        target_layer: Layer index to extract features from
    """

    model_name: str = "utter-project/mHuBERT-147"
    sample_rate: int = 16000
    frame_rate: int = 50
    feature_dim: int = 768
    target_layer: int = 8


DEFAULT_SSL_FEATURE_CONFIG = SSLFeatureConfig()


def get_best_torch_device() -> str:
    """Auto-detect best available torch device (MPS > CUDA > CPU)."""
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def clear_torch_device_cache(device: str | None) -> None:
    """Free cached memory for a given device."""
    if device is None:
        return
    import torch

    if device == "cuda" and torch.cuda.is_available():
        torch.cuda.empty_cache()
    elif device == "mps" and torch.backends.mps.is_available():
        torch.mps.empty_cache()
