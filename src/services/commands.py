"""Run external tools without forking the macOS inference process."""

import errno
import os
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Mapping, Sequence
from contextlib import suppress


def _terminate_and_reap(proc: subprocess.Popen[str], comm_thread: threading.Thread) -> None:
    with suppress(OSError):
        proc.terminate()
    comm_thread.join(timeout=1.0)
    if comm_thread.is_alive() or proc.poll() is None:
        with suppress(OSError):
            proc.kill()
        comm_thread.join(timeout=1.0)


def _await_cancellable_process(
    proc: subprocess.Popen[str],
    args: list[str],
    *,
    input: str | None,
    timeout: float | None,
    cancel_event: threading.Event,
) -> tuple[str, str]:
    output_box: list[tuple[str, str] | BaseException] = []

    def _communicate() -> None:
        try:
            stdout, stderr = proc.communicate(input=input)
            output_box.append((stdout or "", stderr or ""))
        except BaseException as exc:  # pragma: no cover - defensive pipe cleanup
            output_box.append(exc)

    comm_thread = threading.Thread(target=_communicate, daemon=True)
    comm_thread.start()
    deadline = None if timeout is None else time.monotonic() + max(0.0, timeout)
    reason: str | None = None
    while comm_thread.is_alive():
        if cancel_event.is_set():
            reason = "cancelled"
            break
        if deadline is not None and time.monotonic() >= deadline:
            reason = "timeout"
            break
        comm_thread.join(timeout=0.05)

    if reason is not None:
        _terminate_and_reap(proc, comm_thread)
        partial_out, partial_err = (
            output_box[0] if output_box and isinstance(output_box[0], tuple) else ("", "")
        )
        if reason == "cancelled":
            raise InterruptedError("Command cancelled")
        raise subprocess.TimeoutExpired(
            args, timeout if timeout is not None else 0.0, output=partial_out, stderr=partial_err
        )

    if not output_box:
        return "", ""
    if isinstance(output_box[0], BaseException):
        raise output_box[0]
    return output_box[0]


def run_command(
    command: Sequence[str],
    *,
    input: str | None = None,
    timeout: float | None = None,
    env: Mapping[str, str] | None = None,
    check: bool = False,
    cancel_event: threading.Event | None = None,
) -> subprocess.CompletedProcess[str]:
    """Capture a text command, keeping macOS on CPython's posix_spawn path.

    Do not add cwd, preexec_fn, or session options: those force fork on Python
    3.12. Loaded PyTorch/sklearn OpenMP atfork handlers can abort before exec.
    Python-created descriptors are non-inheritable (PEP 446); leave them that way.
    """
    args = list(command)
    if not args:
        raise ValueError("Command cannot be empty")
    if sys.platform == "darwin":
        executable = shutil.which(args[0], path=env.get("PATH") if env is not None else None)
        if executable is None:
            raise FileNotFoundError(errno.ENOENT, os.strerror(errno.ENOENT), args[0])
        # Preserve symlinks, especially virtualenv Python launchers.
        args[0] = os.path.abspath(executable)
    if cancel_event is None:
        return subprocess.run(
            args,
            input=input,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
            check=check,
            close_fds=sys.platform != "darwin",
        )

    if cancel_event.is_set():
        raise InterruptedError("Command cancelled before start")

    proc = subprocess.Popen(
        args,
        stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
        close_fds=sys.platform != "darwin",
    )
    stdout_text, stderr_text = _await_cancellable_process(
        proc, args, input=input, timeout=timeout, cancel_event=cancel_event
    )
    returncode = proc.wait()
    if check and returncode != 0:
        raise subprocess.CalledProcessError(
            returncode, args, output=stdout_text, stderr=stderr_text
        )
    return subprocess.CompletedProcess(args, returncode, stdout_text, stderr_text)
