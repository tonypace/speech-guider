"""Check cached mono review playback in macOS's actual WKWebView engine, muted."""

import argparse
import functools
import http.server
import json
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "src-tauri/target/release/bundle/macos/Speech Guider.app"


class ProbeHandler(http.server.SimpleHTTPRequestHandler):
    fixture: Path

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler override
        if self.path == "/__playback_probe__":
            data = self.fixture.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        elif self.path.startswith("/static/") and ".." not in self.path.split("/"):
            self.path = self.path[len("/static") :]
            super().do_GET()
        else:
            self.send_error(404)


def smoke(app: Path | None, legacy: bool = False) -> list[dict[str, Any]]:
    """Serve packaged modules to a native offscreen, user-activated WebView probe."""
    directory = (
        ROOT / "static"
        if app is None
        else app.resolve(strict=True) / "Contents/Resources/backend/_internal/static"
    )
    if not (directory / "js/analysis_reference_player.js").is_file():
        raise FileNotFoundError(f"Playback module missing: {directory}")
    swift = shutil.which("swift")
    if swift is None:
        raise RuntimeError("The macOS Swift command-line tools are required.")
    ProbeHandler.fixture = (
        ROOT
        / "tests/e2e/native"
        / ("legacy_media_bridge.html" if legacy else "playback_probe.html")
    )
    handler = functools.partial(ProbeHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{server.server_port}/__playback_probe__"
        process = subprocess.run(
            [swift, str(ROOT / "scripts/webkit_playback_probe.swift"), url],
            capture_output=True,
            text=True,
            timeout=50,
            check=False,
        )
        reports = [json.loads(line) for line in process.stdout.splitlines() if line.startswith("{")]
        if process.returncode != 0 or not any(
            row.get("done") and not row.get("error") for row in reports
        ):
            raise RuntimeError(f"Native playback check failed:\n{process.stdout}\n{process.stderr}")
        return reports
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=APP)
    parser.add_argument(
        "--source", action="store_true", help="Test working-tree modules instead of the built app"
    )
    parser.add_argument(
        "--legacy", action="store_true", help="Measure the old media bridge for diagnosis"
    )
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("Run this probe in a macOS desktop session.")
    for report in smoke(None if args.source else args.app, args.legacy):
        print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
