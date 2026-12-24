"""Check a frozen desktop backend from outside the repository working directory."""

import argparse
import io
import json
import math
import os
import signal
import struct
import subprocess
import tempfile
import time
import wave
from pathlib import Path
from typing import Any, cast
from urllib.request import ProxyHandler, Request, build_opener

DEFAULT_EXECUTABLE = (
    Path(__file__).resolve().parents[1]
    / "build"
    / "desktop-backend"
    / "speech-guider-backend"
    / "speech-guider-backend"
)


def _wav_upload(target_text: str | None = None) -> bytes:
    """Create one second of synthetic audio so the check needs no recording."""
    buffer = io.BytesIO()
    sample_rate = 16000
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        frames = [
            int(4096 * math.sin(2 * math.pi * 220 * sample / sample_rate))
            for sample in range(sample_rate)
        ]
        wav.writeframes(struct.pack(f"<{sample_rate}h", *frames))
    text_part = (
        (
            b'--desktop-smoke\r\nContent-Disposition: form-data; name="target_text"\r\n\r\n'
            + target_text.encode("utf-8")
            + b"\r\n"
        )
        if target_text
        else b""
    )
    return text_part + (
        b'--desktop-smoke\r\nContent-Disposition: form-data; name="audio"; filename="test.wav"\r\n'
        b"Content-Type: audio/wav\r\n\r\n" + buffer.getvalue() + b"\r\n--desktop-smoke--\r\n"
    )


def _wait_for_ready(
    process: subprocess.Popen[bytes], ready: Path, timeout_seconds: float = 120.0
) -> int:
    started = time.monotonic()
    deadline = started + timeout_seconds
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Backend exited before startup: {process.returncode}")
        if ready.is_file():
            payload = json.loads(ready.read_text(encoding="utf-8"))
            port = int(payload["port"])
            if payload["pid"] != process.pid or not 1 <= port <= 65535:
                raise RuntimeError("Backend published an invalid readiness handshake")
            print(f"Backend ready in {time.monotonic() - started:.2f}s")
            return port
        time.sleep(0.1)
    raise TimeoutError(f"Backend did not become ready within {int(timeout_seconds)} seconds")


def _request(
    base: str, path: str, upload: bytes | None = None, timeout_seconds: float | None = None
) -> bytes:
    headers = {"Content-Type": "multipart/form-data; boundary=desktop-smoke"} if upload else {}
    request = Request(f"{base}{path}", data=upload, headers=headers)
    opener = build_opener(ProxyHandler({}))
    timeout = timeout_seconds if timeout_seconds is not None else (120.0 if upload else 20.0)
    with opener.open(request, timeout=timeout) as response:
        return cast(bytes, response.read())


def _verify_core_endpoints(base: str) -> None:
    if json.loads(_request(base, "/health")).get("status") != "ok":
        raise RuntimeError("Health check failed")
    if b"Speech" not in _request(base, "/"):
        raise RuntimeError("Frozen backend did not render the app template")
    if not _request(base, "/static/js/app.js"):
        raise RuntimeError("Frozen backend did not serve the app module")
    passages_data: dict[str, Any] = json.loads(_request(base, "/api/diagnostic-passages"))
    passages = passages_data.get("passages", [])
    if len(passages) != 7 or passages[0].get("id") != "quick_diagnostic":
        raise RuntimeError("Frozen backend did not serve the quick check and six longer passages")
    data: dict[str, Any] = json.loads(_request(base, "/api/prosody-lab/analyze", _wav_upload()))
    if data.get("summary", {}).get("duration_seconds") != 1:
        raise RuntimeError("Synthetic WAV analysis failed in the frozen backend")


def _verify_r6_analysis(base: str, r6_bundle: Path, mhubert_bundle: Path | None) -> None:
    r6_analysis = json.loads(_request(base, "/api/analyze", _wav_upload("Every Thursday morning")))
    if not (r6_analysis.get("ssl_trajectory") or {}).get("frames"):
        raise RuntimeError("Frozen R6 inference did not produce animation frames")
    r6_meta = r6_analysis.get("integration_meta", {})
    if r6_meta.get("model_version") != "r6":
        raise RuntimeError(f"Expected R6 model_version, got {r6_meta!r}")
    has_coreml = any(
        (r6_bundle / f"coreml_{p}" / "r6_mhubert_l8.mlpackage" / "Manifest.json").is_file()
        for p in ("fp16", "fp32")
    )
    if has_coreml and r6_meta.get("runtime_backend") != "coreml_split":
        raise RuntimeError(
            f"Expected R6 Core ML split backend, got {r6_meta.get('runtime_backend')!r}"
        )
    if mhubert_bundle is None:
        return
    if r6_analysis.get("alignment_meta", {}).get("status") != "available":
        raise RuntimeError("Frozen mHuBERT forced alignment did not run")
    diag = r6_analysis.get("pronunciation_diagnostics", {})
    if diag.get("status") != "available" or len(diag.get("categories", [])) != 6:
        raise RuntimeError("Frozen 6-category pronunciation diagnostics failed")


def _stop_process(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=8)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()


def smoke(
    executable: Path,
    mhubert_bundle: Path | None = None,
    r6_bundle: Path | None = None,
) -> None:
    """Verify the frozen imports, HTML, static assets, and native audio stack."""
    with tempfile.TemporaryDirectory(prefix="speech guider smoke ") as directory:
        scratch = Path(directory).resolve()
        ready = scratch / "ready.json"
        log = scratch / "backend.log"
        env = {
            "PATH": "/usr/bin:/bin",
            "SPEECH_GUIDER_PRESETS_FILE": str(scratch / "presets.json"),
            "SPEECH_GUIDER_ASSET_DIR": str(scratch / "assets"),
        }
        if r6_bundle is not None:
            env["R6_BUNDLE_PATH"] = str(r6_bundle.resolve(strict=True))
        if mhubert_bundle is not None:
            env["MHUBERT_BUNDLE_PATH"] = str(mhubert_bundle.resolve(strict=True))
        with log.open("wb") as output:
            process = subprocess.Popen(
                [str(executable), "--ready-file", str(ready), "--parent-pid", str(os.getpid())],
                cwd=scratch,
                env=env,
                stdout=output,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        try:
            base = f"http://127.0.0.1:{_wait_for_ready(process, ready)}"
            _verify_core_endpoints(base)
            if r6_bundle is not None:
                _verify_r6_analysis(base, r6_bundle, mhubert_bundle)
        except (OSError, RuntimeError, ValueError):
            print(log.read_text(encoding="utf-8", errors="replace"))
            raise
        finally:
            _stop_process(process)
        if ready.exists():
            raise RuntimeError("Backend did not remove its readiness file on shutdown")
    print(f"Frozen backend smoke check passed: {executable}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", nargs="?", type=Path, default=DEFAULT_EXECUTABLE)
    parser.add_argument("--r6-bundle", type=Path, help="Also run R6 Core ML on a one-second WAV")
    parser.add_argument(
        "--mhubert-bundle", type=Path, help="Also run mHuBERT forced alignment + diagnostics"
    )
    args = parser.parse_args()
    smoke(
        args.executable.resolve(strict=True),
        args.mhubert_bundle,
        args.r6_bundle,
    )
