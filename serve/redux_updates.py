"""Windows release updates for Redux. The worker also runs as a standalone script."""
import argparse
import contextlib
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
import urllib.request
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit
import zipfile

REPOSITORY = "Miniico/tintero-redux"
GITHUB = f"https://github.com/{REPOSITORY}"
RELEASE_API = f"https://api.github.com/repos/{REPOSITORY}/releases/latest"
STATE = ".redux-update"
MARKER = "REDUX_RELEASE"
VERSION = re.compile(r"(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})")
PAYLOAD_LIMIT = 64 * 1024 * 1024
EXTRACT_LIMIT = 160 * 1024 * 1024
ROOT_FILES = {"redux.py", "tintero.py", "VERSION", "README.md", "requirements-redux.txt", MARKER}
DESKTOP_FILES = {
    "TinteroRedux.exe", "TinteroRedux.ico", "TinteroWindow.cs", "build.ps1",
    "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll",
    "WebView2-LICENSE.txt", "WebView2-NOTICE.txt",
}
REQUIRED = {MARKER, "VERSION", "serve/server.py", "serve/redux_updates.py", "serve/web/index.html",
            "desktop/TinteroRedux.exe", "requirements-redux.txt"}
ARCHIVE_HOSTS = {"github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}
COMPONENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*[A-Za-z0-9_-]|[A-Za-z0-9_]")
DEVICE = re.compile(r"(?i)(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?")


def version_tuple(text):
    match = VERSION.fullmatch(text or "")
    return tuple(map(int, match.groups())) if match else None


def installed_version(root):
    marker = root / MARKER
    if marker.is_file():
        value = marker.read_text(encoding="utf-8-sig").strip()
        if not version_tuple(value):
            raise ValueError("El archivo de versión de Redux no es válido.")
        return value
    # The first portable package and the original local Redux install predate the marker.
    return "0.1.0" if (root / "desktop/TinteroRedux.exe").is_file() else None


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as target:
        temporary = Path(target.name)
        try:
            target.write(data)
            target.flush()
            os.fsync(target.fileno())
        except BaseException:
            target.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def record(path, value):
    atomic_write(path, json.dumps(value, ensure_ascii=False).encode("utf-8"))


def read_record(path):
    return json.loads(path.read_text(encoding="utf-8"))


def permitted(name):
    parts = PurePosixPath(name).parts
    if len(parts) == 1:
        return name in ROOT_FILES or bool(re.fullmatch(r"LICENSE(?:\.[A-Za-z0-9.-]+)?", name))
    if len(parts) == 2:
        directory, file = parts
        if directory == "serve":
            return file.endswith((".py", ".jinja")) or file == "chat_golden.json"
        if directory == "desktop":
            return file in DESKTOP_FILES
        if directory == "tools":
            return file in {"gguf_reader.py", "maya_names.py", "strata_tokenizer.py"}
        return name == "docs/REDUX.md"
    if len(parts) == 3 and parts[:2] == ("serve", "web"):
        file = parts[2]
        # These include the imported Strata/Codex conversations and can contain private project data.
        return not file.startswith(("project-", "activity-")) and file.endswith((".js", ".css", ".png", ".html"))
    return False


def checked_destination(root, name):
    if not permitted(name):
        raise ValueError("El paquete intenta cambiar una ruta reservada a datos locales.")
    target = root
    for part in PurePosixPath(name).parts:
        target /= part
        try:
            info = target.lstat()
        except FileNotFoundError:
            continue
        if target.is_symlink() or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ValueError(f"No se puede actualizar una ruta redirigida: {name}")
    return target


def digest_file(path, maximum=PAYLOAD_LIMIT):
    digest, size = hashlib.sha256(), 0
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            size += len(chunk)
            if size > maximum:
                raise ValueError("El archivo de actualización supera el tamaño permitido.")
            digest.update(chunk)
    return digest.hexdigest(), size


def read_payload(root, archive, release):
    if digest_file(archive) != (release["digest"], release["size"]):
        raise ValueError("El ZIP no coincide con el SHA-256 y tamaño publicados por GitHub.")
    files, seen, size = {}, set(), 0
    with zipfile.ZipFile(archive) as payload:
        if len(payload.infolist()) > 3000:
            raise ValueError("El ZIP contiene demasiadas entradas.")
        for info in payload.infolist():
            path = info.filename.removesuffix("/")
            parts = path.split("/")
            if (not all(COMPONENT.fullmatch(part) and not DEVICE.fullmatch(part) for part in parts)
                    or path.casefold() in seen or stat.S_ISLNK(info.external_attr >> 16)):
                raise ValueError("El ZIP contiene una ruta no segura o duplicada.")
            seen.add(path.casefold())
            size += info.file_size
            if size > EXTRACT_LIMIT:
                raise ValueError("El ZIP descomprimido supera el tamaño permitido.")
            if info.is_dir() or not permitted(path):
                continue
            checked_destination(root, path)
            data = payload.read(info)
            if path.endswith(".py"):
                compile(data, path, "exec")
            files[path] = data
    if not REQUIRED <= files.keys() or files[MARKER].decode("utf-8-sig").strip() != release["version"]:
        raise ValueError("El ZIP no incluye la aplicación completa o no coincide con la etiqueta de Redux.")
    engine_version = checked_destination(root, "VERSION")
    if not engine_version.is_file() or engine_version.read_bytes().strip() != files["VERSION"].strip():
        raise ValueError("Esta release requiere otro motor de Tintero. Prepara un runtime compatible antes de actualizar.")
    old_requirements = checked_destination(root, "requirements-redux.txt")
    if not old_requirements.is_file() or old_requirements.read_bytes().splitlines() != files["requirements-redux.txt"].splitlines():
        raise ValueError("Esta release cambia las dependencias de Python. Requiere preparar un entorno compatible antes de actualizar.")
    return files


class GitHubRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if (target.scheme != "https" or target.hostname not in ARCHIVE_HOSTS
                or target.username or target.password or target.port not in (None, 443)):
            raise ValueError("GitHub ha redirigido la descarga a un destino no permitido.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, accept):
    request = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "Tintero-Redux-Update"})
    return urllib.request.build_opener(GitHubRedirect()).open(request, timeout=15)


def release_info(value):
    if not isinstance(value, dict):
        raise ValueError("GitHub no devolvió los datos de una release.")
    tag = value.get("tag_name", "")
    if not isinstance(tag, str):
        raise ValueError("La etiqueta de GitHub no es válida.")
    version = tag.removeprefix("redux-v")
    if value.get("draft") or value.get("prerelease") or not tag.startswith("redux-v") or not version_tuple(version):
        raise ValueError("La última release de GitHub no es una versión estable de Tintero Redux.")
    name = f"Tintero-Redux-{version}-Windows-x64.zip"
    url = f"{GITHUB}/releases/download/{tag}/{name}"
    assets = [asset for asset in value.get("assets", []) if isinstance(asset, dict) and asset.get("name") == name]
    asset = assets[0] if len(assets) == 1 else {}
    digest = asset.get("digest") or ""
    size = asset.get("size")
    valid = (asset.get("state") == "uploaded" and asset.get("browser_download_url") == url
             and re.fullmatch(r"sha256:[0-9a-f]{64}", digest) and type(size) is int and 0 < size <= PAYLOAD_LIMIT)
    return {"version": version, "url": f"{GITHUB}/releases/tag/{tag}", "archive": url if valid else None,
            "digest": digest[7:] if valid else None, "size": size if valid else None}


def windows_process(pid):
    if os.name != "nt" or type(pid) is not int or not 1 <= pid <= 0xFFFFFFFF:
        raise ValueError("Se necesita un proceso válido de la aplicación de Windows.")
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    handle = kernel.OpenProcess(0x00101000, False, pid)  # SYNCHRONIZE | QUERY_LIMITED_INFORMATION
    if not handle and ctypes.get_last_error() != 87:
        raise ctypes.WinError(ctypes.get_last_error())
    return kernel, handle


def is_desktop(root, pid):
    kernel, handle = windows_process(pid)
    if not handle:
        return False
    try:
        from ctypes import wintypes
        name = ctypes.create_unicode_buffer(32768)
        length = wintypes.DWORD(len(name))
        return bool(kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(length))
                    and Path(name.value).resolve() == (root / "desktop/TinteroRedux.exe").resolve())
    finally:
        kernel.CloseHandle(handle)


def wait_process(pid):
    kernel, handle = windows_process(pid)
    if handle:
        try:
            if kernel.WaitForSingleObject(handle, 90000) != 0:
                raise ValueError("Tintero Redux no terminó de cerrar en el tiempo previsto.")
        finally:
            kernel.CloseHandle(handle)


def workspace_root(root):
    root = root.resolve()
    if not (root / "desktop/TinteroRedux.exe").is_file():
        raise ValueError("No se encontró el lanzador de escritorio de Redux.")
    state = root / STATE
    if state.exists() and (state.is_symlink() or getattr(state.lstat(), "st_file_attributes", 0) & 0x400):
        raise ValueError("La carpeta de actualización no puede ser un enlace.")
    state.mkdir(exist_ok=True)
    return state


class ReduxUpdates:
    def __init__(self, root):
        self.root = root
        self.latest = None
        self.error = None
        try:
            self.current = installed_version(root)
        except (OSError, ValueError) as error:
            self.error = str(error)
            self.current = None
        self.checked = 0.0
        self.phase = "idle"
        self.job = None
        self.lock = threading.RLock()

    @property
    def enabled(self):
        return bool(self.current and os.name == "nt" and not (self.root / ".git").exists()
                    and os.environ.get("TINTERO_OFFLINE") != "1"
                    and os.environ.get("TINTERO_UPDATE_CHECK", "1") != "0")

    def info(self):
        with self.lock:
            last = self.root / STATE / "last.json"
            newer = bool(self.latest and version_tuple(self.latest["version"]) > version_tuple(self.current)) if self.current else False
            try:
                previous = read_record(last) if last.is_file() else None
            except (OSError, ValueError):
                previous = None
            return {"current": self.current, "enabled": self.enabled, "latest": self.latest, "newer": newer,
                    "phase": self.phase, "error": self.error, "last": previous}

    def check(self, force=False):
        with self.lock:
            if self.enabled and (force or time.monotonic() - self.checked >= 3600 or not self.checked):
                try:
                    with fetch(RELEASE_API, "application/vnd.github+json") as response:
                        self.latest = release_info(json.loads(response.read(512 * 1024)))
                    self.error = None
                except (OSError, ValueError, TypeError) as error:
                    self.error = f"No se pudo consultar la release de Redux: {error}"
                self.checked = time.monotonic()
            return self.info()

    def download(self):
        with self.lock:
            if not self.enabled or self.phase in ("downloading", "ready", "installing"):
                return self.info()
            if not self.info()["newer"] or not self.latest["archive"]:
                raise ValueError("No hay una actualización verificable. Comprueba las releases de Redux.")
            state = workspace_root(self.root)
            if (state / "pending.json").exists():
                raise ValueError("Hay una actualización anterior pendiente de recuperar.")
            import uuid
            self.job = state / uuid.uuid4().hex
            self.job.mkdir()
            self.phase, self.error = "downloading", None
            threading.Thread(target=self._download, args=(self.job, dict(self.latest)), daemon=True).start()
            return self.info()

    def _download(self, job, release):
        archive = job / "release.zip"
        try:
            if shutil.disk_usage(job).free < EXTRACT_LIMIT + 2 * release["size"]:
                raise ValueError("No hay espacio suficiente para la descarga y la copia de seguridad.")
            copied = 0
            with fetch(release["archive"], "application/octet-stream") as response, archive.open("wb") as target:
                while chunk := response.read(1024 * 1024):
                    copied += len(chunk)
                    if copied > release["size"]:
                        raise ValueError("El servidor entregó más bytes de los esperados.")
                    target.write(chunk)
            read_payload(self.root, archive, release)
            record(job / "release.json", release)
            with self.lock:
                self.phase = "ready"
        except (OSError, ValueError, SyntaxError, zipfile.BadZipFile) as error:
            archive.unlink(missing_ok=True)
            with self.lock:
                self.phase, self.error = "failed", str(error)

    def apply(self, desktop_pid):
        with self.lock:
            if self.phase != "ready" or not self.job or not is_desktop(self.root, desktop_pid):
                raise ValueError("Abre Tintero Redux en su aplicación de escritorio para instalar la descarga.")
            state = workspace_root(self.root)
            pending = state / "pending.json"
            if pending.exists():
                raise ValueError("Ya hay una actualización pendiente.")
            worker = state / "worker.py"
            try:
                atomic_write(worker, Path(__file__).read_bytes())
                record(pending, {"job": self.job.name, "desktop": desktop_pid, "server": os.getpid()})
                subprocess.Popen([sys.executable, "-B", str(worker), "--apply", str(self.root)],
                                 cwd=self.root, creationflags=0x08000000 | 0x00000200,
                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError:
                pending.unlink(missing_ok=True)
                raise
            self.phase = "installing"


@contextlib.contextmanager
def worker_lock(path):
    import msvcrt
    with path.open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def backup(root, job, files):
    originals = {}
    for name in files:
        target = checked_destination(root, name)
        originals[name] = target.is_file()
        if originals[name]:
            atomic_write(job / "backup" / name, target.read_bytes())
        elif target.exists():
            raise ValueError(f"Hay una carpeta donde la release espera un archivo: {name}")
    record(job / "journal.json", originals)


def restore(root, job):
    journal = job / "journal.json"
    if not journal.is_file():
        return
    for name, existed in read_record(journal).items():
        target = checked_destination(root, name)
        if existed:
            atomic_write(target, (job / "backup" / name).read_bytes())
        else:
            target.unlink(missing_ok=True)


def backend_command(root):
    python = str(root / ".venv/Scripts/python.exe")
    legacy = (root / "launch-integrations.py").is_file() and (root / "coding-vision.json").is_file()
    return [python, "-B", "launch-integrations.py", "--vision"] if legacy else [python, "-B", "redux.py"]


def health():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8085/health", timeout=1.5) as response:
            return json.loads(response.read(65536))
    except (OSError, ValueError):
        return {}


def start_backend(root, log):
    child_env = {key: value for key, value in os.environ.items()
                 if key not in ("TINTERO_GITHUB_BEARER", "TINTERO_CLOUDFLARE_BEARER")}
    with log.open("ab") as output:
        return subprocess.Popen(backend_command(root), cwd=root, env=child_env, creationflags=0x08000000,
                                stdin=subprocess.DEVNULL, stdout=output, stderr=output)


def wait_ready(process, expected):
    for _ in range(240):
        if process.poll() is not None:
            break
        state = health()
        if state.get("ready") and state.get("redux_version") == expected:
            return
        time.sleep(1)
    raise ValueError("El modelo no volvió a estar disponible con la versión esperada.")


def stop_backend(process):
    if process and process.poll() is None:
        subprocess.run(["taskkill.exe", "/T", "/F", "/PID", str(process.pid)], check=False, timeout=20,
                       creationflags=0x08000000, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        process.wait(timeout=20)


def update_worker(root, recover, caller=None):
    state = workspace_root(root)
    pending = state / "pending.json"
    with worker_lock(state / "worker.lock") as owned:
        if not owned or not pending.is_file():
            return
        transaction = read_record(pending)
        if not re.fullmatch(r"[a-f0-9]{32}", transaction["job"]):
            raise ValueError("Identificador de actualización no válido.")
        job = state / transaction["job"]
        log = job / "startup.log"
        process = None
        if caller:
            wait_process(caller)
        try:
            wait_process(transaction["desktop"])
            wait_process(transaction["server"])
        except (OSError, ValueError) as error:
            # The old process might still be using these files. Never restore over a live service.
            record(state / "last.json", {"phase": "pending", "error": str(error)})
            return
        release = read_record(job / "release.json")
        version = release["version"]
        live = health()
        try:
            if recover and live.get("ready") and live.get("redux_version") == version:
                record(state / "last.json", {"phase": "installed", "version": version})
            elif live:
                record(state / "last.json", {"phase": "pending", "error": "Otro servicio está usando el puerto de Redux."})
                return
            elif recover:
                restore(root, job)
                record(state / "last.json", {"phase": "restored", "version": installed_version(root)})
            else:
                files = read_payload(root, job / "release.zip", release)
                backup(root, job, files)
                for name, data in files.items():
                    atomic_write(checked_destination(root, name), data)
                process = start_backend(root, log)
                wait_ready(process, version)
                record(state / "last.json", {"phase": "installed", "version": version})
        except (OSError, ValueError, SyntaxError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
            stop_backend(process)
            restore(root, job)
            record(state / "last.json", {"phase": "restored", "version": installed_version(root), "error": str(error)})
        pending.unlink()
        subprocess.Popen([str(root / "desktop/TinteroRedux.exe")], cwd=root / "desktop")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--apply", action="store_true")
    actions.add_argument("--recover", action="store_true")
    parser.add_argument("root", type=Path)
    parser.add_argument("caller", type=int, nargs="?")
    args = parser.parse_args()
    update_worker(args.root.resolve(), args.recover, args.caller)
