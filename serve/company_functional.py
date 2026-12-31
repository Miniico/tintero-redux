"""Exercise a frozen proposal in a disposable, offline Windows AppContainer."""
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path, PurePosixPath

from serve import company_appcontainer, local_workspace


JOBS = threading.BoundedSemaphore(2)
NAME = "Pruebas funcionales"
NO_SUITES = "La revisión no contiene una suite detectable de Maven, Gradle, unittest o node:test."
PY_TEST = (
    "import sys,unittest;"
    "suite=unittest.defaultTestLoader.discover(sys.argv[1]);"
    "result=unittest.TextTestRunner(verbosity=2).run(suite);"
    "print('EMPRESA_TESTS',result.testsRun,len(result.skipped),flush=True);"
    "sys.exit(0 if result.wasSuccessful() else 1)"
)
PRIVATE = re.compile(r"(?i)(^\.git$|^\.env(?:$|\.)|^\.npmrc$|^\.pypirc$|^\.ssh$|^\.aws$|"
                     r"^id_(?:rsa|ed25519)|(?:secret|credential|private.?key)|\.(?:pem|pfx|p12|key)$)")


def extract(archive, target):
    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        if len(entries) > 20000 or sum(item.file_size for item in entries) > 192 * 1024 * 1024:
            raise ValueError("La revisión supera el espacio previsto para una copia de pruebas.")
        for item in entries:
            path = PurePosixPath(item.filename)
            if (not path.parts or path.is_absolute() or "\\" in item.filename or ":" in item.filename
                    or any(part in (".", "..") or part.endswith((" ", ".")) or os.path.isreserved(part) for part in path.parts)):
                raise ValueError("La revisión incluye una ruta incompatible con el ejecutor aislado.")
            if item.is_dir() or stat.S_ISLNK(item.external_attr >> 16) or any(PRIVATE.search(part) for part in path.parts):
                continue
            entry = target.joinpath(*path.parts)
            entry.parent.mkdir(parents=True, exist_ok=True)
            with source.open(item) as src, entry.open("xb") as dst:
                shutil.copyfileobj(src, dst)


def suites(project):
    if (project / "pom.xml").is_file():
        yield "Maven · test", "maven", []
    if any((project / name).is_file() for name in ("build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts")):
        yield "Gradle · test", "gradle", []
    skipped = {"node_modules", "dist", "build", "target", "vendor", ".git", ".venv", "venv"}
    files = [path.relative_to(project) for path in project.rglob("*")
             if path.is_file() and all(part not in skipped for part in path.relative_to(project).parts)]
    python_tests = [path for path in files if path.match("test_*.py") and
                    (len(path.parts) == 1 or path.parts[0] in ("tests", "test"))]
    javascript_tests = [path for path in files if re.fullmatch(r"(?:test-.+|.+[.-](?:test|spec))\.(?:mjs|cjs|js)", path.name)]
    if python_tests:
        top = sorted({path.parts[0] if len(path.parts) > 1 else "." for path in python_tests})
        for folder in top:
            yield "unittest · " + folder, "python", ["-B", "-S", "-E", "-c", PY_TEST, folder]
    if javascript_tests:
        for offset in range(0, len(javascript_tests), 150):
            args = ["--preserve-symlinks", "--preserve-symlinks-main",
                    "--test", "--test-isolation=none", "--test-reporter=tap", "--"]
            suffix = " · lote " + str(offset // 150 + 1) if len(javascript_tests) > 150 else ""
            yield "Node.js · node:test" + suffix, "node", args + [
                path.as_posix() for path in sorted(javascript_tests)[offset:offset + 150]]


def runtime(kind, directory):
    directory.mkdir()
    if kind == "node":
        source = shutil.which("node.exe")
        if not source:
            raise OSError("No se encontró Node.js.")
        return Path(shutil.copy2(source, directory / "node.exe"))
    base = Path(sys.base_prefix)
    if not (base / "python.exe").is_file() or not (base / "Lib").is_dir():
        raise OSError("No se encontró la instalación base de Python.")
    for dependency in [*base.glob("python*.dll"), *base.glob("vcruntime*.dll")]:
        shutil.copy2(dependency, directory / dependency.name)
    ignore = shutil.ignore_patterns("site-packages", "__pycache__", "test", "*.pyc")
    shutil.copytree(base / "Lib", directory / "Lib", ignore=ignore)
    if (base / "DLLs").is_dir():
        shutil.copytree(base / "DLLs", directory / "DLLs", ignore=ignore)
    return Path(shutil.copy2(base / "python.exe", directory / "python.exe"))


def row(name, state, detail):
    return {"name": name, "state": state, "detail": detail}


def result(label, kind, code, issue, output, java_counts=None):
    if issue:
        return row(label, "fallida", issue)
    clean_log = local_workspace.redact(output.strip())
    if code != 0:
        message = f"Código de salida {code}."
        return row(label, "fallida", message + ("\n" + clean_log[-4200:] if clean_log else ""))
    if kind in ("maven", "gradle"):
        totals = java_counts
    else:
        pattern = r"EMPRESA_TESTS (\d+) (\d+)" if kind == "python" else r"# tests (\d+).+?# skipped (\d+)"
        summary = re.search(pattern, output, re.DOTALL)
        totals = tuple(map(int, summary.groups())) if summary else None
    if not totals or totals[0] <= totals[1]:
        return row(label, "omitida", "La suite no ejecutó casos efectivos en el entorno aislado.")
    count, skipped = totals
    executed = count - skipped
    ran = "1 prueba ejecutada" if executed == 1 else f"{executed} pruebas ejecutadas"
    return row(label, "correcta", "AppContainer sin red · " + ran
               + (f" · {skipped} omitidas." if skipped else ".") + ("\n" + clean_log[-4200:] if clean_log else ""))


def run_suite(git, repo, tree):
    with JOBS, tempfile.TemporaryDirectory(prefix="empresa-suite-") as name:
        base = Path(name).resolve()
        archive, project = base / "snapshot.zip", base / "discovery"
        project.mkdir()
        try:
            git(repo, "archive", "--format=zip", "-o", str(archive), tree, timeout=45)
            extract(archive, project)
            commands = list(suites(project))
        except (OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired) as exc:
            return [row(NAME, "omitida", "No se pudo preparar la revisión para las pruebas. " + str(exc)[:350])]
        if not commands:
            return [row(NAME, "omitida", NO_SUITES)]
        readings = []
        deadline = time.monotonic() + 150
        for index, (label, kind, command) in enumerate(commands):
            if time.monotonic() >= deadline:
                readings.append(row(label, "omitida", "Se agotó el tiempo total de pruebas de la propuesta."))
                continue
            try:
                stage = base / ("sandbox-" + str(index))
                project = stage / "project"
                project.mkdir(parents=True)
                extract(archive, project)
                timeout = max(1, min(130 if kind in ("maven", "gradle") else 90, deadline - time.monotonic()))
                if kind in ("maven", "gradle"):
                    from serve import company_java
                    code, issue, output, counts = company_java.run(stage, project, kind, timeout, runtime)
                else:
                    executable = runtime(kind, stage / "runtime")
                    code, issue, output = company_appcontainer.run(stage, executable, command, project, timeout=timeout)
                    counts = None
                readings.append(result(label, kind, code, issue, output, counts))
            except (OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired) as exc:
                readings.append(row(label, "omitida", "El aislamiento no se pudo iniciar. " + str(exc)[:350]))
        return readings
