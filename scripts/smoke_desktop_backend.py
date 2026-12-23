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


def smoke(
    executable: Path,
    r4_bundle: Path | None = None,
    r5_bundle: Path | None = None,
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
        if r4_bundle is not None:
            env["SSL_AAI_BUNDLE_PATH"] = str(r4_bundle.resolve(strict=True))
        if r6_bundle is not None:
            env["R6_BUNDLE_PATH"] = str(r6_bundle.resolve(strict=True))
        if r5_bundle is not None:
            env["R5_BUNDLE_PATH"] = str(r5_bundle.resolve(strict=True))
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
            if json.loads(_request(base, "/health")).get("status") != "ok":
                raise RuntimeError("Health check failed")
            if b"Speech" not in _request(base, "/"):
                raise RuntimeError("Frozen backend did not render the app template")
            if not _request(base, "/static/js/app.js"):
                raise RuntimeError("Frozen backend did not serve the app module")
            passages_data: dict[str, Any] = json.loads(_request(base, "/api/diagnostic-passages"))
            passages = passages_data.get("passages", [])
            if len(passages) != 7 or passages[0].get("id") != "quick_diagnostic":
                raise RuntimeError(
                    "Frozen backend did not serve the quick check and six longer passages"
                )
            data: dict[str, Any] = json.loads(
                _request(base, "/api/prosody-lab/analyze", _wav_upload())
            )
            if data.get("summary", {}).get("duration_seconds") != 1:
                raise RuntimeError("Synthetic WAV analysis failed in the frozen backend")
            if r6_bundle is not None:
                r6_analysis = json.loads(
                    _request(base, "/api/analyze", _wav_upload("Every Thursday morning"))
                )
                r6_traj = r6_analysis.get("ssl_trajectory") or {}
                if not r6_traj.get("frames"):
                    raise RuntimeError("Frozen R6 inference did not produce animation frames")
                r6_meta = r6_analysis.get("integration_meta", {})
                if r6_meta.get("model_version") != "r6":
                    raise RuntimeError(f"Expected R6 model_version, got {r6_meta!r}")
                if (
                    any(
                        (
                            r6_bundle
                            / f"coreml_{precision}"
                            / "r6_mhubert_l8.mlpackage"
                            / "Manifest.json"
                        ).is_file()
                        for precision in ("fp16", "fp32")
                    )
                    and r6_meta.get("runtime_backend") != "coreml_split"
                ):
                    raise RuntimeError(
                        f"Expected R6 Core ML split backend, got {r6_meta.get('runtime_backend')!r}"
                    )
                if mhubert_bundle is not None:
                    if r6_analysis.get("alignment_meta", {}).get("status") != "available":
                        raise RuntimeError("Frozen mHuBERT forced alignment did not run")
                    diag = r6_analysis.get("pronunciation_diagnostics", {})
                    if diag.get("status") != "available" or len(diag.get("categories", [])) != 6:
                        raise RuntimeError("Frozen 6-category pronunciation diagnostics failed")
            if r5_bundle is not None and r6_bundle is None:
                r5_analysis = json.loads(
                    _request(base, "/api/analyze", _wav_upload("Every Thursday morning"))
                )
                r5_traj = r5_analysis.get("ssl_trajectory") or {}
                if not r5_traj.get("frames"):
                    raise RuntimeError("Frozen R5 inference did not produce animation frames")
                r5_meta = r5_analysis.get("integration_meta", {})
                if r5_meta.get("model_version") != "r5":
                    raise RuntimeError(f"Expected R5 model_version, got {r5_meta!r}")
                if (
                    r5_bundle / "coreml_fp32" / "r5_wavlm_l8.mlpackage" / "Manifest.json"
                ).is_file() and r5_meta.get("runtime_backend") != "coreml_split":
                    raise RuntimeError(
                        f"Expected R5 Core ML split backend, got {r5_meta.get('runtime_backend')!r}"
                    )
                if mhubert_bundle is not None:
                    if r5_analysis.get("alignment_meta", {}).get("status") != "available":
                        raise RuntimeError("Frozen mHuBERT forced alignment did not run")
                    diag = r5_analysis.get("pronunciation_diagnostics", {})
                    if diag.get("status") != "available" or len(diag.get("categories", [])) != 6:
                        raise RuntimeError("Frozen 6-category pronunciation diagnostics failed")
            if r4_bundle is not None and r5_bundle is None and r6_bundle is None:
                analysis = json.loads(_request(base, "/api/analyze", _wav_upload("Synthetic tone")))
                trajectory = analysis.get("ssl_trajectory") or {}
                if not trajectory.get("frames"):
                    raise RuntimeError("Frozen R4 inference did not produce animation frames")
                if (r4_bundle / "weights" / "contact.pt").is_file():
                    if (
                        analysis.get("integration_meta", {}).get("contact_augmentation")
                        != "enabled"
                    ):
                        raise RuntimeError(
                            "Frozen Analysis did not enable the bundled contact decoder"
                        )
                    metadata = analysis.get("integration_meta", {})
                    if (r4_bundle / "weights/lip.json").is_file() and not metadata.get(
                        "lip_correction"
                    ):
                        raise RuntimeError(
                            "Frozen Analysis did not enable the bundled lip correction"
                        )
                    if (r4_bundle / "weights/silence.joblib").is_file() and metadata.get(
                        "silence_hint"
                    ) != "reviewed":
                        raise RuntimeError(
                            "Frozen Analysis did not enable reviewed silence settling"
                        )
                    if (
                        r4_bundle / "configs/output_calibration.json"
                    ).is_file() and not metadata.get("output_calibration"):
                        raise RuntimeError("Frozen Analysis did not enable output calibration")
                    if (r4_bundle / "weights/labiodental.json").is_file() and not metadata.get(
                        "labiodental_correction"
                    ):
                        raise RuntimeError("Frozen Analysis did not enable labiodental correction")
                    request = Request(
                        f"{base}/api/settings",
                        data=b'{"contact_enabled":false}',
                        headers={"Content-Type": "application/json"},
                        method="PUT",
                    )
                    with build_opener(ProxyHandler({})).open(request, timeout=20) as response:
                        if json.load(response).get("contact_enabled") is not False:
                            raise RuntimeError(
                                "Frozen settings could not disable the contact decoder"
                            )
                    baseline = json.loads(
                        _request(base, "/api/analyze", _wav_upload("Synthetic tone"))
                    )
                    if (
                        baseline.get("integration_meta", {}).get("contact_augmentation")
                        != "disabled"
                    ):
                        raise RuntimeError("Frozen Analysis did not return to baseline R4")
                    baseline_meta = baseline.get("integration_meta", {})
                    if (
                        baseline_meta.get("lip_correction")
                        or baseline_meta.get("output_calibration")
                        or baseline_meta.get("labiodental_correction")
                        or baseline_meta.get("silence_hint") != "off"
                    ):
                        raise RuntimeError("Frozen baseline Analysis retained R4 hints")
        except (OSError, RuntimeError, ValueError):
            print(log.read_text(encoding="utf-8", errors="replace"))
            raise
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
        if ready.exists():
            raise RuntimeError("Backend did not remove its readiness file on shutdown")
    print(f"Frozen backend smoke check passed: {executable}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", nargs="?", type=Path, default=DEFAULT_EXECUTABLE)
    parser.add_argument("--r4-bundle", type=Path, help="Also run R4 on a generated one-second WAV")
    parser.add_argument("--r6-bundle", type=Path, help="Also run R6 Core ML on a one-second WAV")
    parser.add_argument("--r5-bundle", type=Path, help="Also run R5 Core ML on a one-second WAV")
    parser.add_argument(
        "--mhubert-bundle", type=Path, help="Also run mHuBERT forced alignment + diagnostics"
    )
    args = parser.parse_args()
    smoke(
        args.executable.resolve(strict=True),
        args.r4_bundle,
        args.r5_bundle,
        args.mhubert_bundle,
        args.r6_bundle,
    )
