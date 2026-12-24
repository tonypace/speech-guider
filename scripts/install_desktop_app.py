"""Install the verified model-bundled app, retaining the old copy until replacement succeeds."""

import argparse
import json
import plistlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "src-tauri/target/release/bundle/macos/Speech Guider.app"
DESTINATION = Path("/Applications/Speech Guider.app")
BUNDLE_ID = "com.speechguider.app"


def _run(*args: str | Path) -> None:
    subprocess.run([str(arg) for arg in args], check=True, timeout=240)


def _identity(app: Path) -> str:
    with (app / "Contents/Info.plist").open("rb") as handle:
        metadata = plistlib.load(handle)
    if metadata.get("CFBundleIdentifier") != BUNDLE_ID:
        raise ValueError(f"Not a Speech Guider app: {app}")
    version = metadata.get("CFBundleShortVersionString")
    if not isinstance(version, str) or not version:
        raise ValueError(f"App version missing: {app}")
    return version


def _verify(app: Path) -> str:
    version = _identity(app)
    resources = app / "Contents/Resources"
    if not (resources / "backend/speech-guider-backend").is_file():
        raise ValueError(f"Bundled backend missing: {app}")
    assets = resources / "assets"
    if not (assets / "SHA256SUMS").is_file() or not all(
        (assets / name).is_dir() for name in ("r6", "mhubert-147", "omnivoice")
    ):
        raise ValueError(f"Model-bundled app required: {app}")
    _run("/usr/bin/codesign", "--verify", "--deep", "--strict", app)
    return version


def _validate_install_paths(source: Path, destination: Path) -> tuple[Path, Path]:
    source = source.expanduser().resolve(strict=True)
    destination = destination.expanduser().absolute()
    if destination.is_symlink():
        raise ValueError(f"Refusing to replace a symlink: {destination}")
    destination = destination.parent.resolve() / destination.name
    if destination.suffix != ".app" or source == destination:
        raise ValueError("Use distinct source and destination app bundles.")
    if destination.is_relative_to(source) or source.is_relative_to(destination):
        raise ValueError("Source and destination must not contain each other.")
    return source, destination


def _swap_with_rollback(staged: Path, destination: Path, backup: Path) -> None:
    if destination.exists():
        _identity(destination)
        destination.rename(backup)
    moved_new = False
    try:
        staged.rename(destination)
        moved_new = True
        _verify(destination)
    except (OSError, subprocess.SubprocessError, ValueError):
        if moved_new and destination.exists():
            shutil.rmtree(destination)
        if backup.exists():
            backup.rename(destination)
        raise


def install_app(source: Path, destination: Path, expected_version: str | None = None) -> str:
    """Stage beside the destination, verify, then replace with rollback on failure."""
    source, destination = _validate_install_paths(source, destination)
    version = _verify(source)
    if expected_version is not None and version != expected_version:
        raise ValueError(
            f"Built version {version} does not match source version {expected_version}."
        )
    if destination.exists():
        _identity(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=".speech-guider-install-", dir=destination.parent))
    staged, backup = work / destination.name, work / "previous.app"
    installed = False
    try:
        _run("/usr/bin/ditto", source, staged)
        if _verify(staged) != version:
            raise ValueError("Staged app version differs from the built app.")
        _swap_with_rollback(staged, destination, backup)
        installed = True
    finally:
        # A failed rollback must leave its recovery copy intact.
        if installed or not backup.exists():
            shutil.rmtree(work)
        else:
            print(f"Previous app retained for recovery: {backup}", file=sys.stderr)
    return version


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=APP)
    parser.add_argument("--destination", type=Path, default=DESTINATION)
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("Run the local app installer on macOS.")
    expected = str(json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"])
    version = install_app(args.app, args.destination, expected)
    print(f"Installed Speech Guider {version}: {args.destination}")
    print("Quit and reopen Speech Guider to use this build if an older copy is running.")


if __name__ == "__main__":
    main()
