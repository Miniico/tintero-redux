# Run Tintero Redux

Redux is based on Tintero v0.4.1 and uses a locally configured inference engine and model. See the [original Qwen4 guide](https://github.com/GodGMN/tintero/blob/v0.4.1/docs/qwen4/README.md) for available engines and profiles.

## Windows x64

Download Setup or the portable ZIP from [GitHub Releases](https://github.com/Miniico/tintero-redux/releases). Both require Python 3.10+ and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Bring a compatible Tintero engine and a model configuration. Neither package contains model weights.

- **Setup.** Installs for the current Windows user, sets up a Python environment using PyPI, and creates a desktop shortcut. It can copy an existing Tintero engine profile.
- **Portable ZIP.** Extract the archive. From the extracted directory, run `py -3 -m venv .venv` and `.venv\Scripts\python.exe -m pip install -r requirements-redux.txt`. Add your profile as `redux.local.json`, with the engine working directory and model paths pointing to your existing installation, and open `desktop/TinteroRedux.exe`.
- **CLI.** Run `python redux.py --offline` from the directory with your virtual environment active and open `http://127.0.0.1:8085/#company`. The API endpoint is `http://127.0.0.1:8085/v1`.

For MCP, provide a local configuration via `--mcp-config`. Offline mode skips that configuration and disables update checks.

## Credits

- Original engine and project by [Sergio, GodGMN on GitHub](https://github.com/GodGMN), [@SergioGMN on X](https://x.com/SergioGMN), and the [Tintero contributors](https://github.com/GodGMN/tintero/graphs/contributors). [Original license](../LICENSE).
- Office furniture from [Pixel Office by 2dPig](https://2dpig.itch.io/pixel-office), characters from [MetroCity by JIK-A-4](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack), and computers from [Pixor](https://pixor.art/library/office/computer/), released under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
