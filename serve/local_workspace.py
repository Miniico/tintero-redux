"""Local, read-only project access for Tintero's panel and MCP tools."""
import json
import os
import re
import stat
import sys
import threading
from pathlib import Path

REGISTRY = Path(__file__).resolve().parents[1] / "local-projects.json"
LOCK = threading.RLock()
SKIP = {".git", ".svn", ".hg", "node_modules", ".venv", "venv", "__pycache__", "dist", "build",
        "target", ".next", ".cache", ".wrangler", ".idea", ".vscode", "coverage", "vendor"}
EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".kt", ".kts", ".c", ".h", ".cpp",
       ".hpp", ".cs", ".go", ".rs", ".rb", ".php", ".html", ".css", ".scss", ".md", ".txt",
       ".json", ".yaml", ".yml", ".toml", ".xml", ".sql", ".sh", ".ps1", ".lua", ".vue", ".svelte"}
SECRET = re.compile(r"(?i)(^\.|secret|credential|password|token|private.?key|id_rsa|\.pem$|\.key$|\.p12$)")
MAX_FILE = 256 * 1024

def allowed(name):
    return name not in SKIP and not SECRET.search(name)

def reparse(path):
    try:
        return bool(getattr(path.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT) or path.is_symlink()
    except OSError:
        return True

def redact(text):
    text = re.sub(r"(?i)(bearer\s+)[A-Za-z0-9._~+/-]{16,}", r"\1[REDACTED]", text)
    text = re.sub(r"\b(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{16,}", "[REDACTED]", text)
    return re.sub(r"""(?i)((?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*['"]?)[A-Za-z0-9._~+/-]{12,}""",
                  r"\1[REDACTED]", text)

def load():
    with LOCK:
        if not REGISTRY.exists():
            return {}
        return json.loads(REGISTRY.read_text(encoding="utf-8"))

def save(data):
    with LOCK:
        temp = REGISTRY.with_suffix(".tmp")
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temp, REGISTRY)

def register(name, path):
    if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", name):
        raise ValueError("Nombre de proyecto inválido")
    p = Path(path).expanduser()
    if not p.is_absolute() or not p.is_dir():
        raise ValueError("Indica una carpeta existente con ruta absoluta")
    p = p.resolve()
    if p == Path(p.anchor) or p == Path.home() or len(p.parts) < 3:
        raise ValueError("Selecciona la carpeta concreta del proyecto")
    with LOCK:
        data = load()
        data[name] = str(p)
        save(data)
    return {"name": name, "path": str(p)}

def root(name):
    path = load().get(name)
    if not path:
        raise ValueError("Proyecto sin carpeta autorizada")
    p = Path(path)
    if not p.is_dir() or p.resolve() != p:
        raise ValueError("La carpeta ya no está disponible en su ruta autorizada")
    return p

def safe_path(base, relative):
    rel = Path(relative or ".")
    if rel.is_absolute() or rel.drive or ".." in rel.parts or any(not allowed(x) for x in rel.parts if x != "."):
        raise ValueError("Ruta no permitida")
    cursor = base
    for part in rel.parts:
        cursor = cursor / part
        if reparse(cursor):
            raise ValueError("Los enlaces no están permitidos")
    p = (base / rel).resolve()
    if not p.is_relative_to(base) or any(not allowed(x) for x in p.relative_to(base).parts):
        raise ValueError("Ruta fuera del proyecto")
    return p

def files(name, prefix="", offset=0, limit=100):
    return files_at(root(name), prefix, offset, limit)


def files_at(base, prefix="", offset=0, limit=100):
    start = safe_path(base, prefix)
    if not start.is_dir():
        raise ValueError("Carpeta no encontrada")
    offset, limit = max(0, int(offset)), min(200, max(1, int(limit)))
    result, seen = [], 0
    for parent, dirs, names in os.walk(start, followlinks=False):
        dirs[:] = sorted(d for d in dirs if allowed(d) and not reparse(Path(parent) / d)
                         and (Path(parent) / d).resolve().is_relative_to(base))
        for n in sorted(names):
            p = Path(parent) / n
            if not allowed(n) or reparse(p) or p.suffix.lower() not in EXT or not p.resolve().is_relative_to(base):
                continue
            if any(not allowed(x) for x in p.resolve().relative_to(base).parts):
                continue
            if seen >= offset:
                result.append(p.relative_to(base).as_posix())
                if len(result) > limit:
                    return {"files": result[:limit], "next": offset + limit}
            seen += 1
            if seen > 100000:
                return {"files": result[:limit], "next": None, "limited": True}
    return {"files": result, "next": None}

def read(name, path, offset=0, limit=4000):
    return read_at(root(name), path, offset, limit)


def read_at(base, path, offset=0, limit=4000):
    p = safe_path(base, path)
    if not p.is_file() or p.suffix.lower() not in EXT or p.stat().st_size > MAX_FILE:
        raise ValueError("Archivo no permitido o demasiado grande")
    text = redact(p.read_text(encoding="utf-8", errors="replace"))
    offset, limit = max(0, int(offset)), min(6000, max(1, int(limit)))
    return {"path": p.relative_to(base).as_posix(), "text": text[offset:offset+limit],
            "next": offset + limit if offset + limit < len(text) else None}

def search(name, query):
    return search_at(root(name), query)


def search_at(base, query):
    if not isinstance(query, str) or not query or len(query) > 200:
        raise ValueError("Consulta inválida")
    found, offset = [], 0
    while offset < 3000:
        page = files_at(base, offset=offset, limit=200)
        for rel in page["files"]:
            try:
                p = safe_path(base, rel)
                if p.stat().st_size > MAX_FILE:
                    continue
                for line_no, line in enumerate(redact(p.read_text(encoding="utf-8", errors="replace")).splitlines(), 1):
                    if query.casefold() in line.casefold():
                        found.append({"path": rel, "line": line_no, "text": line[:300]})
                        if len(found) >= 30:
                            return {"matches": found, "limited": True}
            except (OSError, ValueError):
                continue
        if page["next"] is None:
            break
        offset = page["next"]
    return {"matches": found, "limited": offset >= 3000}

def operation(op, a):
    if op == "list_projects":
        return [{"name": n, "path": p, "available": Path(p).is_dir()} for n, p in load().items()]
    if op == "list_files":
        return files(a["name"], a.get("prefix", ""), a.get("offset", 0), a.get("limit", 100))
    if op == "read_file":
        return read(a["name"], a["path"], a.get("offset", 0), a.get("limit", 4000))
    if op == "search":
        return search(a["name"], a["query"])
    if op == "register":
        return register(a["name"], a["path"])
    if op == "remove":
        with LOCK:
            data = load()
            data.pop(a["name"], None)
            save(data)
        return {"removed": True}
    raise ValueError("Operación desconocida")

def schema(props, required):
    return {"type": "object", "properties": {k: {"type": t} for k, t in props.items()}, "required": required}

TOOLS = [
    {"name": "list_projects", "description": "List authorized local project names.", "inputSchema": schema({}, [])},
    {"name": "list_files", "description": "List source files in an authorized local project.",
     "inputSchema": schema({"name": "string", "prefix": "string", "offset": "integer", "limit": "integer"}, ["name"])},
    {"name": "read_file", "description": "Read a source file in an authorized local project. Continue with next offset.",
     "inputSchema": schema({"name": "string", "path": "string", "offset": "integer", "limit": "integer"}, ["name", "path"])},
    {"name": "search", "description": "Search source files for a literal text in an authorized local project.",
     "inputSchema": schema({"name": "string", "query": "string"}, ["name", "query"])},
]

def main():
    for line in sys.stdin:
        try:
            msg = json.loads(line)
            if "id" not in msg:
                continue
            method, params = msg.get("method"), msg.get("params") or {}
            if method == "initialize":
                result = {"protocolVersion": params.get("protocolVersion", "2025-06-18"),
                          "capabilities": {"tools": {}}, "serverInfo": {"name": "local-workspace", "version": "1"}}
            elif method == "tools/list":
                result = {"tools": TOOLS}
            elif method == "tools/call":
                name = params.get("name")
                if name not in {t["name"] for t in TOOLS}:
                    raise ValueError("Herramienta desconocida")
                try:
                    value = operation(name, params.get("arguments") or {})
                    result = {"content": [{"type": "text", "text": json.dumps(value, ensure_ascii=False)}]}
                except (ValueError, KeyError, OSError, TypeError) as e:
                    result = {"isError": True, "content": [{"type": "text", "text": str(e)}]}
            elif method == "ping":
                result = {}
            else:
                print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "Method not found"}}), flush=True)
                continue
            print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}, ensure_ascii=True), flush=True)
        except (ValueError, KeyError, TypeError):
            continue

if __name__ == "__main__":
    main()
