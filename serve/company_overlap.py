"""Identify related Git proposals and keep Inés's review tied to their exact revisions."""
import hashlib
import json
import os
import secrets
import threading


LOCK = threading.RLock()
REVIEWING = set()
ACTIVE_STATES = {"pending", "committed", "pushed"}
VERDICTS = {"compatibles", "requiere_cambios", "inconclusa"}


def digest(value):
    source = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(source.encode()).hexdigest()


def group(meta, proposals):
    if meta.get("archived") or meta["state"] not in ACTIVE_STATES:
        return None
    pool = {entry["id"]: entry for entry in proposals if entry["source"] == meta["source"]
            and not entry.get("archived") and entry["state"] in ACTIVE_STATES}
    pool[meta["id"]] = meta
    owners = {}
    for entry in pool.values():
        if entry["state"] != "pushed":
            for path in entry.get("paths", []):
                owners.setdefault(path.casefold(), set()).add(entry["id"])
    relevant = [entries for entries in owners.values() if len({pool[key]["employee"] for key in entries}) > 1]
    members = {meta["id"]}
    while True:
        runs = {pool[key]["runId"] for key in members}
        related = members | {key for key, entry in pool.items() if entry["runId"] in runs}
        for entries in relevant:
            if members.intersection(entries):
                related.update(entries)
        if related == members:
            break
        members = related
    if len(members) < 2:
        return None
    related = [pool[key] for key in sorted(members)]
    shared = {}
    for entry in related:
        for path in entry.get("paths", []):
            shared.setdefault(path.casefold(), {})[entry["id"]] = path
    files = [{"path": next(iter(entries.values())), "proposals": entries}
             for _, entries in sorted(shared.items()) if len({pool[key]["employee"] for key in entries}) > 1]
    evidence = [{key: entry.get(key) for key in ("id", "employee", "branch", "base", "tree", "paths", "checks")}
                for entry in related]
    return {"fingerprint": digest({"combined": 1, "proposals": evidence}), "proposals": related, "files": files}


def current(directory, bundle):
    fingerprint = bundle["fingerprint"]
    with LOCK:
        if fingerprint in REVIEWING:
            return {"state": "reviewing"}
        file = directory / (fingerprint + ".json")
        if file.is_file():
            return json.loads(file.read_text(encoding="utf-8"))
    return {"state": "required"}


def public(directory, bundle):
    if not bundle:
        return None
    return {**current(directory, bundle), "fingerprint": bundle["fingerprint"],
            "files": [{"path": item["path"], "proposals": sorted(item["proposals"])} for item in bundle["files"]],
            "proposals": [{key: proposal[key] for key in ("id", "employee", "branch")}
                          for proposal in bundle["proposals"]]}


def review(directory, bundle, analyze, *, repeat=False):
    fingerprint = bundle["fingerprint"]
    with LOCK:
        previous = current(directory, bundle)
        if previous["state"] == "reviewing" or (previous["state"] == "done" and not repeat):
            return previous
        REVIEWING.add(fingerprint)
    try:
        try:
            result = analyze(bundle)
            verdict, summary = result.get("verdict"), result.get("summary")
            if verdict not in VERDICTS or not isinstance(summary, str) or not summary.strip() or len(summary) > 4500:
                raise ValueError("Inés devolvió una revisión incompleta.")
            record = {"state": "done", "verdict": verdict, "summary": summary.strip(), "combined": result["combined"],
                      "reviewId": secrets.token_hex(16), "narrator": result.get("narrator", "Inés")}
        except (OSError, ValueError) as exc:
            record = {"state": "error", "reason": str(exc)[:550]}
        with LOCK:
            directory.mkdir(parents=True, exist_ok=True)
            temporary = directory / (fingerprint + ".tmp")
            temporary.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            os.replace(temporary, directory / (fingerprint + ".json"))
    finally:
        with LOCK:
            REVIEWING.discard(fingerprint)
    return record
