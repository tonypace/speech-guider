"""Local installation must replace cleanly or preserve the previous app."""

import plistlib
import shutil
import subprocess
from pathlib import Path

import pytest

from scripts import install_desktop_app as installer


def make_app(path: Path, version: str) -> Path:
    (path / "Contents/Resources/backend").mkdir(parents=True)
    (path / "Contents/Resources/backend/speech-guider-backend").write_bytes(b"backend")
    assets = path / "Contents/Resources/assets"
    for model in ("r4", "r5", "mhubert-147", "omnivoice"):
        (assets / model).mkdir(parents=True)
    (assets / "SHA256SUMS").write_text("fixture\n")
    with (path / "Contents/Info.plist").open("wb") as handle:
        plistlib.dump(
            {"CFBundleIdentifier": installer.BUNDLE_ID, "CFBundleShortVersionString": version},
            handle,
        )
    return path


@pytest.fixture
def apps(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    source = make_app(tmp_path / "build/Speech Guider.app", "1.0.3")
    destination = make_app(tmp_path / "Applications/Speech Guider.app", "1.0.2")

    def run(*args: str | Path) -> None:
        if args[0] == "/usr/bin/ditto":
            shutil.copytree(Path(args[1]), Path(args[2]))

    monkeypatch.setattr(installer, "_run", run)
    return source, destination


def test_install_replaces_stale_files_and_keeps_source(apps: tuple[Path, Path]) -> None:
    source, destination = apps
    (destination / "stale.txt").write_text("old")
    (source / "new.txt").write_text("new")
    assert installer.install_app(source, destination, "1.0.3") == "1.0.3"
    assert not (destination / "stale.txt").exists()
    assert (destination / "new.txt").read_text() == "new"
    assert (source / "new.txt").is_file()
    assert not list(destination.parent.glob(".speech-guider-install-*"))


def test_failed_copy_preserves_installed_app(
    apps: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    source, destination = apps

    def fail_copy(*args: str | Path) -> None:
        if args[0] == "/usr/bin/ditto":
            Path(args[2]).mkdir()
            raise OSError("disk full")

    monkeypatch.setattr(installer, "_run", fail_copy)
    with pytest.raises(OSError, match="disk full"):
        installer.install_app(source, destination)
    assert installer._identity(destination) == "1.0.2"
    assert not list(destination.parent.glob(".speech-guider-install-*"))


def test_failed_verification_rolls_back(
    apps: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    source, destination = apps
    run = installer._run

    def reject_installed(*args: str | Path) -> None:
        if args[0] == "/usr/bin/codesign" and args[-1] == destination:
            raise subprocess.CalledProcessError(1, ["codesign"])
        run(*args)

    monkeypatch.setattr(installer, "_run", reject_installed)
    with pytest.raises(subprocess.CalledProcessError):
        installer.install_app(source, destination)
    assert installer._identity(destination) == "1.0.2"
    assert not list(destination.parent.glob(".speech-guider-install-*"))


def test_refuses_symlink_wrong_version_or_foreign_app(apps: tuple[Path, Path]) -> None:
    source, destination = apps
    link = destination.parent / "linked.app"
    link.symlink_to(destination)
    with pytest.raises(ValueError, match="symlink"):
        installer.install_app(source, link)
    with pytest.raises(ValueError, match="does not match"):
        installer.install_app(source, destination, "1.0.4")
    with (destination / "Contents/Info.plist").open("wb") as handle:
        plistlib.dump(
            {"CFBundleIdentifier": "some.other.app", "CFBundleShortVersionString": "2"}, handle
        )
    with pytest.raises(ValueError, match="Not a Speech Guider"):
        installer.install_app(source, destination)
    assert link.is_symlink()
    assert installer._identity(source) == "1.0.3"


def test_failed_rollback_retains_recovery_copy(
    apps: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    source, destination = apps
    run = installer._run
    rename = Path.rename

    def reject_installed(*args: str | Path) -> None:
        if args[0] == "/usr/bin/codesign" and args[-1] == destination:
            raise subprocess.CalledProcessError(1, ["codesign"])
        run(*args)

    def fail_restore(path: Path, target: Path) -> Path:
        if path.name == "previous.app":
            raise PermissionError("restore unavailable")
        return rename(path, target)

    monkeypatch.setattr(installer, "_run", reject_installed)
    monkeypatch.setattr(Path, "rename", fail_restore)
    with pytest.raises(PermissionError, match="restore unavailable"):
        installer.install_app(source, destination)
    recoveries = list(destination.parent.glob(".speech-guider-install-*/previous.app"))
    assert len(recoveries) == 1
    assert installer._identity(recoveries[0]) == "1.0.2"
