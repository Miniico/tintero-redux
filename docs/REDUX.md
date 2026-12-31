# Ejecutar Tintero Redux

Redux parte de Tintero v0.4.1. Usa un motor y unos pesos configurados localmente. Consulta la [guía original de Qwen4](qwen4/README.md) para elegir un perfil y preparar el motor para tu equipo.

1. Crea un entorno virtual con Python 3.10 o posterior e instala `requirements-redux.txt`.
2. Prepara un perfil del motor en `redux.local.json` a partir de los [perfiles de Tintero](PRESETS.md). Ajusta el ejecutable, el directorio de trabajo y las rutas a los pesos a tu instalación.
3. Ejecuta `python redux.py --offline` desde la raíz con el entorno virtual activo y abre `http://127.0.0.1:8085/#company`. La API está en `http://127.0.0.1:8085/v1`.

El launcher de escritorio para Windows está en `desktop/TinteroWindow.cs`. Usa un entorno `.venv` en la raíz y WebView2 x64. Para compilarlo, coloca `Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.WinForms.dll` y `WebView2Loader.dll` en `desktop` desde el [SDK oficial](https://www.nuget.org/packages/Microsoft.Web.WebView2), y ejecuta `powershell -File desktop/build.ps1`. Requiere el runtime de WebView2 de Microsoft.

Para activar servidores MCP, prepara tu configuración local y pásala explícitamente con `--mcp-config`. La URL local sigue escuchando en el propio equipo. El modo `--offline` no carga esa configuración y desactiva la comprobación de actualizaciones.

## Créditos

- Motor y proyecto de origen de [Sergio, GodGMN en GitHub](https://github.com/GodGMN), [@SergioGMN en X](https://x.com/SergioGMN), y los [colaboradores de Tintero](https://github.com/GodGMN/tintero/graphs/contributors). [Licencia original](../LICENSE).
- Mobiliario de [Pixel Office de 2dPig](https://2dpig.itch.io/pixel-office), personajes de [MetroCity de JIK-A-4](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack) y ordenadores de [Pixor](https://pixor.art/library/office/computer/), publicados bajo [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
