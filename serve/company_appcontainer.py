"""Run a test process in a fresh Windows AppContainer without network capabilities."""
import ctypes as C
import contextlib
import os
import subprocess
import threading
import time
import uuid
from ctypes import wintypes as W
from pathlib import Path

DRIVE_LOCK = threading.Lock()


class SecurityCapabilities(C.Structure):
    _fields_ = [("package", W.LPVOID), ("capabilities", W.LPVOID), ("count", W.DWORD), ("reserved", W.DWORD)]


class StartupInfo(C.Structure):
    _fields_ = [("size", W.DWORD), ("reserved", W.LPWSTR), ("desktop", W.LPWSTR), ("title", W.LPWSTR),
                ("x", W.DWORD), ("y", W.DWORD), ("width", W.DWORD), ("height", W.DWORD),
                ("cols", W.DWORD), ("rows", W.DWORD), ("fill", W.DWORD), ("flags", W.DWORD),
                ("show", W.WORD), ("reserved_size", W.WORD), ("reserved_data", W.LPVOID),
                ("stdin", W.HANDLE), ("stdout", W.HANDLE), ("stderr", W.HANDLE)]


class StartupInfoEx(C.Structure):
    _fields_ = [("startup", StartupInfo), ("attributes", W.LPVOID)]


class ProcessInfo(C.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]


class BasicLimits(C.Structure):
    _fields_ = [("process_time", C.c_longlong), ("job_time", C.c_longlong), ("flags", W.DWORD),
                ("min_working_set", C.c_size_t), ("max_working_set", C.c_size_t), ("process_count", W.DWORD),
                ("affinity", C.c_size_t), ("priority", W.DWORD), ("schedule", W.DWORD)]


class JobLimits(C.Structure):
    _fields_ = [("basic", BasicLimits), ("io", C.c_ulonglong * 6),
                ("process_memory", C.c_size_t), ("job_memory", C.c_size_t),
                ("peak_process_memory", C.c_size_t), ("peak_job_memory", C.c_size_t)]


def api(library, name, returns, *args):
    function = getattr(library, name)
    function.restype = returns
    function.argtypes = args
    return function


def verify(ok, purpose):
    if not ok:
        raise OSError(f"{purpose}: {C.WinError(C.get_last_error())}")


@contextlib.contextmanager
def stage_drive(stage):
    """Expose the disposable directory as its own root for Windows path canonicalization."""
    kernel = C.WinDLL("kernel32", use_last_error=True)
    query = api(kernel, "QueryDosDeviceW", W.DWORD, W.LPCWSTR, W.LPWSTR, W.DWORD)
    define = api(kernel, "DefineDosDeviceW", W.BOOL, W.DWORD, W.LPCWSTR, W.LPCWSTR)
    target = "\\??\\" + str(stage.resolve())
    with DRIVE_LOCK:
        buffer = C.create_unicode_buffer(32768)
        drive = None
        for letter in "ZYXWVUTSR":
            candidate = letter + ":"
            if not query(candidate, buffer, len(buffer)) and C.get_last_error() == 2:
                verify(define(0x9, candidate, target), "Asignar una raíz temporal a la prueba Java")
                drive = candidate
                break
        if drive is None:
            raise OSError("No queda una letra de unidad libre para la prueba Java.")
    try:
        yield Path(drive + "\\")
    finally:
        with DRIVE_LOCK:
            verify(define(0xF, drive, target), "Liberar la raíz temporal de la prueba Java")


def acl(root, sid, writable):
    icacls = str(Path(os.environ["SystemRoot"]) / "System32" / "icacls.exe")
    permission = "(M)" if writable else "(RX)"
    args = [icacls, str(root), "/grant", f"*{sid}:(OI)(CI){permission}"]
    if writable:
        args += ["/setintegritylevel", "(OI)(CI)L"]
    result = subprocess.run(args + ["/Q"], capture_output=True, timeout=30, creationflags=0x08000000)
    if result.returncode:
        raise OSError("No se pudieron conceder permisos temporales al AppContainer. " +
                      (result.stderr or result.stdout).decode("utf-8", "replace")[:400])


def launch(kernel, sid, executable, args, project, scratch, output, timeout, variables, process_limit):
    import msvcrt

    pointer = W.LPVOID
    handle = W.HANDLE
    size = C.c_size_t
    init = api(kernel, "InitializeProcThreadAttributeList", W.BOOL, pointer, W.DWORD, W.DWORD, C.POINTER(size))
    update = api(kernel, "UpdateProcThreadAttribute", W.BOOL,
                 pointer, W.DWORD, size, pointer, size, pointer, C.POINTER(size))
    delete = api(kernel, "DeleteProcThreadAttributeList", None, pointer)
    create = api(kernel, "CreateProcessW", W.BOOL, W.LPCWSTR, W.LPWSTR, pointer, pointer, W.BOOL, W.DWORD,
                 pointer, W.LPCWSTR, C.POINTER(StartupInfoEx), C.POINTER(ProcessInfo))
    close = api(kernel, "CloseHandle", W.BOOL, handle)
    create_job = api(kernel, "CreateJobObjectW", handle, pointer, W.LPCWSTR)
    configure_job = api(kernel, "SetInformationJobObject", W.BOOL, handle, W.DWORD, pointer, W.DWORD)
    assign = api(kernel, "AssignProcessToJobObject", W.BOOL, handle, handle)
    resume = api(kernel, "ResumeThread", W.DWORD, handle)
    terminate = api(kernel, "TerminateProcess", W.BOOL, handle, W.UINT)
    wait = api(kernel, "WaitForSingleObject", W.DWORD, handle, W.DWORD)
    get_exit = api(kernel, "GetExitCodeProcess", W.BOOL, handle, C.POINTER(W.DWORD))

    attributes_count = 3 if process_limit == 1 else 2
    length = size()
    init(None, attributes_count, 0, C.byref(length))
    verify(length.value, "Preparar los atributos de aislamiento")
    attributes = C.create_string_buffer(length.value)
    verify(init(attributes, attributes_count, 0, C.byref(length)), "Inicializar los atributos de aislamiento")
    proc = ProcessInfo()
    job = None
    try:
        caps = SecurityCapabilities(sid, None, 0, 0)
        verify(update(attributes, 0, 0x20009, C.byref(caps), C.sizeof(caps), None, None),
               "Aplicar el AppContainer sin capacidades")
        if process_limit == 1:
            child_policy = W.DWORD(1)
            verify(update(attributes, 0, 0x2000e, C.byref(child_policy), C.sizeof(child_policy), None, None),
                   "Impedir la creación de procesos externos")
        with (output.open("wb") as stream, open(os.devnull, "rb") as stdin):
            handles = (handle * 2)(msvcrt.get_osfhandle(stdin.fileno()), msvcrt.get_osfhandle(stream.fileno()))
            os.set_handle_inheritable(handles[0], True)
            os.set_handle_inheritable(handles[1], True)
            try:
                verify(update(attributes, 0, 0x20002, C.byref(handles), C.sizeof(handles), None, None),
                       "Limitar los identificadores heredados")
                start = StartupInfoEx()
                start.attributes = C.cast(attributes, pointer)
                start.startup.size = C.sizeof(start)
                start.startup.flags = 0x100
                start.startup.stdin, start.startup.stdout, start.startup.stderr = handles[0], handles[1], handles[1]
                env = {"SystemRoot": os.environ["SystemRoot"], "SystemDrive": os.environ.get("SystemDrive", "C:"),
                       "PATH": str(executable.parent), "TEMP": str(scratch), "TMP": str(scratch),
                       **{key: os.environ[key] for key in ("LOCALAPPDATA", "APPDATA", "USERPROFILE")}, **variables}
                command = C.create_unicode_buffer(subprocess.list2cmdline([str(executable), *args]))
                block = C.create_unicode_buffer("\0".join(key + "=" + value for key, value in sorted(env.items())) + "\0\0")
                flags = 0x00080000 | 0x8 | 0x400 | 0x4
                verify(create(str(executable), command, None, None, True, flags, block, str(project),
                              C.byref(start), C.byref(proc)), "Iniciar las pruebas confinadas")
            finally:
                os.set_handle_inheritable(handles[0], False)
                os.set_handle_inheritable(handles[1], False)
        job = create_job(None, None)
        verify(job, "Crear el límite del proceso")
        limits = JobLimits()
        limits.basic.flags = 0x2000 | 0x8 | 0x100 | 0x200
        limits.basic.process_count = process_limit
        limits.process_memory = (768 if process_limit == 1 else 1536) * 1024 * 1024
        limits.job_memory = (1024 if process_limit == 1 else 2560) * 1024 * 1024
        verify(configure_job(job, 9, C.byref(limits), C.sizeof(limits)), "Limitar memoria y subprocesos")
        verify(assign(job, proc.process), "Vincular las pruebas al límite del proceso")
        verify(resume(proc.thread) != 0xffffffff, "Arrancar el proceso de pruebas")
        deadline = time.monotonic() + timeout
        while True:
            result = wait(proc.process, 150)
            if result == 0:
                code = W.DWORD()
                verify(get_exit(proc.process, C.byref(code)), "Consultar el resultado de pruebas")
                return code.value, ""
            if result != 258:
                verify(False, "Esperar al proceso de pruebas")
            if time.monotonic() >= deadline:
                return None, "Las pruebas superaron el tiempo máximo del entorno aislado."
            if output.stat().st_size > 1024 * 1024:
                return None, "La salida de las pruebas superó el límite de 1 MiB."
    finally:
        if job:
            close(job)
        if proc.process:
            terminate(proc.process, 1)
            wait(proc.process, 3000)
            close(proc.process)
        if proc.thread:
            close(proc.thread)
        delete(attributes)


def run(stage, executable, args, project, timeout=90, *, variables=None, writable=(), process_limit=1, drive=None):
    if os.name != "nt":
        raise OSError("El ejecutor aislado necesita Windows AppContainer.")
    if not 1 <= process_limit <= 8:
        raise ValueError("Límite de procesos no válido para las pruebas.")
    for path in (project, *writable):
        if not path.is_dir() or path.resolve() != path or not path.is_relative_to(stage) or path == stage:
            raise ValueError("El acceso de escritura debe quedar dentro de la copia aislada.")
    kernel = C.WinDLL("kernel32", use_last_error=True)
    userenv = C.WinDLL("userenv", use_last_error=True)
    advapi = C.WinDLL("advapi32", use_last_error=True)
    create_profile = api(userenv, "CreateAppContainerProfile", C.c_long, W.LPCWSTR, W.LPCWSTR, W.LPCWSTR,
                         W.LPVOID, W.DWORD, C.POINTER(W.LPVOID))
    delete_profile = api(userenv, "DeleteAppContainerProfile", C.c_long, W.LPCWSTR)
    convert = api(advapi, "ConvertSidToStringSidW", W.BOOL, W.LPVOID, C.POINTER(W.LPWSTR))
    free = api(advapi, "FreeSid", W.LPVOID, W.LPVOID)
    free_string = api(kernel, "LocalFree", W.HLOCAL, W.HLOCAL)
    name = "Tintero.Empresa.Tests." + uuid.uuid4().hex
    raw_sid = W.LPVOID()
    result = create_profile(name, "Tintero Empresa", "Proceso aislado de pruebas", None, 0, C.byref(raw_sid))
    if result != 0:
        raise OSError(f"AppContainer no pudo crear la identidad de pruebas (0x{result & 0xffffffff:08x}).")
    try:
        sid = W.LPWSTR()
        verify(convert(raw_sid, C.byref(sid)), "Obtener los permisos del AppContainer")
        try:
            acl(stage, sid.value, False)
            scratch = stage / "temp"
            scratch.mkdir(exist_ok=True)
            acl(project, sid.value, True)
            acl(scratch, sid.value, True)
            for path in writable:
                acl(path, sid.value, True)
        finally:
            free_string(C.cast(sid, W.HLOCAL))
        output = stage / "output.log"
        if drive is not None:
            executable, project, scratch = (drive / path.relative_to(stage) for path in (executable, project, scratch))
        code, problem = launch(kernel, raw_sid, executable, args, project, scratch, output, timeout,
                               variables or {}, process_limit)
        with output.open("rb") as stream:
            text = stream.read(1024 * 1024)
        return code, problem, text.decode("utf-8", "replace")
    finally:
        free(raw_sid)
        delete_profile(name)
