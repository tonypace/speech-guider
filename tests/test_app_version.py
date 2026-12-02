"""Visible version identity and synchronized desktop build numbering."""

import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from src.services.commands import run_command

PROJECT_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def version_project(tmp_path: Path) -> Path:
    for directory in ("scripts", "app", "src-tauri"):
        (tmp_path / directory).mkdir()
    shutil.copy2(PROJECT_ROOT / "scripts/bump_version.cjs", tmp_path / "scripts/bump_version.cjs")
    (tmp_path / "package.json").write_text('{"version":"0.6.0"}')
    (tmp_path / "package-lock.json").write_text(
        '{"version":"0.6.0","packages":{"":{"version":"0.6.0"},"dependency":{"version":"4.0.0"}}}'
    )
    (tmp_path / "src-tauri/tauri.conf.json").write_text('{"version":"0.6.0"}')
    (tmp_path / "src-tauri/Cargo.toml").write_text('[package]\nversion = "0.6.0"\n')
    (tmp_path / "src-tauri/Cargo.lock").write_text(
        '[[package]]\nname = "speech-guider"\nversion = "0.6.0"\n'
    )
    (tmp_path / "app/version.py").write_text('APP_VERSION = "0.6.0"\n')
    return tmp_path


def test_visible_version_matches_exported_native_version(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SPEECH_GUIDER_VERSION", "9.8.7")
    monkeypatch.setenv("SPEECH_GUIDER_FEEDBACK_DIR", str(tmp_path))
    client = TestClient(app)
    assert 'id="app-version" class="app-version">Version 9.8.7' in client.get("/").text
    response = client.post("/api/export-feedback", data={"note": "Version identity"})
    assert response.status_code == 200
    packet = Path(response.json()["packet_dir"])
    assert (
        json.loads((packet / "interaction.json").read_text())["telemetry"]["app_version"] == "9.8.7"
    )


def test_build_version_increments_patch_and_keeps_all_sources_together(
    version_project: Path,
) -> None:
    script = version_project / "scripts/bump_version.cjs"
    for version in ("0.6.1", "0.6.2"):
        run_command(["node", str(script), "--patch"], check=True, timeout=10)
        run_command(["node", str(script), "--check"], check=True, timeout=10)
        for name in ("package.json", "package-lock.json", "src-tauri/tauri.conf.json"):
            assert json.loads((version_project / name).read_text())["version"] == version
        lock = json.loads((version_project / "package-lock.json").read_text())
        assert lock["packages"][""]["version"] == version
        assert lock["packages"]["dependency"]["version"] == "4.0.0"
        for name in ("src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "app/version.py"):
            assert f'"{version}"' in (version_project / name).read_text()


def test_mismatched_build_version_stops_without_partial_updates(version_project: Path) -> None:
    (version_project / "app/version.py").write_text('APP_VERSION = "0.5.0"\n')
    result = run_command(
        ["node", str(version_project / "scripts/bump_version.cjs"), "--patch"], timeout=10
    )
    assert result.returncode != 0
    assert "version sources disagree" in result.stderr
    assert json.loads((version_project / "package.json").read_text())["version"] == "0.6.0"


def test_health_exposes_version_and_commit_without_invoking_git_when_frozen(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services import parity_trace

    parity_trace.get_app_commit.cache_clear()
    monkeypatch.setenv("SPEECH_GUIDER_VERSION", "1.2.3")
    monkeypatch.setenv("SPEECH_GUIDER_COMMIT", "deadbeef")
    client = TestClient(app)
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json() == {
        "status": "ok",
        "service": "pronunciation-evaluator",
        "version": "1.2.3",
        "commit": "deadbeef",
    }

    parity_trace.get_app_commit.cache_clear()
    monkeypatch.delenv("SPEECH_GUIDER_COMMIT", raising=False)
    monkeypatch.setattr(parity_trace.sys, "frozen", True, raising=False)

    def fail_git(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("git should not be executed in frozen builds")

    monkeypatch.setattr(parity_trace, "run_command", fail_git)
    assert parity_trace.get_app_commit() == "unknown"

    parity_trace.get_app_commit.cache_clear()
    monkeypatch.setattr(parity_trace.sys, "frozen", False, raising=False)
    monkeypatch.setattr(parity_trace, "PROJECT_ROOT", tmp_path)
    assert parity_trace.get_app_commit() == "unknown"
    parity_trace.get_app_commit.cache_clear()
