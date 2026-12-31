"""Editable copies for Empresa and a local, human-controlled approval inbox."""
import ast
import contextlib
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import tempfile
import time
import tomllib
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath

from serve import company_git, company_functional, company_overlap, local_workspace

DIRECTORY = Path(__file__).resolve().parents[1] / "company-data" / "workspaces"
INDEX_LOCK = threading.RLock()
SPACE_LOCKS = {}
PROJECT_LOCKS = {}
ACTIVE = {}
ACTIVE_BATCHES = {}
TICKETS = {}
LIMIT = 64 * 1024
MAX_FILES = 32


def workspace_lock(key):
    with INDEX_LOCK:
        return SPACE_LOCKS.setdefault(key, threading.RLock())


def project_lock(source):
    with INDEX_LOCK:
        return PROJECT_LOCKS.setdefault(source, threading.RLock())


def batch(run_id, active, source=None):
    with INDEX_LOCK:
        if active:
            ACTIVE_BATCHES[run_id] = source
        else:
            ACTIVE_BATCHES.pop(run_id, None)


def reviews_path():
    return DIRECTORY.parent / "reviews"


def directory(key):
    if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{32}", key):
        raise ValueError("Espacio de trabajo desconocido.")
    base = DIRECTORY.resolve()
    target = base / key
    if target.exists() and (local_workspace.reparse(target) or target.resolve() != target):
        raise ValueError("La ruta del espacio cambió.")
    return target


def git(repo, *args, timeout=30, network=False, identity=None):
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
    options = ["-c", "core.hooksPath=" + os.devnull, "-c", "core.fsmonitor=false",
               "-c", "core.symlinks=false", "-c", "core.autocrlf=false"]
    if not network:
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        options.extend(["-c", "init.templateDir=", "-c", "protocol.allow=never", "-c", "protocol.file.allow=always"])
    if identity:
        options.extend(["-c", "user.name=" + identity[0], "-c", "user.email=" + identity[1]])
    return company_git.git(repo, *options, *args, timeout=timeout, environment=env)


def project_base(project):
    repo = company_git.repo_root(project)
    branch = git(repo, "branch", "--show-current").strip()
    if not branch:
        raise ValueError("Selecciona una rama en el repositorio para preparar cambios.")
    head = git(repo, "rev-parse", "HEAD").strip()
    return {"project": project, "source": str(repo), "baseBranch": branch, "base": head}


def load(key):
    folder = directory(key)
    file = folder / "space.json"
    if not file.is_file() or local_workspace.reparse(file):
        raise ValueError("No se encontró el espacio de trabajo.")
    meta = json.loads(file.read_text(encoding="utf-8"))
    if meta["id"] != key:
        raise ValueError("La identidad del espacio cambió.")
    return meta


def save(meta):
    folder = directory(meta["id"])
    temporary = folder / "space.tmp"
    temporary.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, folder / "space.json")


def checkout(meta):
    repo = directory(meta["id"]) / "repo"
    if not repo.is_dir() or local_workspace.reparse(repo) or local_workspace.reparse(repo / ".git"):
        raise ValueError("La copia Git del espacio ya no está disponible.")
    return repo


def prepare(base, run, task, employee, title, *, revision=None):
    key = hashlib.sha256((run + "/" + task).encode()).hexdigest()[:32]
    with workspace_lock(key):
        folder = directory(key)
        if (folder / "space.json").is_file():
            return load(key)
        original = company_git.repo_root(base["project"])
        if str(original) != base["source"]:
            raise ValueError("Cambió la carpeta autorizada del proyecto.")
        folder.mkdir(parents=True, exist_ok=True)
        clone = folder / "repo"
        branch = "empresa/" + employee + "-" + key[:12]
        if not clone.exists():
            with tempfile.TemporaryDirectory(prefix="cloning-", dir=folder) as pending:
                staged = Path(pending) / "repo"
                git(folder, "clone", "--local", "--no-hardlinks", "--no-checkout", "--no-tags", "--single-branch",
                    "--branch", base["baseBranch"], "--", original.as_posix(), staged.as_posix(), timeout=120)
                os.replace(staged, clone)
        if git(clone, "branch", "--show-current").strip() != branch:
            git(clone, "switch", "-c", branch, base["base"], timeout=90)
        if git(clone, "rev-parse", "HEAD").strip() != base["base"]:
            raise ValueError("La copia no coincide con el commit de partida.")
        if "origin" in git(clone, "remote").splitlines():
            git(clone, "remote", "remove", "origin")
        meta = {**base, "id": key, "runId": run, "taskId": task, "employee": employee, "title": title[:180],
                "branch": branch, "state": "editing", "createdAt": int(time.time() * 1000), "edits": 0}
        if revision:
            if git(clone, "write-tree").strip() != revision["tree"]:
                if git(clone, "status", "--porcelain").strip():
                    raise ValueError("La copia de revisión ya contiene cambios distintos de la propuesta.")
                patch_file = folder / "review.patch"
                try:
                    patch_file.write_bytes(revision["patch"].encode("utf-8"))
                    git(clone, "apply", "--index", "--whitespace=nowarn", patch_file.as_posix())
                finally:
                    patch_file.unlink(missing_ok=True)
            if git(clone, "write-tree").strip() != revision["tree"]:
                raise ValueError("La copia de revisión no coincide con el diff comentado.")
            meta["revisionOf"] = revision["id"]
            meta["revisionTree"] = revision["tree"]
        save(meta)
        return meta


@contextlib.contextmanager
def access(meta):
    token = secrets.token_urlsafe(32)
    with INDEX_LOCK:
        ACTIVE[token] = meta["id"]
    try:
        yield token
    finally:
        with INDEX_LOCK:
            ACTIVE.pop(token, None)


def authorized_space(token, project):
    with INDEX_LOCK:
        key = ACTIVE.get(token)
    if not key or load(key)["project"] != project:
        raise ValueError("El acceso temporal al espacio ha caducado.")
    return key


def edit_path(repo, value):
    if not isinstance(value, str) or not value or len(value) > 180 or "\\" in value:
        raise ValueError("Usa una ruta relativa del repositorio con barras /.")
    relative = PurePosixPath(value)
    parts = relative.parts
    if not parts or relative.as_posix() != value or relative.is_absolute() or any(
        not re.fullmatch(r"[\w@()+ -][\w.@()+ -]*", part) or part.endswith((".", " "))
        or part == ".." or not local_workspace.allowed(part) or Path(part).is_reserved() for part in parts
    ) or relative.suffix.lower() not in local_workspace.EXT:
        raise ValueError("El archivo queda fuera de las rutas de texto editables.")
    path = repo.joinpath(*parts)
    for parent in (path, *path.parents):
        if parent == repo:
            break
        if (parent.exists() or parent.is_symlink()) and local_workspace.reparse(parent):
            raise ValueError("Los espacios de trabajo no editan enlaces.")
    if not path.resolve().is_relative_to(repo) or path.exists() and not path.is_file():
        raise ValueError("La ruta no es un archivo de este espacio.")
    if path.exists() and path.stat().st_nlink > 1:
        raise ValueError("El archivo está enlazado desde otra carpeta.")
    indexed = git(repo, "--literal-pathspecs", "ls-files", "--stage", "--", value)
    if indexed.startswith(("120000 ", "160000 ")):
        raise ValueError("El archivo está registrado como enlace o submódulo.")
    return path


def edit(meta, args, create):
    if meta["state"] != "editing" or meta["edits"] >= 32:
        raise ValueError("Este espacio no admite más cambios en este encargo.")
    repo = checkout(meta)
    path = edit_path(repo, args.get("path"))
    content = args.get("content" if create else "replacement")
    if not isinstance(content, str) or len(content.encode("utf-8")) > LIMIT or "\0" in content:
        raise ValueError("El cambio debe ser texto de hasta 64 KiB.")
    if create:
        if path.is_file() and path.stat().st_size <= LIMIT and path.read_bytes() == content.encode("utf-8"):
            return {"path": args["path"], "changed": False, "detail": "El archivo ya contiene el cambio."}
        if path.exists() or not content:
            raise ValueError("El archivo ya existe o el contenido está vacío.")
        updated = content
    else:
        target = args.get("search")
        if not path.is_file() or path.stat().st_size > LIMIT or not isinstance(target, str) or not target or target == content:
            raise ValueError("Lee primero un archivo de texto pequeño y elige un cambio concreto.")
        original = path.read_bytes().decode("utf-8")
        previous = original.replace("\r\n", "\n")
        if previous.count(target) != 1:
            if target not in previous and content and previous.count(content) == 1:
                return {"path": args["path"], "changed": False, "detail": "El reemplazo ya está presente."}
            raise ValueError("El fragmento que quieres reemplazar debe aparecer exactamente una vez.")
        updated = previous.replace(target, content, 1)
        if "\r\n" in original and "\n" not in original.replace("\r\n", ""):
            updated = updated.replace("\n", "\r\n")
        if len(updated.encode("utf-8")) > LIMIT:
            raise ValueError("El archivo editado supera 64 KiB.")
    claim_file(meta, path.relative_to(repo).as_posix(), args.get("acknowledge_overlap"))
    if create:
        path.parent.mkdir(parents=True, exist_ok=True)
    # Keep incomplete writes out of the working tree if Tintero closes mid-edit.
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="", prefix="empresa-edit-",
                                     dir=repo / ".git", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(updated)
            stream.close()
            if create:
                os.rename(temporary, path)
            else:
                os.replace(temporary, path)
        finally:
            stream.close()
            temporary.unlink(missing_ok=True)
    meta["edits"] += 1
    save(meta)
    return {"path": args["path"], "changed": True}


def claim_file(meta, path, acknowledge):
    # Caller holds the workspace lock and the shared project lock.
    name = path.casefold()
    claims = meta.setdefault("claims", {})
    others = []
    for peer in proposals():
        if (peer["id"] == meta["id"] or peer["source"] != meta["source"] or peer["employee"] == meta["employee"]
                or peer.get("archived") or peer["state"] not in ("editing", "pending", "committed")):
            continue
        if name in peer.get("claims", {}) or any(name == value.casefold() for value in peer.get("paths", [])):
            others.append({field: peer[field] for field in ("id", "employee", "branch")})
    if others:
        others.sort(key=lambda peer: peer["id"])
        alerts = meta.setdefault("editAlerts", [])
        alert = next((entry for entry in alerts if entry["path"].casefold() == name and entry["owners"] == others), None)
        if alert is None:
            alerts.append({"path": path, "employee": meta["employee"], "branch": meta["branch"], "owners": others,
                           "at": int(time.time() * 1000), "acknowledged": False})
            save(meta)
        if alert is None or (not alert["acknowledged"] and acknowledge is not True):
            raise ValueError(f"Aviso antes de editar {path}. Ya está reservado o modificado en " +
                             ", ".join(peer["branch"] for peer in others) + ". La edición se detuvo. "
                             "Coordina el solapamiento o reintenta con acknowledge_overlap=true si es necesario editar tu copia.")
        alert["acknowledged"] = True
    claims[name] = path
    save(meta)


def edit_alerts(*, source=None, run_id=None, rows=None):
    rows = proposals() if rows is None else rows
    return sorted((entry for row in rows if (source is None or row["source"] == source)
                   and (run_id is None or row["runId"] == run_id) for entry in row.get("editAlerts", [])),
                  key=lambda entry: entry["at"], reverse=True)[:30]


def tool(key, name, args):
    with workspace_lock(key):
        meta = load(key)
        repo = checkout(meta)
        if name == "workspace__list_files":
            return local_workspace.files_at(repo, args.get("prefix", ""), args.get("offset", 0), args.get("limit", 70))
        if name == "workspace__read_file":
            return local_workspace.read_at(repo, args.get("path", ""), args.get("offset", 0), args.get("limit", 4000))
        if name == "workspace__search":
            return local_workspace.search_at(repo, args.get("query"))
        if name in ("workspace__replace_text", "workspace__create_file"):
            with project_lock(meta["source"]):
                return edit(meta, args, name == "workspace__create_file")
        raise ValueError("Herramienta desconocida en el espacio de trabajo.")


def syntax_check(path, source):
    extension = Path(path).suffix.lower()
    parsers = {".py": lambda text: ast.parse(text, filename=path),
               ".json": json.loads, ".toml": tomllib.loads, ".xml": ET.fromstring}
    if extension in parsers:
        parsers[extension](source)
    elif extension in (".js", ".mjs", ".cjs"):
        node = shutil.which("node")
        if not node:
            return "omitida", "Node.js no está disponible."
        binary_env = {key: value for key, value in os.environ.items() if not key.upper().startswith("NODE_")}
        modes = ("module",) if extension == ".mjs" else ("commonjs",) if extension == ".cjs" else ("module", "commonjs")
        for mode in modes:
            result = subprocess.run([node, "--input-type=" + mode, "--check"], input=source.encode("utf-8"),
                                    capture_output=True, timeout=10, env=binary_env, shell=False)
            if result.returncode == 0:
                break
        else:
            return "fallida", result.stderr.decode("utf-8", "replace")[:650]
    else:
        return "omitida", "No hay un analizador integrado para este formato."
    return "correcta", "Sintaxis válida. No se ejecutó el archivo."


def checks(repo, paths, base="HEAD"):
    results = []
    try:
        git(repo, "-c", "core.whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol",
            "diff", "--cached", "--check", base)
        results.append({"name": "Git diff --check", "state": "correcta", "detail": "Sin problemas de espacios en el diff."})
    except ValueError as exc:
        results.append({"name": "Git diff --check", "state": "fallida", "detail": str(exc)[:650]})
    for path in paths:
        try:
            state, detail = syntax_check(path, git(repo, "show", ":" + path))
        except (ValueError, SyntaxError, ET.ParseError, OSError, subprocess.TimeoutExpired) as exc:
            state, detail = "fallida", str(exc)[:650]
        results.append({"name": path, "state": state, "detail": detail})
    return results


def current_diff(repo, base):
    return git(repo, "diff", "--cached", "--no-ext-diff", "--no-textconv", "--full-index", "--no-renames", base)


def finish(key):
    with workspace_lock(key):
        meta = load(key)
        if meta["state"] != "editing":
            return meta
        repo = checkout(meta)
        records = git(repo, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all").split("\0")
        paths = [record[3:] for record in records if record]
        if not paths:
            meta["state"] = "empty"
        else:
            if len(paths) > MAX_FILES or any(not edit_path(repo, path).is_file() for path in paths):
                raise ValueError("La propuesta contiene demasiados archivos o rutas no editables.")
            if git(repo, "rev-parse", "HEAD").strip() != meta["base"]:
                raise ValueError("Cambió el commit de partida de la propuesta.")
            git(repo, "--literal-pathspecs", "add", "--", *paths)
            patch = current_diff(repo, meta["base"])
            if not patch or len(patch) > company_git.MAX_PATCH or re.search(r"(?m)^(Binary files .* differ|GIT binary patch)$", patch):
                raise ValueError("La propuesta debe caber en el diff de revisión y contener solo cambios de texto.")
            tree = git(repo, "write-tree").strip()
            if tree == meta.get("revisionTree"):
                meta["state"] = "empty"
                with project_lock(meta["source"]):
                    save(meta)
                return meta
            results = checks(repo, paths)
            suites = company_functional.run_suite(git, repo, tree)
            meta.update(state="pending", paths=paths, patch=patch, tree=tree, checks=results + suites, functional=True,
                        message="Empresa: " + meta["title"])
        with project_lock(meta["source"]):
            save(meta)
        return meta


def store_delivery(key, report):
    with workspace_lock(key):
        meta = load(key)
        meta["draftDelivery"] = report
        save(meta)


def public(meta, *, details=False):
    keys = ("id", "runId", "project", "employee", "title", "branch", "baseBranch", "base", "state", "createdAt",
            "paths", "commit", "checks", "message", "pushError", "archived", "functional", "revisionOf")
    result = {key: meta[key] for key in keys if key in meta}
    if details:
        result["patch"] = meta.get("patch", "")
        result["workspace"] = str(directory(meta["id"]) / "repo")
        result["tree"] = meta.get("tree")
        result["comments"] = meta.get("comments", [])
        result["webPreview"] = any(path.lower().endswith((".html", ".htm", ".css")) for path in meta.get("paths", []))
    return result


def proposals():
    for folder in DIRECTORY.glob("[a-f0-9]*"):
        try:
            yield load(folder.name)
        except (ValueError, KeyError, OSError):
            continue


def overlap(key):
    return company_overlap.group(load(key), list(proposals()))


def verify_snapshot(meta, repo):
    if meta["state"] == "pending":
        verify(repo, meta, "commit")
    elif (git(repo, "branch", "--show-current").strip() != meta["branch"]
          or git(repo, "rev-parse", "HEAD").strip() != meta.get("commit")
          or git(repo, "rev-parse", "HEAD^{tree}").strip() != meta["tree"]):
        raise ValueError("Cambió una rama incluida en la revisión conjunta.")


def combined_evidence(bundle):
    members = bundle["proposals"]
    first = members[0]
    base = first["base"]
    if any(item["base"] != base for item in members):
        return {"state": "different_bases", "detail": "Las propuestas parten de commits distintos. Prepara las ramas sobre la misma base."}
    with tempfile.TemporaryDirectory(prefix="empresa-combined-") as name:
        folder = Path(name)
        repo = folder / "repo"
        git(folder, "clone", "--local", "--no-hardlinks", "--no-checkout", "--no-tags", "--single-branch",
            "--branch", first["branch"], "--", checkout(first).as_posix(), repo.as_posix(), timeout=120)
        git(repo, "read-tree", base)
        patch_file = folder / "proposal.patch"
        applied = []
        for item in members:
            source = checkout(item)
            verify_snapshot(item, source)
            patch_file.write_text(item["patch"], encoding="utf-8", newline="")
            try:
                git(repo, "apply", "--cached", "--3way", "--whitespace=nowarn", "--", str(patch_file))
            except ValueError:
                unmerged = git(repo, "ls-files", "--unmerged", "-z")
                paths = sorted({row.split("\t", 1)[1] for row in unmerged.split("\0") if "\t" in row})
                if not paths:
                    raise
                return {"state": "conflict", "base": base, "conflicts": paths, "applied": applied,
                        "incoming": item["id"], "detail": "Git detectó conflictos. Las pruebas conjuntas quedan pendientes hasta resolverlos."}
            applied.append(item["id"])
        tree = git(repo, "write-tree").strip()
        diff = current_diff(repo, base)
        if len(diff) > company_git.MAX_PATCH:
            raise ValueError("El diff conjunto supera el tamaño que se puede revisar en el buzón.")
        paths = [path for path in git(repo, "diff", "--cached", "--name-only", "--no-renames", "-z", base).split("\0") if path]
        static = checks(repo, paths, base)
        functional = company_functional.run_suite(git, repo, tree)
        passed = all(row["state"] != "fallida" for row in static) and all(
            row["state"] == "correcta" or row["detail"] == company_functional.NO_SUITES for row in functional)
        return {"state": "tested", "base": base, "tree": tree, "patch": diff,
                "paths": paths, "checks": static + functional, "passed": passed}


def review_material(bundle):
    return [{"employee": item["employee"], "branch": item["branch"], "paths": item["paths"],
             "diff": local_workspace.redact(item["patch"][:1800]),
             "checks": [f"{check['name']} · {check['state']}" for check in item.get("checks", [])]}
            for item in bundle["proposals"]]


def guard_review(meta):
    with INDEX_LOCK:
        if meta["runId"] in ACTIVE_BATCHES or meta["source"] in ACTIVE_BATCHES.values():
            raise ValueError("Este proyecto tiene propuestas en preparación o revisión. Espera a que termine Inés antes de autorizar.")
    if not meta.get("functional"):
        raise ValueError("Ejecuta las pruebas aisladas de esta propuesta antes de autorizar.")
    bundle = overlap(meta["id"])
    review_id = None
    if bundle:
        summary = company_overlap.current(reviews_path(), bundle)
        if summary["state"] != "done":
            raise ValueError("Inés debe revisar las propuestas juntas antes de autorizar.")
        evidence = summary["combined"]
        if evidence["state"] != "tested" or not evidence["passed"]:
            raise ValueError("Resuelve los conflictos o las pruebas pendientes de la revisión conjunta antes de autorizar.")
        for member in bundle["proposals"]:
            if member["id"] != meta["id"]:
                verify_snapshot(member, checkout(member))
        review_id = (bundle["fingerprint"], summary["reviewId"], evidence["tree"])
    return review_id, company_overlap.digest(meta["checks"])


def source_and_destination(meta):
    original = company_git.repo_root(meta["project"])
    if str(original) != meta["source"]:
        raise ValueError("Cambió la carpeta autorizada del proyecto.")
    try:
        urls = company_git.git(original, "remote", "get-url", "--push", "--all", "origin").splitlines()
    except ValueError:
        urls = []
    name = company_git.github_destination(urls[0]) if len(urls) == 1 else None
    return original, urls[0] if name else "", name


def verify(repo, meta, action):
    if git(repo, "branch", "--show-current").strip() != meta["branch"]:
        raise ValueError("La rama de la propuesta cambió.")
    head = git(repo, "rev-parse", "HEAD").strip()
    if action == "commit":
        if (meta["state"] != "pending" or head != meta["base"] or current_diff(repo, meta["base"]) != meta["patch"]
                or git(repo, "write-tree").strip() != meta["tree"]
                or git(repo, "diff", "--name-only", "--no-ext-diff").strip()):
            raise ValueError("Cambió la propuesta o su diff. Vuelve a preparar los cambios.")
        if git(repo, "ls-files", "--others", "--exclude-standard").strip():
            raise ValueError("El espacio contiene archivos nuevos fuera de la propuesta.")
    elif action == "push":
        if meta["state"] != "committed" or head != meta["commit"] or git(repo, "rev-parse", head + "^{tree}").strip() != meta["tree"]:
            raise ValueError("Cambió el commit preparado para enviar.")
    else:
        raise ValueError("Selecciona una operación de aprobación.")


def push_commit(repo, meta, url):
    remote = "empresa-approved"
    if remote in git(repo, "remote", network=True).splitlines():
        raise ValueError("El nombre reservado para el destino del push ya está configurado en la copia.")
    git(repo, "config", "--local", "remote." + remote + ".url", url)
    try:
        resolved = git(repo, "remote", "get-url", "--push", "--all", remote, network=True).strip()
        if resolved != url:
            raise ValueError("La configuración Git intenta redirigir el destino aprobado.")
        git(repo, "-c", "http.followRedirects=false", "push", "--no-verify", "--", remote,
            f"{meta['commit']}:refs/heads/{meta['branch']}", timeout=120, network=True)
    finally:
        git(repo, "config", "--local", "--remove-section", "remote." + remote)


def recover_commit(meta):
    candidate = meta.get("commitCandidate")
    if meta["state"] == "pending" and candidate:
        repo = checkout(meta)
        head = git(repo, "rev-parse", "refs/heads/" + meta["branch"]).strip()
        if head == candidate:
            meta.update(state="committed", commit=candidate)
            meta.pop("commitCandidate", None)
            save(meta)


def diff_anchor(patch, index):
    path = None
    before = after = None
    for offset, line in enumerate(patch.split("\n")):
        if line.startswith("diff --git "):
            before = after = None
            path = None
        if before is None and line.startswith("+++ "):
            path = line[4:].removeprefix("b/")
        hunk = re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", line)
        if hunk:
            before, after = map(int, hunk.groups())
        elif before is not None and line[:1] in ("+", "-", " "):
            if offset == index:
                return {"path": path, "line": before if line[0] == "-" else after, "side": line[0], "excerpt": line[1:241]}
            before += line[0] != "+"
            after += line[0] != "-"
    raise ValueError("Selecciona una línea del diff.")


def revision_request(key):
    with workspace_lock(key):
        meta = load(key)
        comments = meta.get("comments", [])
        if meta["state"] != "pending" or meta.get("archived") or not comments:
            raise ValueError("Selecciona una propuesta activa que tenga comentarios.")
        verify(checkout(meta), meta, "commit")
        instructions = ["Revisa tu propuesta en la nueva copia aislada, que parte del diff comentado. "
                        "Corrige los comentarios del usuario. Mantén el resto de la propuesta."]
        instructions.extend(f"{comment['path']}:{comment['line']} · {comment['text']}" for comment in comments)
        return {**{field: meta[field] for field in ("id", "project", "employee", "source", "base", "baseBranch", "patch", "tree")},
                "prompt": "\n".join(instructions)}


def operation(body):
    op = body.get("op")
    if op == "list":
        all_items = list(proposals())
        items = []
        for item in all_items:
            bundle = company_overlap.group(item, all_items)
            items.append({**public(item), "overlap": bool(bundle and bundle["files"]), "joint": bool(bundle)})
        return sorted(items, key=lambda item: item["createdAt"], reverse=True)[:100]
    key = body.get("id")
    directory(key)
    meta = load(key)
    if op == "test":
        with workspace_lock(key):
            meta = load(key)
            if meta["state"] not in company_overlap.ACTIVE_STATES or meta.get("archived"):
                raise ValueError("Selecciona una propuesta activa que tenga cambios.")
            if meta["state"] == "pending":
                verify(checkout(meta), meta, "commit")
            suites = company_functional.run_suite(git, checkout(meta), meta["tree"])
            with project_lock(meta["source"]):
                static = (meta["staticChecks"] if "staticChecks" in meta else
                          [check for check in meta["checks"] if check["name"] == "Git diff --check" or check["name"] in meta["paths"]])
                meta.update(staticChecks=static, checks=static + suites, functional=True)
                save(meta)
            return public(meta, details=True)
    with workspace_lock(key), project_lock(meta["source"]):
        meta = load(key)
        recover_commit(meta)
        if op == "web_preview":
            from serve.company_web_preview import preview
            if meta["state"] not in ("pending", "committed", "pushed"):
                raise ValueError("La propuesta todavía no tiene una vista previa.")
            return preview(checkout(meta), meta.get("paths", []))
        if op in ("comment", "dismiss_comment"):
            if meta["state"] != "pending" or meta.get("archived") or body.get("tree") != meta.get("tree"):
                raise ValueError("El diff cambió o dejó de estar abierto a revisión.")
            comments = meta.get("comments", [])
            if op == "comment":
                index, note = body.get("line"), body.get("text")
                if type(index) is not int or not isinstance(note, str) or not 1 <= len(note.strip()) <= 280 or len(comments) >= 8:
                    raise ValueError("Escribe un comentario de hasta 280 caracteres. Máximo de 8 comentarios abiertos.")
                anchor = diff_anchor(meta["patch"], index)
                comments = [*comments, {**anchor, "id": secrets.token_hex(8), "diffLine": index, "text": note.strip()}]
            else:
                comments = [comment for comment in comments if comment["id"] != body.get("comment")]
            meta["comments"] = comments
            save(meta)
            return public(meta, details=True)
        if op == "detail":
            try:
                _, _, destination = source_and_destination(meta)
            except ValueError:
                destination = None
            return {**public(meta, details=True), "github": destination,
                    "jointReview": company_overlap.public(reviews_path(), overlap(key))}
        if op in ("archive", "restore"):
            if meta["state"] == "editing":
                raise ValueError("El espacio sigue en preparación.")
            meta["archived"] = op == "archive"
            save(meta)
            return public(meta)
        if op not in ("review", "approve"):
            raise ValueError("Operación de aprobación desconocida.")
        if meta.get("archived"):
            raise ValueError("Restaura la propuesta antes de aprobarla.")
        if meta.get("comments"):
            raise ValueError("Atiende o cierra los comentarios del diff antes de autorizar.")
        action = body.get("action")
        ticket = None
        token = body.get("approval")
        if op == "approve" and isinstance(token, str):
            with INDEX_LOCK:
                ticket = TICKETS.pop(token, None)
        repo = checkout(meta)
        original, url, destination = source_and_destination(meta)
        verify(repo, meta, action)
        if action == "push" and not destination:
            raise ValueError("El proyecto necesita un destino origin único en GitHub para enviar la rama.")
        review_signature = guard_review(meta)
        signature = (key, action, meta["tree"], meta["branch"], meta.get("commit"), url, review_signature)
        with INDEX_LOCK:
            now = time.monotonic()
            for token in [token for token, (deadline, _) in TICKETS.items() if deadline <= now]:
                TICKETS.pop(token)
            if op == "review":
                token = secrets.token_urlsafe(32)
                TICKETS[token] = (now + 600, signature)
                if len(TICKETS) > 128:
                    TICKETS.pop(next(iter(TICKETS)))
                return {**public(meta, details=True), "github": destination, "approval": token,
                        "jointReview": company_overlap.public(reviews_path(), overlap(key))}
            if not ticket or ticket[0] <= now or ticket[1] != signature:
                raise ValueError("La autorización caducó o cambió la propuesta. Vuelve a revisar los detalles.")
        if action == "commit":
            identity = tuple(company_git.git(original, "config", "--get", "user." + field).strip() for field in ("name", "email"))
            commit = git(repo, "commit-tree", meta["tree"], "-p", meta["base"], "-m", meta["message"], identity=identity).strip()
            meta["commitCandidate"] = commit
            save(meta)
            git(repo, "update-ref", "refs/heads/" + meta["branch"], commit, meta["base"])
            meta.update(state="committed", commit=commit)
            meta.pop("commitCandidate", None)
        else:
            try:
                push_commit(repo, meta, url)
            except ValueError as exc:
                meta["pushError"] = str(exc)[:500]
            else:
                meta["state"] = "pushed"
                meta.pop("pushError", None)
        save(meta)
        return public(meta, details=True)
