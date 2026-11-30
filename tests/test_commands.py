"""Native process-launch regressions for the macOS OpenMP fork abort."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.services.parity_trace import get_app_commit
from src.services.commands import run_command


@pytest.fixture(autouse=True)
def forbid_macos_fork(monkeypatch: pytest.MonkeyPatch) -> None:
    if sys.platform == "darwin":

        def fail_fork(*args: object, **kwargs: object) -> None:
            pytest.fail("External tools must use posix_spawn, not OpenMP's atfork handlers")

        monkeypatch.setattr(subprocess, "_fork_exec", fail_fork)


def test_command_preserves_literal_arguments_input_env_and_virtualenv() -> None:
    literal = 'spaces; $(touch should-not-exist) `echo no` "quotes"'
    env = dict(os.environ, SPEECH_GUIDER_SPAWN_TEST="spawned")
    result = run_command(
        [
            sys.executable,
            "-c",
            "import json, os, sys; "
            "print(json.dumps([sys.argv[1], sys.stdin.read(), "
            "os.environ['SPEECH_GUIDER_SPAWN_TEST'], sys.prefix])); "
            "print('diagnostic', file=sys.stderr)",
            literal,
        ],
        input="spoken text\nnext line",
        env=env,
        timeout=10,
        check=True,
    )
    assert json.loads(result.stdout) == [literal, "spoken text\nnext line", "spawned", sys.prefix]
    assert result.stderr == "diagnostic\n"


def test_command_reports_exit_status_and_check_failure() -> None:
    command = [sys.executable, "-c", "import sys; print('failed'); sys.exit(7)"]
    result = run_command(command, timeout=10)
    assert result.returncode == 7
    assert result.stdout == "failed\n"
    with pytest.raises(subprocess.CalledProcessError) as error:
        run_command(command, timeout=10, check=True)
    assert error.value.returncode == 7
    assert error.value.stdout == "failed\n"


def test_command_timeout_reaps_child(tmp_path: Path) -> None:
    pid_file = tmp_path / "child.pid"
    with pytest.raises(subprocess.TimeoutExpired):
        run_command(
            [
                sys.executable,
                "-c",
                "import os, pathlib, sys, time; "
                "pathlib.Path(sys.argv[1]).write_text(str(os.getpid())); time.sleep(60)",
                str(pid_file),
            ],
            timeout=1,
        )
    assert pid_file.is_file()
    with pytest.raises(ProcessLookupError):
        os.kill(int(pid_file.read_text()), 0)


def test_command_does_not_inherit_python_file_descriptors(tmp_path: Path) -> None:
    with (tmp_path / "private-data").open("w") as stream:
        assert not os.get_inheritable(stream.fileno())
        result = run_command(
            [
                sys.executable,
                "-c",
                "import os, sys\n"
                "try: os.fstat(int(sys.argv[1]))\n"
                "except OSError: print('closed')\n"
                "else: print('inherited')",
                str(stream.fileno()),
            ],
            timeout=10,
        )
    assert result.stdout == "closed\n"


def test_command_not_found(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        run_command([str(tmp_path / "missing-command")])


def test_commit_lookup_uses_project_directory_without_fork(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SPEECH_GUIDER_COMMIT", raising=False)
    monkeypatch.chdir(tmp_path)
    get_app_commit.cache_clear()
    try:
        commit = get_app_commit()
        assert commit != "unknown"
        assert len(commit) >= 7 and all(char in "0123456789abcdef" for char in commit)
    finally:
        get_app_commit.cache_clear()
