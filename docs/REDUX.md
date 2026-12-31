# Run Tintero Redux

Redux is based on Tintero v0.4.1 and uses a locally configured inference engine and model. See the [original Qwen4 guide](https://github.com/GodGMN/tintero/blob/v0.4.1/docs/qwen4/README.md) for available engines and profiles.

## Windows x64

Download Setup or the portable ZIP from [GitHub Releases](https://github.com/Miniico/tintero-redux/releases). Both require Python 3.10+ and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Bring a compatible Tintero engine and a model configuration. Neither package contains model weights.

- **Setup.** Installs for the current Windows user, sets up a Python environment using PyPI, and creates a desktop shortcut.
- **Portable ZIP.** Extract the archive. From the extracted directory, run `py -3 -m venv .venv` and `.venv\Scripts\python.exe -B -m serve.redux_setup`, then open `desktop/TinteroRedux.exe`.
- **CLI.** Run `python redux.py --offline` from the directory with your virtual environment active and open `http://127.0.0.1:8085/#company`. The API endpoint is `http://127.0.0.1:8085/v1`.

On first launch, Redux looks for configured Tintero installations in common folders and through Tintero shortcuts. If yours is elsewhere, select its installation folder or JSON profile. The wizard checks for the executable and all parts of the local GGUF before offering a profile. It also checks the vision executable and projector when the profile uses images. Redux saves a separate `redux.local.json` that points to your current engine and model files. The original profile and model files stay in place. If you already have `redux.local.json`, Redux uses it directly.

After installing dependencies and configuring a local engine and model, launch `desktop/TinteroRedux.exe --offline` to use the desktop app without integrations or update checks. For MCP in an online CLI session, provide a local configuration with `--mcp-config`.

## Updating Redux

Open Settings in the Windows desktop app and choose **Check for Redux updates**. Download the stable release from GitHub and confirm **Install and restart** after the download has been verified against GitHub's SHA-256 digest.

The update replaces the packaged application files and keeps the existing model, engine profile, project registry, memory, imported chats and WebView2 profile in place. If the new service cannot start, Redux restores the previous application files. A release that requires a different Tintero engine or Python dependencies needs a compatible runtime before the in-app install can continue.

## Credits

- Original engine and project by [Sergio, GodGMN on GitHub](https://github.com/GodGMN), [@SergioGMN on X](https://x.com/SergioGMN), and the [Tintero contributors](https://github.com/GodGMN/tintero/graphs/contributors). [Original license](../LICENSE).
- Office furniture from [Pixel Office by 2dPig](https://2dpig.itch.io/pixel-office), characters from [MetroCity by JIK-A-4](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack), and computers from [Pixor](https://pixor.art/library/office/computer/), released under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
