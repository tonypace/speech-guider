"""Build an offline model-bundled macOS app and optional local noncommercial installer."""

import argparse
import hashlib
import html
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "src-tauri/target/release/bundle/macos/Speech Guider.app"
OUTPUT = ROOT / "build/installer/Speech Guider - Local Noncommercial.pkg"
R4_FILES = (
    "configs/nine_channel_v12_100ms.yaml",
    "weights/r4.pt",
    "weights/contact.pt",
    "weights/lip.json",
    "weights/dental.json",
    "weights/labiodental.json",
    "configs/output_calibration.json",
    "weights/silence.joblib",
    "configs/silence_reviewed.json",
    "configs/silence_expanded.json",
    "silence_fit.json",
    "weights/contentvec/config.json",
    "weights/contentvec/preprocessor_config.json",
    "weights/contentvec/model.safetensors",
)
GGML_LIBRARIES = (
    "libggml.0.dylib",
    "libggml-base.0.dylib",
    "libggml-cpu.0.dylib",
    "libggml-blas.0.dylib",
    "libggml-metal.0.dylib",
)
OMNIVOICE_HASHES = {
    "omnivoice-base-Q8_0.gguf": "2882d887921798aea13d45236556bdf8012842ab6f8cd2690943eead6289f298",
    "omnivoice-tokenizer-F32.gguf": "83820c6316da023076af7c1d06de5e38dcd09ae9f42203675bf8b3bd9a58e330",
}


def _run(*args: str | Path, capture: bool = False) -> str:
    return subprocess.run(args, check=True, capture_output=capture, text=True).stdout or ""


def _sha256(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _copy(
    source: Path, target: Path, digest: str | None = None, *, executable: bool = False
) -> None:
    if digest and _sha256(source) != digest:
        raise ValueError(f"Asset checksum mismatch: {source}")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
    # Installer ownership becomes root; source archives may carry owner-only modes.
    target.chmod(0o755 if executable else 0o644)


def _stage_r4(source: Path, target: Path) -> None:
    hashes = {}
    for line in (source / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        digest, name = line.split(maxsplit=1)
        hashes[name.removeprefix("*").removeprefix("./")] = digest
    for name in R4_FILES:
        _copy(source / name, target / name, hashes[name])
    for name in ("LICENSE", "CONTENTVEC_STATE_SHA256", "SHA256SUMS", "IMPLEMENTATION_NOTES.md"):
        _copy(source / name, target / name)
    _copy(ROOT / "docs/third-party/contentvec/LICENSE.txt", target / "ContentVec-LICENSE.txt")


def _stage_r6(source: Path, target: Path) -> None:
    hashes: dict[str, str] = {}
    for line in (source / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        digest, name = line.split(maxsplit=1)
        hashes[name.removeprefix("*").removeprefix("./")] = digest
    for rel in (
        "configs/r6_streaming_contract.json",
        "export_manifest.json",
        "SHA256SUMS",
        "torchscript/r6_bypass_decoder.ts.pt",
        "torchscript/r6_end_to_end.ts.pt",
    ):
        _copy(source / rel, target / rel, hashes.get(rel))
    for opt_rel in (
        "onnx/r6_end_to_end.onnx",
        "weights/realization_badges_r6_v1.json",
    ):
        opt_src = source / opt_rel
        if opt_src.is_file():
            _copy(opt_src, target / opt_rel, hashes.get(opt_rel))
    for precision in ("fp16", "fp32"):
        coreml_pkg = source / f"coreml_{precision}" / "r6_mhubert_l8.mlpackage"
        if coreml_pkg.is_dir():
            dst_pkg = target / f"coreml_{precision}" / "r6_mhubert_l8.mlpackage"
            shutil.copytree(coreml_pkg, dst_pkg, dirs_exist_ok=True)
            for item in dst_pkg.rglob("*"):
                item.chmod(0o755 if item.is_dir() else 0o644)


def _stage_r5(source: Path, target: Path) -> None:
    hashes: dict[str, str] = {}
    for line in (source / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        digest, name = line.split(maxsplit=1)
        hashes[name.removeprefix("*").removeprefix("./")] = digest
    for rel in (
        "configs/r5_streaming_contract.json",
        "export_manifest.json",
        "SHA256SUMS",
        "torchscript/r5_bypass_decoder.ts.pt",
        "torchscript/r5_end_to_end.ts.pt",
        "weights/realization_badges_v1.json",
    ):
        _copy(source / rel, target / rel, hashes.get(rel))
    coreml_pkg = source / "coreml_fp32" / "r5_wavlm_l8.mlpackage"
    if coreml_pkg.is_dir():
        dst_pkg = target / "coreml_fp32" / "r5_wavlm_l8.mlpackage"
        shutil.copytree(coreml_pkg, dst_pkg, dirs_exist_ok=True)
        for item in dst_pkg.rglob("*"):
            item.chmod(0o755 if item.is_dir() else 0o644)


def _stage_mhubert(source: Path, target: Path) -> None:
    for rel in (
        "encoder/config.json",
        "encoder/preprocessor_config.json",
        "ctc_v1/config.json",
        "ctc_v1/pytorch_model.bin",
        "ipa_map.json",
        "cmudict_ipa.json",
    ):
        if not (source / rel).is_file():
            raise FileNotFoundError(f"Required mHuBERT asset missing: {source / rel}")
    if not any(
        (source / "encoder" / name).is_file() for name in ("model.safetensors", "pytorch_model.bin")
    ):
        raise FileNotFoundError(f"mHuBERT encoder weights missing: {source / 'encoder'}")
    hashes: dict[str, str] = {}
    sums_path = source / "SHA256SUMS"
    if sums_path.is_file():
        for line in sums_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            digest, name = line.split(maxsplit=1)
            hashes[name.removeprefix("*").removeprefix("./")] = digest
    for path in sorted(source.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(source).as_posix()
        _copy(path, target / rel, hashes.get(rel))


def _relocate_binary(path: Path, dependencies: tuple[str, ...]) -> None:
    if _run("lipo", "-archs", path, capture=True).strip() != "arm64":
        raise ValueError(f"Expected arm64 executable or library: {path}")
    linked = _run("otool", "-L", path, capture=True).splitlines()[1:]
    for line in linked:
        name = line.strip().split(" (", 1)[0]
        if name.startswith(("/usr/lib/", "/System/Library/")):
            continue
        if name not in {f"@rpath/{item}" for item in dependencies}:
            raise ValueError(f"Nonportable OmniVoice dependency {name!r} in {path.name}")
    commands = _run("otool", "-l", path, capture=True)
    rpaths = re.findall(r"cmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset \d+\)", commands)
    edits: list[str | Path] = []
    for rpath in rpaths:
        if rpath != "@loader_path":
            edits.extend(("-delete_rpath", rpath))
    if "@loader_path" not in rpaths and path.suffix != ".dylib":
        edits.extend(("-add_rpath", "@loader_path"))
    if edits:
        _run("install_name_tool", *edits, path)
    _run("codesign", "--force", "--sign", "-", path)


def _stage_omnivoice(source: Path, target: Path) -> None:
    for name in ("omnivoice-tts", *GGML_LIBRARIES):
        binary = (source / "build" / name).resolve(strict=True)
        if not binary.is_relative_to((source / "build").resolve()):
            raise ValueError(f"OmniVoice build file points outside its build directory: {binary}")
        _copy(binary, target / name, executable=True)
        _relocate_binary(target / name, GGML_LIBRARIES)
    for name, digest in OMNIVOICE_HASHES.items():
        _copy(source / "models" / name, target / "models" / name, digest)
    for relative, name in (
        ("LICENSE", "OmniVoice.cpp-LICENSE.txt"),
        ("ggml/LICENSE", "GGML-LICENSE.txt"),
        ("vendor/cpp-httplib/LICENSE", "cpp-httplib-LICENSE.txt"),
    ):
        _copy(source / relative, target / "licenses" / name)
    _copy(ROOT / "docs/r4-LICENSE.txt", target / "licenses/OmniVoice-weights-CC-BY-NC-4.0.txt")
    for notice in (ROOT / "docs/third-party/omnivoice").iterdir():
        _copy(notice, target / "licenses" / notice.name)
    _copy(ROOT / "docs/third-party/omnivoice/NOTICE.txt", target / "NOTICE.txt")
    revision = _run("git", "-C", source, "rev-parse", "HEAD", capture=True).strip()
    (target / "SOURCE_CHECKOUT").write_text(
        f"https://github.com/ServeurpersoCom/omnivoice.cpp\n{revision}\n", encoding="utf-8"
    )
    # Confirm the executable loads the relocated libraries without the source directory on PATH.
    subprocess.run(
        (target / "omnivoice-tts", "--help"),
        check=True,
        cwd=target,
        env={"PATH": "/usr/bin:/bin"},
        capture_output=True,
    )


def _make_product(app: Path, work: Path, output: Path, attributions: str) -> None:
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    components = work / "components.plist"
    components.write_bytes(
        plistlib.dumps(
            [
                {
                    "RootRelativeBundlePath": app.name,
                    "BundleIsRelocatable": False,
                    "BundleIsVersionChecked": True,
                    "BundleHasStrictIdentifier": True,
                    "BundleOverwriteAction": "upgrade",
                }
            ]
        )
    )
    package = work / "SpeechGuider.pkg"
    _run(
        "pkgbuild",
        "--root",
        app.parent,
        "--component-plist",
        components,
        "--install-location",
        "/Applications",
        "--identifier",
        f"{info['CFBundleIdentifier']}.installer",
        "--version",
        info["CFBundleShortVersionString"],
        package,
    )
    requirements = work / "requirements.plist"
    requirements.write_bytes(
        plistlib.dumps({"arch": ["arm64"], "os": [info["LSMinimumSystemVersion"]]})
    )
    distribution = work / "Distribution.xml"
    _run(
        "productbuild",
        "--synthesize",
        "--product",
        requirements,
        "--package",
        package,
        distribution,
    )
    tree = ET.parse(distribution)
    root = tree.getroot()
    title = root.find("title")
    if title is None:
        title = ET.Element("title")
        root.insert(0, title)
    title.text = "Speech Guider (Local Noncommercial)"
    root.insert(1, ET.Element("readme", {"file": "ReadMe.html", "mime-type": "text/html"}))
    tree.write(distribution, encoding="utf-8", xml_declaration=True)
    resources = work / "resources"
    resources.mkdir()
    (resources / "ReadMe.html").write_text(
        f"<html><body><pre style='white-space:pre-wrap'>{html.escape(attributions)}</pre></body></html>",
        encoding="utf-8",
    )
    temp_output = work / "Product.pkg"
    _run(
        "productbuild",
        "--distribution",
        distribution,
        "--package-path",
        work,
        "--resources",
        resources,
        temp_output,
    )
    temp_output.replace(output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=APP)
    parser.add_argument("--r4", type=Path, default=ROOT / "external/R4 final with hinting models")
    parser.add_argument("--r5", type=Path, default=ROOT / "external/R5_CoreML_Export_v1")
    parser.add_argument("--r6", type=Path, default=ROOT / "external/R6_CoreML_Export_v1")
    parser.add_argument("--mhubert", type=Path, default=ROOT / "external/mhubert-147")
    parser.add_argument("--omnivoice", type=Path, default=ROOT / "omnivoice-tts")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument(
        "--staged-app-out",
        type=Path,
        default=None,
        help="Optional path to save the staged asset-bundled .app alongside the .pkg",
    )
    parser.add_argument(
        "--skip-pkg",
        action="store_true",
        help="Stage and sign the asset-bundled .app to --staged-app-out without building a .pkg",
    )
    args = parser.parse_args()
    if sys.platform != "darwin" or platform.machine() != "arm64":
        parser.error("Use an Apple Silicon Mac.")
    if args.skip_pkg and args.staged_app_out is None:
        parser.error("--skip-pkg requires --staged-app-out.")
    app, output = args.app.resolve(strict=True), args.output.resolve()
    bundled_backend = app / "Contents/Resources/backend/speech-guider-backend"
    if not bundled_backend.is_file():
        raise FileNotFoundError(
            f"Bundled backend missing from {app} ({bundled_backend}). "
            "Build the release app first with `npm run desktop:bundle` "
            "(tauri build --config src-tauri/tauri.release.conf.json)."
        )
    app_out = (
        args.staged_app_out.expanduser().resolve() if args.staged_app_out is not None else None
    )
    work_parent = app_out.parent if args.skip_pkg and app_out is not None else output.parent
    work_parent.mkdir(parents=True, exist_ok=True)
    _run("codesign", "--verify", "--deep", "--strict", app)
    with tempfile.TemporaryDirectory(prefix="installer-", dir=work_parent) as directory:
        work = Path(directory)
        payload = work / "payload"
        payload.mkdir()
        staged = payload / "Speech Guider.app"
        _run("ditto", app, staged)
        assets = staged / "Contents/Resources/assets"
        # Restaging must not retain obsolete assets from a previous bundled build.
        if assets.exists():
            shutil.rmtree(assets)
        assets.mkdir()
        _stage_r4(args.r4.resolve(strict=True), assets / "r4")
        if args.r6.exists():
            _stage_r6(args.r6.resolve(strict=True), assets / "r6")
        if args.r5.exists():
            _stage_r5(args.r5.resolve(strict=True), assets / "r5")
        if not ((assets / "r6").is_dir() or (assets / "r5").is_dir()):
            raise FileNotFoundError("Expected at least one of --r6 or --r5 model bundles to exist.")
        _stage_mhubert(args.mhubert.resolve(strict=True), assets / "mhubert-147")
        _stage_omnivoice(args.omnivoice.resolve(strict=True), assets / "omnivoice")
        installer_credits = (ROOT / "docs/installer-assets.md").read_text(encoding="utf-8")
        r4_credits = (ROOT / "docs/attribution-for-r4.md").read_text(encoding="utf-8")
        attributions = f"{installer_credits.rstrip()}\n\n{r4_credits}"
        (assets / "ATTRIBUTIONS.md").write_text(attributions, encoding="utf-8")
        manifest = "\n".join(
            f"{_sha256(p)}  {p.relative_to(assets)}"
            for p in sorted(assets.rglob("*"))
            if p.is_file()
        )
        (assets / "SHA256SUMS").write_text(manifest + "\n", encoding="utf-8")
        _run(
            "codesign",
            "--force",
            "--sign",
            "-",
            "--entitlements",
            ROOT / "src-tauri/Entitlements.plist",
            staged,
        )
        _run("codesign", "--verify", "--deep", "--strict", staged)
        if not args.skip_pkg:
            _make_product(staged, work, output, attributions)
        if app_out is not None:
            if app_out.exists():
                shutil.rmtree(app_out)
            app_out.parent.mkdir(parents=True, exist_ok=True)
            if args.skip_pkg:
                shutil.move(str(staged), str(app_out))
            else:
                _run("ditto", staged, app_out)
    if args.skip_pkg:
        print(f"Staged desktop app: {app_out}")
    else:
        print(f"Local noncommercial installer: {output}")


if __name__ == "__main__":
    main()
