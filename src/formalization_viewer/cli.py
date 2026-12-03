import argparse
import json
from pathlib import Path

from .explorer_index import open_index
from .manifest import load_library
from .server import serve


def main():
    parser = argparse.ArgumentParser(prog="formalization-viewer")
    parser.add_argument("repository", help="Local Git checkout of a formalization library")
    parser.add_argument("--port", type=int, default=3401)
    parser.add_argument("--index", type=Path, help="ZIP containing the Lean index for this checkout")
    parser.add_argument("--check", action="store_true", help="Validate the committed edition without opening a server")
    args = parser.parse_args()
    try:
        edition = load_library(args.repository)
        if args.check:
            with open_index(edition, args.index) as index:
                summary = edition.summary()
                if index:
                    summary["indexed_declarations"] = len(index.names)
                print(json.dumps(summary, ensure_ascii=False, indent=2))
        else:
            serve(edition, port=args.port, index_archive=args.index)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    return 0
