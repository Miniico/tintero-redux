"""Prepare and authorize an exact Git change from the local Empresa UI."""
import hashlib
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path

from serve.local_workspace import EXT, allowed, reparse, root

LOCK = threading.RLock()
PENDING = {}
MAX_PATCH = 120000
TIMEOUT = 600


def git(repo, *args, timeout=30, environment=None):
    executable = shutil.which("git.exe") or shutil.which("git")
    if not executable:
        raise ValueError("Git no está disponible en este ordenador")
    try:
        result = subprocess.run([executable, "-C", str(repo), *args], capture_output=True,
                                env={**(os.environ if environment is None else environment), "GIT_TERMINAL_PROMPT": "0"},
                                timeout=timeout, shell=False)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Git excedió el tiempo de espera. Comprueba el estado antes de reintentar.") from exc
    if result.returncode:
        detail = (result.stderr or result.stdout).decode("utf-8", "replace").strip()
        raise ValueError(detail[:2000] or f"Git devolvió el código {result.returncode}")
    return result.stdout.decode("utf-8", "replace")


def repo_root(project):
    repo = root(project)
    top = Path(git(repo, "rev-parse", "--show-toplevel").strip()).resolve()
    if top != repo:
        raise ValueError("Autoriza la carpeta raíz exacta del repositorio para preparar commits")
    return repo


def file_allowed(repo, path):
    relative = Path(path)
    if relative.is_absolute() or relative.drive or any(
        part == ".." or not allowed(part) for part in relative.parts
    ) or relative.suffix.lower() not in EXT:
        return False
    current = repo
    for part in relative.parts:
        current = current / part
        if current.exists() and reparse(current):
            return False
    return not current.exists() or current.is_file()


def github_destination(raw):
    match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)"
                         r"([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)", raw)
    return match.group(1).removesuffix(".git") if match else None


def status(project):
    repo = repo_root(project)
    branch = git(repo, "branch", "--show-current").strip()
    if not branch:
        raise ValueError("Selecciona una rama antes de preparar el commit")
    head = git(repo, "rev-parse", "HEAD").strip()
    git_dir = Path(git(repo, "rev-parse", "--absolute-git-dir").strip())
    if any((git_dir / entry).exists() for entry in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply")):
        raise ValueError("Termina la operación Git en curso antes de preparar un commit")
    try:
        urls = git(repo, "remote", "get-url", "--push", "--all", "origin").splitlines()
    except ValueError:
        urls = []
    destination = github_destination(urls[0]) if len(urls) == 1 else None
    records = git(repo, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all").split("\0")
    files, omitted, staged = [], 0, False
    for record in filter(None, records):
        state, path = record[:2], record[3:]
        if state[0] not in (" ", "?"):
            staged = True
        if state in (" M", " D", "??") and file_allowed(repo, path):
            files.append({"path": path, "state": state.strip()})
        else:
            omitted += 1
    upstream = None
    if destination:
        try:
            upstream = git(repo, "rev-parse", "--verify", f"refs/remotes/origin/{branch}").strip()
        except ValueError:
            pass
    ahead = int(git(repo, "rev-list", "--count", f"{upstream}..{head}")) if upstream else None
    return repo, {"project": project, "branch": branch, "head": head, "github": destination,
                  "push_url": urls[0] if destination else None, "ahead": ahead, "upstream": upstream,
                  "files": files, "omitted": omitted, "staged": staged}


def snapshot(project, paths, message):
    repo, info = status(project)
    if info["staged"]:
        raise ValueError("Hay cambios ya preparados en Git. Gestiónalos antes de aprobar cambios desde Empresa.")
    if not isinstance(paths, list) or not 1 <= len(paths) <= 50 or any(not isinstance(p, str) for p in paths):
        raise ValueError("Selecciona entre uno y 50 archivos")
    candidates = {entry["path"]: entry["state"] for entry in info["files"]}
    if len(set(paths)) != len(paths) or any(p not in candidates for p in paths):
        raise ValueError("La selección cambió. Vuelve a preparar el commit.")
    if not isinstance(message, str) or not message.strip() or len(message) > 400:
        raise ValueError("Escribe un mensaje de commit de hasta 400 caracteres")
    tracked = [path for path in paths if candidates[path] != "??"]
    # Literal pathspecs are necessary for filenames that contain wildcard characters.
    patch = git(repo, "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", *tracked) if tracked else ""
    for path in (path for path in paths if candidates[path] == "??"):
        file = repo / path
        if file.stat().st_size > MAX_PATCH:
            raise ValueError("Uno de los archivos nuevos es demasiado grande para la vista de aprobación")
        try:
            text = file.read_bytes().decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ValueError("La aprobación admite archivos de texto UTF-8") from exc
        patch += "\nArchivo nuevo: " + path + "\n" + "\n".join("+" + line for line in text.split("\n"))
    if not patch.strip() or len(patch) > MAX_PATCH or re.search(r"(?m)^(Binary files .* differ|GIT binary patch)$", patch):
        raise ValueError("Selecciona un conjunto más pequeño de cambios de texto")
    digest = hashlib.sha256(patch.encode("utf-8")).hexdigest()
    return repo, {**info, "paths": paths, "message": message.strip(), "patch": patch, "digest": digest}


def operation(action, body):
    project = body.get("project")
    if not isinstance(project, str):
        raise ValueError("Selecciona un proyecto local")
    if action == "status":
        return status(project)[1]
    with LOCK:
        current = time.monotonic()
        for token in list(PENDING):
            if PENDING[token][0] < current:
                del PENDING[token]
        if action in ("preview", "preview_push"):
            if action == "preview":
                _, proposed = snapshot(project, body.get("paths"), body.get("message"))
            else:
                repo, proposed = status(project)
                if not proposed["push_url"]:
                    raise ValueError("No hay un destino origin único en GitHub")
                upstream = proposed["upstream"]
                commit_range = f"{upstream}..{proposed['head']}" if upstream else proposed["head"]
                proposed["commits"] = git(repo, "log", "-20", "--format=%h %s", commit_range)
                if not proposed["commits"].strip():
                    raise ValueError("No hay commits locales pendientes según la referencia de origin")
                proposed["push_only"] = True
            token = secrets.token_urlsafe(32)
            PENDING[token] = (current + TIMEOUT, proposed)
            if len(PENDING) > 64:
                del PENDING[next(iter(PENDING))]
            return {**proposed, "approval": token}
        if action != "approve":
            raise ValueError("Operación de Git desconocida")
        token = body.get("approval")
        preview = PENDING.pop(token, None) if isinstance(token, str) else None
        if not preview or preview[1]["project"] != project:
            raise ValueError("La autorización caducó. Prepara una vista previa nueva.")
        expected = preview[1]
        if expected.get("push_only"):
            repo, actual = status(project)
            if body.get("push") is not True:
                raise ValueError("Autoriza explícitamente el push")
            if any(expected[k] != actual[k] for k in ("head", "branch", "push_url", "upstream")):
                raise ValueError("Cambió la rama, el remoto o el commit. Revisa una vista previa nueva.")
            git(repo, "push", actual["push_url"], f"{actual['head']}:refs/heads/{actual['branch']}", timeout=120)
            return {"commit": actual["head"], "branch": actual["branch"], "github": actual["github"], "pushed": True}
        repo, actual = snapshot(project, expected["paths"], expected["message"])
        if any(expected[k] != actual[k] for k in ("head", "branch", "push_url", "upstream", "digest")):
            raise ValueError("Cambió la rama, el remoto o el diff. Revisa una vista previa nueva.")
        push = body.get("push") is True
        if push and not actual["github"]:
            raise ValueError("No hay un destino origin único en GitHub")
        paths = actual["paths"]
        git(repo, "--literal-pathspecs", "add", "-A", "--", *paths)
        try:
            staged = git(repo, "diff", "--cached", "--name-only", "-z").split("\0")
            if set(filter(None, staged)) != set(paths):
                raise ValueError("Cambió la selección del índice de Git. Vuelve a preparar la vista previa.")
            git(repo, "commit", "-m", actual["message"], timeout=120)
        except ValueError:
            git(repo, "--literal-pathspecs", "reset", "-q", "HEAD", "--", *paths)
            raise
        commit = git(repo, "rev-parse", "HEAD").strip()
        pushed, push_error = False, None
        if push:
            try:
                git(repo, "push", actual["push_url"], f"{commit}:refs/heads/{actual['branch']}", timeout=120)
                pushed = True
            except ValueError as exc:
                push_error = str(exc)
        return {"commit": commit, "branch": actual["branch"], "github": actual["github"],
                "pushed": pushed, "push_error": push_error}
