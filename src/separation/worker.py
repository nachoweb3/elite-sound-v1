"""Isolated separation worker process.

The Rust service starts this script with the same Python environment as the model
executor. It never loads generation models and never writes into the song's library
directory. Events are JSON lines on stdout; diagnostics go to stderr.
"""

from __future__ import annotations

import argparse
import json
import sys
import traceback
from pathlib import Path

# Isolated mode (-I) does not add the script directory to sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from demucs_engine import DemucsEngine, emit, log  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="ACE Music Demucs stem separation worker")
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--mode", required=True, choices=["vocals", "multi"])
    parser.add_argument("--stems", default="")
    parser.add_argument("--format", default="wav", choices=["wav", "flac", "mp3"])
    parser.add_argument("--quality", default="24", choices=["24", "16", "320", "192", "high", "standard"])
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    stems = [item.strip() for item in args.stems.split(",") if item.strip()]
    try:
        engine = DemucsEngine(args.model, Path(args.model_dir), args.device)
        result = engine.separate(
            input_path=Path(args.input),
            output_dir=Path(args.output_dir),
            mode=args.mode,
            stems=stems,
            fmt=args.format,
            quality=args.quality,
        )
        try:
            from importlib.metadata import version

            engine_version = version("demucs")
        except Exception:  # noqa: BLE001 - metadata is optional
            engine_version = "unknown"
        emit(
            {
                "type": "result",
                "engine": "demucs",
                "engine_version": engine_version,
                "model": args.model,
                "model_label": engine.spec["label"],
                "device": engine.device,
                "device_name": engine.device_name,
                "stems": result,
            }
        )
        return 0
    except KeyboardInterrupt:
        emit({"type": "cancelled", "message": "Separation cancelled."})
        return 130
    except BaseException as error:  # noqa: BLE001 - every failure must reach the service
        log(traceback.format_exc())
        emit({"type": "error", "message": str(error) or type(error).__name__})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
