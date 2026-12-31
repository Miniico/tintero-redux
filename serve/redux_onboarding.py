"""Find and reuse a configured local Tintero installation on Windows."""

import argparse
import json
import os
import re
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile


PROFILE_LIMIT = 1024 * 1024
SHARD = re.compile(r"(.*)-(\d{5})-of-(\d{5})\.gguf", re.IGNORECASE)
ENGINE_NAMES = {"tintero.exe", "maya.exe"}
VISION_NAMES = {"tintero-vision.exe", "maya-vision.exe"}
PROFILE_SETTINGS = {
    "args", "backend", "context_policy", "env", "fit_max_tokens", "gpu", "idle_unload_s",
    "lib_dirs", "lora_cache_mib", "lora_directory", "model_management", "model_name",
    "performance_profile", "qwen_performance_profiles", "reasoning_effort", "sampling",
    "thinking_budget", "tokenizer", "tokenizer_from_model", "vision",
}
ENGINE_ENV = re.compile(r"(?:TINTERO_|MAYA_|STRATA_)(?:QWEN4_|PAR_MAX$)|IK2_")
SECRET_NAME = re.compile(r"(?:^|_)(?:API_KEY|AUTH|PASSWORD|SECRET|ACCESS_TOKEN)(?:_|$)", re.IGNORECASE)


def local(base, value):
    if not isinstance(value, str) or not value.strip() or "://" in value:
        raise ValueError("The profile must reference a local file or folder.")
    path = (base / value).resolve()
    if str(path).startswith(("\\\\", "//")):
        raise ValueError("Network paths are unavailable offline.")
    return path


def executable(base, value, names):
    path = local(base, value)
    if not path.suffix:
        path = path.with_suffix(".exe")
    if path.name.casefold() not in names or not path.is_file():
        raise ValueError(f"Tintero executable missing or unsupported: {path.name}")
    return path


def gguf(path):
    try:
        with path.open("rb") as stream:
            if stream.read(4) == b"GGUF":
                return path
    except OSError:
        pass
    raise ValueError(f"GGUF file missing or invalid: {path.name}")


def model_files(model):
    shard = SHARD.fullmatch(model.name)
    if not shard:
        return [gguf(model)]
    stem, index, total = shard.groups()
    if index != "00001" or not 1 <= int(total) <= 256:
        raise ValueError("Select a profile pointing to the first shard of a complete GGUF model.")
    return [gguf(model.with_name(f"{stem}-{i:05d}-of-{total}{model.suffix}"))
            for i in range(1, int(total) + 1)]


def settings(value):
    if isinstance(value, list):
        return [settings(item) for item in value]
    if isinstance(value, dict):
        return {key: (engine_environment(item) if key == "env" else settings(item))
                for key, item in value.items() if not SECRET_NAME.search(key)}
    return value


def engine_environment(value):
    return {key: val for key, val in value.items()
            if ENGINE_ENV.match(key) and not SECRET_NAME.search(key)
            and isinstance(val, (str, bool, int, float))} if isinstance(value, dict) else {}


def normalize(raw, base):
    cwd = local(base, raw.get("cwd") or ".")
    engine = executable(cwd, raw.get("exe"), ENGINE_NAMES)
    if raw.get("backend") not in (None, "cuda", "hip", "cpu"):
        raise ValueError("This Tintero backend is unsupported on Windows.")
    args = raw.get("args")
    if not isinstance(args, list) or not all(isinstance(arg, str) for arg in args) or "--model" not in args:
        raise ValueError("The profile does not select a local GGUF model.")
    model_index = args.index("--model") + 1
    if model_index == len(args):
        raise ValueError("The profile has no model after --model.")
    model = local(cwd, args[model_index])
    files = model_files(model)
    config = settings({key: value for key, value in raw.items() if key in PROFILE_SETTINGS})
    config.update(cwd=str(cwd), exe=str(engine))
    config["args"][model_index] = str(model)
    if raw.get("tokenizer_from_model") is not True:
        tokenizer = local(cwd, raw.get("tokenizer"))
        if not (tokenizer / "vocab.json").is_file():
            raise ValueError("The local tokenizer is missing vocab.json.")
        config["tokenizer"] = str(tokenizer)
    if raw.get("vision"):
        vision = raw["vision"]
        if not isinstance(vision, dict):
            raise ValueError("The vision settings are invalid.")
        config["vision"] = {key: vision[key] for key in ("gpu", "threads") if key in vision}
        config["vision"]["exe"] = str(executable(cwd, vision.get("exe"), VISION_NAMES))
        config["vision"]["mmproj"] = str(gguf(local(cwd, vision.get("mmproj"))))
    for key in ("tokenizer", "lora_directory"):
        if config.get(key):
            config[key] = str(local(cwd, config[key]))
    if config.get("lib_dirs"):
        config["lib_dirs"] = [str(local(cwd, path)) for path in config["lib_dirs"]]
    return config, {"model": model.name, "engine": str(engine), "backend": raw.get("backend") or "Tintero",
                    "vision": bool(config.get("vision")), "bytes": sum(path.stat().st_size for path in files)}


def read_profile(source):
    source = local(Path.cwd(), source)
    with source.open("rb") as stream:
        payload = stream.read(PROFILE_LIMIT + 1)
    if len(payload) > PROFILE_LIMIT:
        raise ValueError("The profile is larger than 1 MiB.")
    raw = json.loads(payload.decode("utf-8-sig"))
    if not isinstance(raw, dict):
        raise ValueError("The Tintero profile must be a JSON object.")
    errors = []
    # Upstream presets live under docs/ but resolve paths from the Tintero root.
    for base in list(source.parents)[:5]:
        try:
            config, summary = normalize(raw, base)
            return config, {"path": str(source), **summary}
        except (ValueError, OSError) as exc:
            errors.append(exc)
    raise ValueError(str(errors[0]))


def profile_paths(roots):
    for value in roots:
        try:
            root = local(Path.cwd(), value)
            if root.is_file() and root.suffix.lower() == ".json":
                yield root
            elif root.is_dir():
                locations = [root, root / "config", root / "profiles", root / "docs" / "qwen4",
                             root / "docs" / "inkling2-mini"]
                locations.extend(p for p in root.glob("*tintero*") if p.is_dir())
                for location in locations:
                    files = location.glob("*.json")
                    yield from sorted(files, key=lambda p: (p.name not in {"redux.local.json", "coding-vision.json"}, p.name))
        except (ValueError, OSError, RuntimeError):
            continue


def discover(roots):
    profiles = []
    seen = set()
    for path in profile_paths(roots):
        key = os.path.normcase(str(path))
        if key in seen:
            continue
        seen.add(key)
        try:
            _, summary = read_profile(str(path))
        except (ValueError, OSError, TypeError, RuntimeError):
            continue
        profiles.append(summary)
        if len(profiles) == 30:
            break
    return profiles


def install_profile(config, destination):
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=destination.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(config, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.close()
            # Windows rename fails if the destination already exists. Never replace a saved profile.
            if os.name == "nt":
                temporary.rename(destination)
            else:
                os.link(temporary, destination)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--discover", nargs="*")
    parser.add_argument("--inspect")
    parser.add_argument("--import-profile")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        if args.discover is not None:
            print(json.dumps(discover(args.discover)))
        elif args.inspect or (args.import_profile and args.output):
            config, summary = read_profile(args.inspect or args.import_profile)
            if args.import_profile:
                install_profile(config, args.output)
            print(json.dumps(summary))
        else:
            parser.error("Choose --discover, --inspect, or --import-profile with --output.")
    except (ValueError, OSError, TypeError, RuntimeError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
