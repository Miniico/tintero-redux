"""Repeatable local profile comparison with bounded, deterministic code checks."""
import ast
from concurrent.futures import ThreadPoolExecutor
import json
import re
import secrets
import statistics
import threading
import time
import urllib.request

CASES = (
    ("clamp", ("value", "low", "high"),
     "Return low if value is below low, high if above high, otherwise value.",
     (((-2, 0, 7), 0), ((9, 0, 7), 7), ((4, 0, 7), 4), ((0, 0, 7), 0), ((-4, -7, -3), -4))),
    ("overlap", ("a", "b", "c", "d"),
     "Return the length of the intersection of half-open intervals [a,b) and [c,d).",
     (((0, 5, 3, 10), 2), ((0, 3, 3, 7), 0), ((0, 9, 2, 4), 2), ((-8, -3, -6, 0), 3), ((8, 8, 1, 9), 0))),
)
SAFE_NODES = (
    ast.Expression, ast.Constant, ast.Name, ast.Load, ast.Call, ast.BinOp, ast.UnaryOp, ast.Compare, ast.IfExp,
    ast.BoolOp, ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod, ast.UAdd, ast.USub, ast.Not,
    ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.Eq, ast.NotEq, ast.And, ast.Or,
)
BUILTINS = {"max": max, "min": min, "abs": abs}


def grade(text, case):
    name, args, _, tests = case
    code = re.fullmatch(r"```(?:python|py)?\s*\n(.*?)\n```", text.strip(), re.DOTALL)
    if len(text) > 4000:
        return 0
    try:
        tree = ast.parse(code.group(1) if code else text.strip())
        if len(tree.body) != 1 or not isinstance(fn := tree.body[0], ast.FunctionDef):
            return 0
        signature = fn.args
        if (fn.name != name or fn.decorator_list or fn.returns or getattr(fn, "type_params", ())
                or signature.posonlyargs or signature.kwonlyargs or signature.vararg or signature.kwarg
                or signature.defaults or any(arg.annotation for arg in signature.args)
                or tuple(arg.arg for arg in signature.args) != args
                or len(fn.body) != 1 or not isinstance(fn.body[0], ast.Return)):
            return 0
        expression = ast.Expression(fn.body[0].value)
        nodes = list(ast.walk(expression))
        if len(nodes) > 96:
            return 0
        for node in nodes:
            if not isinstance(node, SAFE_NODES):
                return 0
            if isinstance(node, ast.Name) and node.id not in (*args, *BUILTINS):
                return 0
            if isinstance(node, ast.Constant) and (type(node.value) is not int or abs(node.value) > 1000000):
                return 0
            if isinstance(node, ast.Call) and (not isinstance(node.func, ast.Name) or node.func.id not in BUILTINS):
                return 0
        compiled = compile(expression, "<redux-benchmark>", "eval")
    except (SyntaxError, ValueError, TypeError, RecursionError):
        return 0
    passed = 0
    for values, expected in tests:
        try:
            actual = eval(compiled, {"__builtins__": BUILTINS}, dict(zip(args, values)))
            passed += type(actual) is int and actual == expected
        except (ArithmeticError, TypeError, ValueError):
            continue
    return passed


class Comparison:
    def __init__(self, service, history):
        self.service = service
        self.history = history
        self.lock = threading.Lock()
        self.token = ""
        self.state = {"state": "idle", "results": [], "available": {"team", "speed"} <= set(service.performance_profiles)}
        if history.is_file():
            try:
                self.state["last"] = json.loads(history.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def start(self, port):
        with self.lock:
            if self.token or not self.state["available"]:
                raise ValueError("La comparación ya está en marcha o faltan los perfiles Equipo y Velocidad.")
            settings = self.service.context_limits()
            live = self.service.metrics()["live"]
            if (settings.get("performance_profile") not in ("team", "speed") or live["state"] != "idle"
                    or live["active"] or live.get("queued") or live.get("media_preparation")
                    or (settings.get("reload") or {}).get("state") in ("running", "waiting")):
                raise ValueError("Espera a que el modelo termine el trabajo y selecciona Equipo o Velocidad.")
            self.token = secrets.token_urlsafe(24)
            self.state.update(state="running", results=[], error=None, phase="Preparando la comparación")
            threading.Thread(target=self.run, args=(port, settings), daemon=True, name="redux-benchmark").start()
        return self.snapshot()

    def switch(self, profile, context):
        settings = self.service.context_limits()
        if settings["performance_profile"] == profile and settings["context"] == context:
            return
        self.service.set_context(context, profile, persist=False)
        # A reload owns the engine until it finishes. Always wait for it before restoring the original profile.
        while True:
            reload = self.service.context_limits()["reload"]
            if reload["state"] not in ("running", "waiting"):
                if reload["state"] != "done":
                    raise ValueError(reload.get("error") or "El motor no pudo cargar el perfil.")
                return
            time.sleep(.25)

    def probe(self, port, prompt, maximum):
        request = urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions",
            data=json.dumps({"model": self.service.model, "messages": [{"role": "user", "content": prompt}],
                             "stream": True, "reasoning_effort": "none", "temperature": 0, "max_tokens": maximum}).encode(),
            headers={"Content-Type": "application/json", "X-Redux-Benchmark": self.token,
                     **({"Authorization": "Bearer " + self.service.api_key} if self.service.api_key else {})})
        started = time.monotonic()
        first = None
        content, usage, finish = [], None, None
        with urllib.request.urlopen(request, timeout=100) as response:
            for line in response:
                if not line.startswith(b"data:") or line.strip() == b"data: [DONE]":
                    continue
                event = json.loads(line[5:])
                if "error" in event:
                    raise ValueError(event["error"].get("message", "Falló una petición de prueba."))
                for choice in event.get("choices", []):
                    delta = choice.get("delta", {})
                    fragment = delta.get("content") or ""
                    if first is None and (fragment or delta.get("reasoning_content")):
                        first = time.monotonic()
                    content.append(fragment)
                    finish = choice.get("finish_reason") or finish
                usage = event.get("usage") or usage
        if first is None or usage is None or finish is None:
            raise ValueError("La prueba no recibió una generación completa con métricas.")
        duration = time.monotonic() - started
        return {"text": "".join(content), "first": first - started, "elapsed": duration,
                "tokens": usage["completion_tokens"], "prompt_tokens": usage["prompt_tokens"]}

    def profile(self, port, profile):
        self.probe(port, "Return the single word ready.", 12)
        samples = []
        stop = threading.Event()

        def watch():
            while not stop.is_set():
                telemetry = getattr(self.service, "telemetry", None)
                if telemetry is not None:
                    used = telemetry.snapshot()["now"].get("gpu_mem_used")
                    if isinstance(used, (int, float)):
                        samples.append(used)
                stop.wait(.25)

        def test(case):
            name, args, task, tests = case
            prompt = (f"Write only a Python function {name}({', '.join(args)}). {task} "
                      "Use a single return expression. You may use min, max or abs. No imports, annotations or extra code.")
            probe = self.probe(port, prompt, 180)
            return {**{key: value for key, value in probe.items() if key != "text"}, "case": name,
                    "passed": grade(probe["text"], case), "tests": len(tests)}

        sampler = threading.Thread(target=watch, daemon=True)
        sampler.start()
        started = time.monotonic()
        try:
            with ThreadPoolExecutor(max_workers=len(CASES)) as workers:
                results = list(workers.map(test, CASES))
        finally:
            stop.set()
            sampler.join(timeout=2)
        elapsed = time.monotonic() - started
        return {"profile": profile, "cases": results, "elapsed": elapsed, "first": statistics.median(test["first"] for test in results),
                "tokensPerSecond": sum(test["tokens"] for test in results) / elapsed,
                "peakVram": max(samples, default=None), "passed": sum(test["passed"] for test in results),
                "tests": sum(test["tests"] for test in results)}

    def run(self, port, settings):
        original, context = settings["performance_profile"], settings["context"]
        results, error = [], None
        try:
            for name in (original, "speed" if original == "team" else "team"):
                with self.lock:
                    self.state["phase"] = "Midiendo " + ("Equipo" if name == "team" else "Velocidad")
                self.switch(name, context)
                results.append(self.profile(port, name))
                with self.lock:
                    self.state["results"] = list(results)
        except Exception as exc:
            error = str(exc)
        finally:
            try:
                self.switch(original, context)
            except Exception:
                error = (error + " " if error else "") + "No se pudo restaurar el perfil original."
            report = {"time": time.time(), "model": self.service.model, "context": context, "results": results, "error": error}
            try:
                self.history.parent.mkdir(parents=True, exist_ok=True)
                temporary = self.history.with_suffix(".tmp")
                temporary.write_text(json.dumps(report), encoding="utf-8")
                temporary.replace(self.history)
            except OSError as exc:
                error = error or str(exc)
            with self.lock:
                self.token = ""
                self.state.update(state="error" if error else "done", error=error, last=report, phase="")
