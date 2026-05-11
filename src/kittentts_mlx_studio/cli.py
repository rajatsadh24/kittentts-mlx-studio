"""Command-line entrypoint for the local studio server."""

from __future__ import annotations

import argparse
import webbrowser
from pathlib import Path

import uvicorn

from .api import create_app


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run KittenTTS MLX Studio.")
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind.")
    parser.add_argument("--port", type=int, default=8765, help="Port to bind.")
    parser.add_argument(
        "--output-dir",
        default="outputs",
        help="Directory for generated audio files.",
    )
    parser.add_argument(
        "--open",
        action="store_true",
        help="Open the studio in the default browser.",
    )
    return parser


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    app = create_app(output_dir=Path(args.output_dir))
    url = f"http://{args.host}:{args.port}"
    if args.open:
        webbrowser.open(url)
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
