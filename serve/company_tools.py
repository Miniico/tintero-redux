"""Project and remote read tools exposed to the Empresa workflow."""
import json
import re
import time

from serve.compact_mcp import compact_schema

WORKSPACE = {"workspace__list_files", "workspace__read_file", "workspace__search"}
EDIT = [
    {"name": "workspace__replace_text", "description": "Replace one exact unique fragment in your isolated copy.",
     "parameters": {"type": "object", "properties": {key: {"type": "string"} for key in ("path", "search", "replacement")},
                    "required": ["path", "search", "replacement"]}},
    {"name": "workspace__create_file", "description": "Create a new UTF-8 source or documentation file in your isolated copy.",
     "parameters": {"type": "object", "properties": {key: {"type": "string"} for key in ("path", "content")},
                    "required": ["path", "content"]}},
]
for entry in EDIT:
    entry["description"] += " If another employee owns the path, the first edit is refused and shown to Inés."
    entry["parameters"]["properties"]["acknowledge_overlap"] = {"type": "boolean", "description":
        "Only after receiving a collision warning, acknowledge it if the change is necessary in your own isolated copy."}
REMOTE = {"github__get_me", "github__search_repositories", "github__get_file_contents",
          "github__list_branches", "github__list_commits", "github__list_pull_requests",
          "github__list_issues", "cloudflare__whoami", "cloudflare__docs"}
CLOUDFLARE_INVENTORY = "cloudflare__list_resources"
RESOURCES = {
    "accounts": "/accounts",
    "zones": "/zones",
    "workers": "/accounts/{account}/workers/scripts",
    "pages": "/accounts/{account}/pages/projects",
    "d1": "/accounts/{account}/d1/database",
    "dns": "/zones/{zone}/dns_records",
}

def tools_for(hub, project, remote, space=None):
    allowed = (WORKSPACE if project else set()) | (REMOTE if remote else set())
    routes = hub.routes()
    result = []
    for name in sorted(allowed & routes.keys()):
        server, tool_name = routes[name]
        tool = next(t for t in server.tools if t["name"] == tool_name)
        schema = compact_schema(tool.get("inputSchema") or {"type": "object", "properties": {}})
        result.append({"name": name, "description": str(tool.get("description") or "")[:520], "parameters": schema})
    if remote and "cloudflare__execute" in routes:
        result.append({"name": CLOUDFLARE_INVENTORY, "description":
                       "List Cloudflare accounts, DNS zones, Workers, Pages, D1 databases or DNS records. "
                       "For Workers, Pages or D1, get account_id from accounts first. For DNS, get zone_id from zones first.",
                       "parameters": {"type": "object", "properties": {
                           "resource": {"type": "string", "enum": list(RESOURCES)},
                           "account_id": {"type": "string"}, "zone_id": {"type": "string"}},
                           "required": ["resource"]}})
    return result + EDIT if space else result

def run_tool(hub, name, args, project, remote, cancel, space=None):
    args = args if isinstance(args, dict) else {}
    if space and (name in WORKSPACE or name in {entry["name"] for entry in EDIT}):
        from serve.company_workspaces import tool
        start = time.monotonic()
        try:
            data = tool(space, name, args)
            text = json.dumps(data, ensure_ascii=False)
            ok = True
        except (ValueError, KeyError, TypeError, OSError) as exc:
            text, ok = str(exc)[:650], False
        return {"ok": ok, "text": text[:10000], "chars": len(text), "truncated": len(text) > 10000,
                "ms": int((time.monotonic() - start) * 1000), "server": "workspace", "tool": name}
    if project and name in WORKSPACE:
        return hub.call(name, {**args, "name": project}, cancel)
    if remote and name in REMOTE:
        return hub.call(name, args, cancel)
    if remote and name == CLOUDFLARE_INVENTORY:
        start = time.monotonic()
        resource = args.get("resource")
        path = RESOURCES.get(resource) if isinstance(resource, str) else None
        account, zone = args.get("account_id"), args.get("zone_id")
        valid = lambda value: isinstance(value, str) and re.fullmatch(r"[a-fA-F0-9]{32}", value)
        if path and ("{account}" not in path or valid(account)) and ("{zone}" not in path or valid(zone)):
            path = path.format(account=account, zone=zone)
            code = ("async () => { const r = await cloudflare.request({method: 'GET', path: " +
                    json.dumps(path) + "}); const rows = r.result; return Array.isArray(rows) ? " +
                    "rows.slice(0, 20).map(x => ({id: x.id, name: x.name, type: x.type, status: x.status, " +
                    "content: x.content, modified_on: x.modified_on})) : rows; }")
            payload = {"code": code}
            if valid(account):
                payload["account_id"] = account
            result = hub.call("cloudflare__execute", payload, cancel)
            return {**result, "tool": "list_resources"}
        text = "error: indica un recurso admitido y su ID de cuenta o zona cuando corresponda"
        return {"ok": False, "text": text, "chars": len(text), "truncated": False,
                "ms": int((time.monotonic() - start) * 1000), "server": "cloudflare", "tool": "list_resources"}
    text = "error: herramienta no disponible para este encargo"
    return {"ok": False, "text": text, "chars": len(text), "truncated": False,
            "ms": 0, "server": None, "tool": name}
