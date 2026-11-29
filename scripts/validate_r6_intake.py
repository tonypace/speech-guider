#!/usr/bin/env python3
"""Validate or initialize the standardized R6 data intake directory (`r6_data_intake_v1`)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.services.r6_intake import (  # noqa: E402
    ensure_intake_layout,
    resolve_r6_intake_dir,
    validate_intake_directory,
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=None,
        help="Path to r6_data_intake_v1 (defaults to SPEECH_GUIDER_R6_INTAKE_DIR or Builds folder).",
    )
    parser.add_argument(
        "--init",
        action="store_true",
        help="Create the standardized intake subdirectories and empty manifest.jsonl if missing.",
    )
    parser.add_argument("--json", action="store_true", help="Emit validation summary as JSON.")
    args = parser.parse_args()

    root = (args.root or resolve_r6_intake_dir()).expanduser().resolve()
    if args.init:
        ensure_intake_layout(root)

    valid, errors, row_count = validate_intake_directory(root)
    payload = {
        "valid": valid,
        "root": str(root),
        "row_count": row_count,
        "errors": errors,
    }
    if args.json:
        print(json.dumps(payload, indent=2))
    else:
        status = "OK" if valid else "FAILED"
        print(f"[{status}] {root} ({row_count} manifest rows)")
        for err in errors:
            print(f"  - {err}")
    return 0 if valid else 1


if __name__ == "__main__":
    raise SystemExit(main())
