import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

import obsidian_app as app


class AppDistributionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.source = self.base / "public"
        self.vault = self.base / "private"
        self.vault.mkdir()
        for path in app.RELEASE_FILES:
            target = self.source / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("public fixture: " + path)
        (self.source / (app.PLUGIN + "manifest.json")).write_text(json.dumps({"version": "0.3.0"}))

    def run_sync(self, dry=False):
        with contextlib.redirect_stdout(io.StringIO()):
            app.sync(self.source, self.vault, dry)

    def test_preserves_notes_config_and_unknown_files_with_reversible_updates(self):
        custom = self.vault / "dashboard.md"
        custom.write_text("My own note")
        config = self.vault / (app.PLUGIN + "data.json")
        config.parent.mkdir(parents=True)
        config.write_text("private settings")
        main = self.vault / (app.PLUGIN + "main.js")
        main.write_text("old app code")
        self.run_sync(True)
        self.assertEqual(main.read_text(), "old app code")
        self.assertFalse((self.vault / app.RECEIPT).exists())
        self.run_sync()
        self.assertEqual(custom.read_text(), "My own note")
        self.assertEqual(config.read_text(), "private settings")
        self.assertTrue(os.access(self.vault / "JERY/refresh-dashboard.command", os.X_OK))
        backup, = (self.vault / app.BACKUPS).iterdir()
        self.assertEqual((backup / (app.PLUGIN + "main.js")).read_text(), "old app code")
        notes = "JERY/dashboard/views/tasks.md"
        (self.source / notes).write_text("new shell")
        self.run_sync()
        self.assertEqual((self.vault / notes).read_text(), "new shell")
        (self.vault / notes).write_text("modified after install")
        (self.source / notes).write_text("next upstream version")
        self.run_sync()
        self.assertEqual((self.vault / notes).read_text(), "modified after install")

    def test_rejects_symlink_before_copying_any_files(self):
        outside = self.base / "outside"
        outside.mkdir()
        (self.vault / "JERY").symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symlink"):
            self.run_sync()
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse((self.vault / ".obsidian").exists())

    def test_release_contains_only_named_files_from_head(self):
        def git(*args):
            subprocess.run(["git", "-C", str(self.source), *args], check=True, capture_output=True)
        private = self.source / "private-history.json"
        private.write_text("never ship")
        git("init", "-q")
        git("add", ".")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture")
        (self.source / "dashboard.md").write_text("dirty source")
        private.unlink()
        output = self.base / "release.zip"
        with contextlib.redirect_stdout(io.StringIO()):
            app.package(self.source, output, "v0.3.0")
            app.package(self.source, output, "v0.3.0")
        with zipfile.ZipFile(output) as archive:
            self.assertEqual(sorted(archive.namelist()), sorted(app.RELEASE_FILES))
            self.assertEqual(archive.read("dashboard.md"), b"public fixture: dashboard.md")
        with self.assertRaisesRegex(ValueError, "does not match"):
            app.package(self.source, output, "v0.4.0")


if __name__ == "__main__":
    unittest.main()
