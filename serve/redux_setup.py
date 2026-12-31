"""Install the Python dependencies for a fresh Redux environment."""

import subprocess
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    # Older Redux releases check requirements-redux.txt for new dependencies.
    # These are already required by the Tintero service on running installations.
    subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                    "--index-url", "https://pypi.org/simple", "-r", str(root / "requirements-redux.txt"),
                    "Jinja2>=3.1,<4", "jsonschema>=4.18,<5", "psutil>=5.9"], cwd=root, check=True)
    from serve import server  # verify that a fresh Python environment can load the service

    print(f"Tintero Python runtime ready: {server.MAYA_VERSION}")


if __name__ == "__main__":
    main()
