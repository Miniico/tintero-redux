import json
import tempfile
import unittest
from pathlib import Path

from serve.redux_onboarding import discover, install_profile, read_profile


class OnboardingTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / "Tintero existing"
        self.root.mkdir()
        self.make_file("build/tintero.exe")
        self.model = "models/qwen-00001-of-00002.gguf"
        self.make_file(self.model, b"GGUF" + b"\x00" * 8)
        self.make_file("models/qwen-00002-of-00002.gguf", b"GGUF" + b"\x00" * 8)
        self.profile = {"backend": "cuda", "exe": "build/tintero", "args": ["--model", self.model],
                        "tokenizer_from_model": True}

    def make_file(self, name, content=b"test fixture"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        return path

    def save_profile(self, path="coding-vision.json"):
        return self.make_file(path, json.dumps(self.profile).encode("utf-8-sig"))

    def test_discovers_nested_preset_and_keeps_model_in_place(self):
        source = self.save_profile("docs/qwen4/native-test.json")
        config, result = read_profile(str(source))
        before = source.read_bytes()
        self.assertEqual(discover([str(self.root)])[0], result)
        self.assertEqual(Path(config["args"][1]), self.root / self.model)
        self.assertEqual(result["bytes"], 24)
        destination = self.root.parent / "redux.local.json"
        install_profile(config, destination)
        with self.assertRaises(FileExistsError):
            install_profile({"backend": "different"}, destination)
        self.assertEqual(json.loads(destination.read_text(encoding="utf-8")), config)
        self.assertEqual(source.read_bytes(), before)
        self.assertEqual(list(destination.parent.glob("*.gguf")), [])

    def test_rejects_missing_shard_and_non_tintero_engine(self):
        source = self.save_profile()
        (self.root / "models/qwen-00002-of-00002.gguf").unlink()
        self.assertEqual(discover([str(self.root)]), [])
        with self.assertRaisesRegex(ValueError, "00002-of-00002"):
            read_profile(str(source))
        self.profile["exe"] = "build/arbitrary.exe"
        self.make_file("build/arbitrary.exe")
        with self.assertRaisesRegex(ValueError, "unsupported"):
            read_profile(str(self.save_profile()))

    def test_validates_vision_keeps_engine_tuning_and_omits_access_keys(self):
        self.make_file("vision/tintero-vision.exe")
        self.make_file("models/mmproj.gguf", b"GGUF" + b"\x00" * 8)
        self.profile.update(api_key="fixture", mcp_servers={"fixture": {}},
                            env={"TINTERO_QWEN4_MTP_STEPS": "5", "TINTERO_QWEN4_API_KEY": "fixture", "PATH": "fixture"},
                            vision={"exe": "vision/tintero-vision", "mmproj": "models/mmproj.gguf", "threads": 6})
        config, summary = read_profile(str(self.save_profile()))
        self.assertTrue(summary["vision"])
        self.assertEqual(Path(config["vision"]["mmproj"]), self.root / "models/mmproj.gguf")
        self.assertEqual(config["env"], {"TINTERO_QWEN4_MTP_STEPS": "5"})
        self.assertNotIn("mcp_servers", config)
        self.assertNotIn("api_key", config)


if __name__ == "__main__":
    unittest.main()
