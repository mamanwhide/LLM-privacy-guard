import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest


CLI = Path(__file__).resolve().parents[1] / "privacy-ctl"
GUARD = "./privacy/privacy-guard"
LEGACY = "./privacy/privacy-guard.ts"


class PluginRegistrationTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.config = self.root / "opencode.jsonc"

    def cli(self, *args, config=None, check=True):
        return subprocess.run(
            [CLI, *args, "--config", config or self.config],
            env={**os.environ, "XDG_DATA_HOME": str(self.root / "state")},
            check=check,
            capture_output=True,
            text=True,
        )

    def test_exact_path_and_top_level_only(self):
        self.config.write_text('''{
          "provider": {"example": {"plugins": ["./privacy/privacy-guard"]}},
          "plugins": ["./vendor/privacy/privacy-guard", "./legacy-privacy-guard"]
        }''')
        self.assertIn("plugin: disabled", self.cli("status", "--dry-run").stdout)
        self.cli("enable", "--no-start")
        self.assertIn("plugin: enabled", self.cli("status", "--dry-run").stdout)
        entries = json.loads(self.config.read_text())["plugins"]
        self.assertEqual(len(entries), 3)
        self.assertEqual(entries[-1], GUARD)

    def test_missing_array_and_comments(self):
        for source in (
            '{"$schema": "example"}',
            '{\n"$schema": "example" // description\n}',
            '/* { */ {\n// empty config\n}',
            '{ "name":"comma,] // literal", /* note */ }',
        ):
            with self.subTest(source=source):
                self.config.write_text(source)
                self.cli("enable", "--dry-run")
                self.assertEqual(self.config.read_text(), source)
                self.cli("enable", "--no-start")
                self.assertIn("plugin: enabled", self.cli("status", "--dry-run").stdout)
                for comment in ("// description", "// empty config", "/* { */", "/* note */"):
                    if comment in source:
                        self.assertIn(comment, self.config.read_text())

    def test_roundtrip_restores_all_positions_and_options_per_config(self):
        originals = {}
        for name in ("a", "b"):
            config = self.root / (name + ".jsonc")
            entries = [GUARD, "other", [(self.root / "privacy/privacy-guard").as_uri(), {"owner": name}]]
            originals[config] = entries
            config.write_text(json.dumps({"plugins": entries}))
            self.cli("disable", "--keep-containers", config=config)
            self.assertIn("plugin: disabled", self.cli("status", "--dry-run", config=config).stdout)
            self.assertEqual(json.loads(config.read_text())["plugins"], ["other"])
            self.cli("disable", "--keep-containers", config=config)
        for config, entries in originals.items():
            self.cli("enable", "--no-start", config=config)
            self.assertEqual(json.loads(config.read_text())["plugins"], entries)

    def test_legacy_state_is_restored_for_its_config_only(self):
        state = self.root / "state/opencode/privacy/guard-plugin-entry.json"
        state.parent.mkdir(parents=True)
        entry = [GUARD, {"enabled": True}]
        state.write_text(json.dumps({"config": str(self.config), "index": 0, "entry": entry}))
        self.config.write_text('{"plugins":["other"]}')
        other = self.root / "other.jsonc"
        other.write_text("{}")
        self.cli("enable", "--no-start", config=other)
        self.assertTrue(state.exists())
        self.cli("enable", "--no-start")
        self.assertEqual(json.loads(self.config.read_text())["plugins"], [entry, "other"])
        self.assertFalse(state.exists())

    def test_legacy_file_path_is_reported_and_migrated(self):
        self.config.write_text(json.dumps({"plugins": [LEGACY, "other"]}))
        status = self.cli("status", "--dry-run").stdout
        self.assertIn("plugin: legacy-file", status)
        self.cli("enable", "--no-start")
        self.assertEqual(json.loads(self.config.read_text())["plugins"], [GUARD, "other"])
        self.assertIn("plugin: enabled", self.cli("status", "--dry-run").stdout)

    def test_invalid_jsonc_preserves_original(self):
        for source in ('{"plugins": "wrong type"}', '{"plugins": [}', '{} /* unfinished', '{"plugins":[,]}'):
            with self.subTest(source=source):
                self.config.write_text(source)
                result = self.cli("enable", "--no-start", check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.config.read_text(), source)


if __name__ == "__main__":
    unittest.main()
