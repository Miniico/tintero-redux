import contextlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from serve import redux_updates as updater


class ReduxUpdateTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name).resolve()
        self.private = {
            "local-projects.json": b'{"work": "local"}',
            "redux.local.json": b'{"model":"local"}',
            "coding-vision.json": b'{"context":128000}',
            "integrations.json": b"private integrations",
            "company-data/runs.sqlite3": b"local chats and memory",
            "serve/web/project-index.js": b"local project catalogue",
            "serve/web/project-work.js": b"imported private conversation",
            "serve/web/activity-001.js": b"private activity",
            "models/local.gguf": b"model weights",
            ".venv/settings.txt": b"local runtime",
        }
        for name, value in self.private.items():
            updater.atomic_write(self.root / name, value)
        self.baseline = {
            "REDUX_RELEASE": b"0.1.0\n",
            "VERSION": b"0.4.1\n",
            "desktop/TinteroRedux.exe": b"previous app",
            "serve/web/index.html": b"previous interface",
            "serve/server.py": b"pass\n",
            "requirements-redux.txt": b"regex>=2024.11.6\n",
        }
        for name, value in self.baseline.items():
            updater.atomic_write(self.root / name, value)
        self.state = updater.workspace_root(self.root)
        self.job = self.state / ("a" * 32)
        self.job.mkdir()
        self.new = {
            **self.baseline, "REDUX_RELEASE": b"0.1.1\n",
            "desktop/TinteroRedux.exe": b"new app", "serve/web/index.html": b"new interface",
            "serve/redux_updates.py": b"pass\n",
            "serve/web/redux-updates.js": b"export {};",
        }

    def package(self, entries):
        archive = self.job / "release.zip"
        with zipfile.ZipFile(archive, "w") as package:
            for name, data in entries.items():
                package.writestr(name, data)
        digest, size = updater.digest_file(archive)
        release = {"version": "0.1.1", "digest": digest, "size": size}
        updater.record(self.job / "release.json", release)
        return archive, release

    def apply_with_mock_services(self, fail=False, recover=False):
        updater.record(self.state / "pending.json", {"job": self.job.name, "desktop": 1, "server": 2})
        ready = ValueError("inference startup failed") if fail else None
        process = object()
        with (
            patch.object(updater, "worker_lock", return_value=contextlib.nullcontext(True)),
            patch.object(updater, "wait_process"),
            patch.object(updater, "health", return_value={}),
            patch.object(updater, "start_backend", return_value=process),
            patch.object(updater, "wait_ready", side_effect=ready),
            patch.object(updater, "stop_backend"),
            patch.object(updater.subprocess, "Popen"),
        ):
            updater.update_worker(self.root, recover)
        return updater.read_record(self.state / "last.json")

    def check_private(self):
        for name, value in self.private.items():
            self.assertEqual((self.root / name).read_bytes(), value, name)

    def test_update_preserves_data_and_dependency_environment(self):
        self.package({**self.new, **{name: b"ignored release copy" for name in self.private if not name.startswith(".")}})
        result = self.apply_with_mock_services()
        self.assertEqual(result, {"phase": "installed", "version": "0.1.1"})
        for name, value in self.new.items():
            self.assertEqual((self.root / name).read_bytes(), value, name)
        self.check_private()

    def test_failed_start_restores_previous_code(self):
        self.package(self.new)
        result = self.apply_with_mock_services(fail=True)
        self.assertEqual(result["phase"], "restored")
        for name, value in self.baseline.items():
            self.assertEqual((self.root / name).read_bytes(), value, name)
        self.assertFalse((self.root / "serve/web/redux-updates.js").exists())
        self.assertFalse((self.state / "pending.json").exists())
        self.check_private()

    def test_recover_interrupted_replacement(self):
        self.package(self.new)
        updater.backup(self.root, self.job, self.new)
        updater.atomic_write(self.root / "serve/web/index.html", b"interrupted update")
        result = self.apply_with_mock_services(recover=True)
        self.assertEqual(result["phase"], "restored")
        self.assertEqual((self.root / "serve/web/index.html").read_bytes(), self.baseline["serve/web/index.html"])
        self.check_private()

    def test_rejects_bad_hash_unsafe_zip_and_dependency_changes(self):
        archive, expected = self.package(self.new)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            updater.read_payload(self.root, archive, {**expected, "digest": "0" * 64})
        archive, expected = self.package({**self.new, "../outside.py": b"pass"})
        with self.assertRaisesRegex(ValueError, "ruta no segura"):
            updater.read_payload(self.root, archive, expected)
        archive, expected = self.package({**self.new, "requirements-redux.txt": b"regex==1\n"})
        with self.assertRaisesRegex(ValueError, "dependencias"):
            updater.read_payload(self.root, archive, expected)
        archive, expected = self.package({**self.new, "VERSION": b"0.5.0\n"})
        with self.assertRaisesRegex(ValueError, "otro motor"):
            updater.read_payload(self.root, archive, expected)
        self.check_private()


if __name__ == "__main__":
    unittest.main()
