#!/usr/bin/env python3
"""Start the Redux interface and the configured local Tintero engine."""

import argparse
import os
from pathlib import Path
from uuid import uuid4

import tintero


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("redux.local.json"))
    parser.add_argument("--mcp-config", type=Path)
    parser.add_argument("--port", type=int, default=8085, help="loopback API port (default: 8085)")
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    if not args.config.is_file():
        parser.error(f"Configura primero el motor de Tintero en {args.config}.")

    command = ["--config", str(args.config), "--host", "127.0.0.1", "--port", str(args.port)]
    installation = Path(__file__).with_name("redux.local.id")
    try:
        with installation.open("x", encoding="ascii") as stream:
            stream.write(uuid4().hex)
    except FileExistsError:
        pass
    os.environ["TINTERO_REDUX_INSTALLATION"] = installation.read_text(encoding="ascii").strip()
    if args.offline:
        os.environ["TINTERO_OFFLINE"] = "1"
        os.environ["TINTERO_UPDATE_CHECK"] = "0"
    elif args.mcp_config:
        command.extend(["--mcp-config", str(args.mcp_config)])
    return tintero._main(command)


if __name__ == "__main__":
    raise SystemExit(main())
