"""Launch Maven and Gradle using app-owned, offline Java runtimes."""
import os
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

from serve import company_appcontainer


ROOT = Path(__file__).resolve().parents[1] / "company-runtimes"
JDK = "jdk-17.0.21.1+2"
MAVEN = "apache-maven-3.9.9"
GRADLE = "gradle-8.14.4"
GRADLE_TEMP_CLASS = "org/gradle/api/internal/file/temp/TempFiles.class"


def maven_args(distribution, project, repository, settings):
    boot = next((distribution / "boot").glob("plexus-classworlds-*.jar"), None)
    if boot is None:
        raise OSError("No se encontró el iniciador oficial de Maven.")
    return [
        "-Dmaven.home=" + str(distribution),
        "-Dmaven.multiModuleProjectDirectory=" + str(project),
        "-Dclassworlds.conf=" + str(distribution / "bin/m2.conf"),
        "-cp", str(boot), "org.codehaus.plexus.classworlds.launcher.Launcher",
        "--batch-mode", "--no-transfer-progress", "--settings", str(settings),
        "-Dmaven.repo.local=" + str(repository),
    ]


def install(stage, kind):
    tool = MAVEN if kind == "maven" else GRADLE
    jdk = stage / "jdk"
    distribution = stage / kind
    executable = jdk / "bin/java.exe"
    for source, target in ((ROOT / JDK, jdk), (ROOT / tool, distribution)):
        if not source.is_dir():
            raise OSError(f"Falta la distribución local {source.name}.")
        shutil.copytree(source, target)
    if kind == "gradle":
        prepare_gradle(stage, jdk, distribution)
    return executable, jdk, distribution


def prepare_gradle(stage, jdk, distribution):
    # File.createTempFile queries the volume root on Windows. The mapped test
    # directory is not a volume, so use NIO in Gradle's temporary copy only.
    java = jdk / "bin"
    source = Path(__file__).with_name("TempFiles.java")
    library = distribution / "lib" / (GRADLE.replace("gradle-", "gradle-file-temp-") + ".jar")
    classes = stage / "gradle-compatibility"
    classes.mkdir()
    env = {"SystemRoot": os.environ["SystemRoot"], "PATH": str(java),
           "TEMP": str(classes), "TMP": str(classes)}
    commands = (
        [java / "javac.exe", "--release", "8", "-proc:none", "-d", classes, source],
        [java / "jar.exe", "--update", "--file", library, "-C", classes, GRADLE_TEMP_CLASS],
    )
    for command in commands:
        completed = subprocess.run(command, cwd=classes, env=env, capture_output=True, timeout=20)
        if completed.returncode:
            raise OSError("No se pudo preparar la compatibilidad de Gradle con AppContainer.")


def cache_dirs(stage):
    home = stage / "java-home"
    home.mkdir()
    repository = home / "maven-repository"
    distribution_cache = home / "gradle"
    source = ROOT / "maven-repository"
    if source.is_dir():
        shutil.copytree(source, repository)
    else:
        repository.mkdir()
    distribution_cache.mkdir()
    modules = ROOT / "gradle-cache" / "modules-2"
    if modules.is_dir():
        cache = distribution_cache / "caches" / "modules-2"
        shutil.copytree(modules, cache, ignore=shutil.ignore_patterns("*.lock", "gc.properties"))
    return home, repository, distribution_cache


def maven_report(output):
    results = re.findall(r"Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)", output)
    if not results:
        return None
    total, _, _, skipped = map(int, results[-1])
    return total, skipped


def gradle_report(project):
    suites = []
    for report in project.rglob("TEST-*.xml"):
        if "test-results" not in report.parts or report.stat().st_size > 1024 * 1024:
            continue
        try:
            root = ET.parse(report).getroot()
            if root.tag == "testsuite":
                suites.append((int(root.get("tests", 0)), int(root.get("skipped", 0))))
        except (OSError, ValueError, ET.ParseError):
            continue
    if suites:
        return sum(entry[0] for entry in suites), sum(entry[1] for entry in suites)
    return None


def run(stage, project, kind, timeout, install_python):
    exe, jdk, distribution = install(stage, kind)
    home, repository, gradle_home = cache_dirs(stage)
    settings = stage / "maven-settings.xml"
    settings.write_text("<settings/>", encoding="utf-8")
    with company_appcontainer.stage_drive(stage) as drive:
        def mapped(path):
            return drive / path.relative_to(stage)

        init = ["-Xmx512m", "-Dfile.encoding=UTF-8", "-Duser.home=" + str(mapped(home)),
                "-Djava.io.tmpdir=" + str(drive / "temp")]
        env = {"JAVA_HOME": str(mapped(jdk)), "GRADLE_USER_HOME": str(mapped(gradle_home)),
               "PATH": str(mapped(jdk / "bin"))}
        if kind == "maven":
            args = maven_args(mapped(distribution), mapped(project), mapped(repository), mapped(settings))
            if (project / "scripts/package_resource_pack.py").is_file():
                python = install_python("python", stage / "python")
                args.append("-Dpack.python=" + str(mapped(python)))
            args += ["--offline", "-DfailIfNoTests=true", "test"]
        else:
            launcher = next((distribution / "lib").glob("gradle-gradle-cli-main-*.jar"), None)
            if launcher is None:
                raise OSError("No se encontró el iniciador oficial de Gradle.")
            daemon_args = ["-Xmx512m", "-Dfile.encoding=UTF-8", "-Duser.home=" + mapped(home).as_posix(),
                           "-Djava.io.tmpdir=" + (drive / "temp").as_posix()]
            args = ["-Dorg.gradle.daemon=false", "-Dorg.gradle.jvmargs=" + " ".join(daemon_args),
                    "-Dorg.gradle.internal.instrumentation.agent=false",
                    "-Dorg.gradle.native=false", "-Dorg.gradle.vfs.watch=false",
                    "-Dmaven.repo.local=" + str(mapped(repository)), "-jar", str(mapped(launcher)),
                    "--offline", "--no-daemon", "--no-watch-fs", "--max-workers=1", "--console=plain", "test"]
        code, issue, output = company_appcontainer.run(stage, exe, init + args, project, timeout=timeout,
                                                       variables=env, writable=(home,), process_limit=6, drive=drive)
    return code, issue, output, maven_report(output) if kind == "maven" else gradle_report(project)
