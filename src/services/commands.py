"""Run external tools without forking the macOS inference process."""

import errno
import os
import shutil
import subprocess
import sys
from collections.abc import Mapping, Sequence


def run_command(
    command: Sequence[str],
    *,
    input: str | None = None,
    timeout: float | None = None,
    env: Mapping[str, str] | None = None,
    check: bool = False,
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
