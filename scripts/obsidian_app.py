#!/usr/bin/env python3
"""Install allowlisted app files into a vault or package a committed release."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ".obsidian/plugins/jery-study-desk/"
PLUGIN_FILES = """
calendar-lesson-resume.js
calendar-resize-overlap.js
calendar-board-sort.js calendar-board-sync.js
calendar-board-gestures.js calendar-board-menu.js
calendar-board.js calendar-countdown.js calendar-focus.js
calendar-list-timeline.js calendar-search.js
calendar-arrange.js calendar-navigation.js calendar-blocks.js calendar-bulk-dates.js calendar-bulk-extra.js calendar-bulk-toolbar.js
calendar-bulk.js calendar-details.js calendar-templates.js calendar-desk.js calendar-duplicate.js calendar-marquee.js calendar-move.js
calendar-field.js calendar-history.js calendar-outbox.js calendar-recovery.js calendar-popover.js calendar-projection.js calendar-range.js calendar-selection.js calendar-toolbar.js
english-practice.js english-result.js goals.js grammar-errors.js grammar-homework.js
keyboard.js lesson-layout.js listening-chat.js listening.js main.js manifest.json
other-english.js prayer-line.js reading-desk.js reading-materials.js reading-result.js
reading.js reference.js routes.js speaking-writing.js styles.css task-browser.js
vault-settings.js vocabulary.js vendor/markdown-it-15.0.3.cjs vendor/markdown-it-LICENSE
""".split()
BACKEND_FILES = """
calendar_board.py calendar_checklist.py calendar_extras.py
actions.py calendar_duplicate.py calendar_edit.py calendar_history.py calendar_metadata.py calendar_plan.py
calendar_series.py college_schedule.py grammar_homework.py listening_review.py local_settings.py occurrences.py
overview.py sleep.py study.py sync_history.py task_cards.py ticktick_tasks.py widgets.py
""".split()
SHELLS = ("dashboard.md", *(f"JERY/dashboard/views/{name}.md"
                            for name in ("calendar", "goals", "projects", "reference", "tasks")))
APP_FILES = (
    *(PLUGIN + name for name in PLUGIN_FILES),
    *(f"JERY/dashboard/{name}" for name in BACKEND_FILES),
    ".obsidian/snippets/jery-dashboard.css", ".obsidian/snippets/jery-style.css",
    "JERY/dashboard/assets/mellorin.png", "JERY/refresh-dashboard.command",
    "JERY/macos/mihrab/check.py", "JERY/macos/mihrab/reminders.py", *SHELLS,
)
RELEASE_FILES = (*APP_FILES, "scripts/obsidian_app.py", "README.md", "README.ru.md",
                 "docs/development.md", "docs/architecture.md", "docs/local-config.example.json", "SECURITY.md", "THIRD-PARTY-NOTICES", "CHANGELOG.md", "LICENSE")
RECEIPT = ".obsidian/mellorin-install/shells.json"
BACKUPS = ".obsidian/mellorin-install/backups"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def safe_path(root, relative):
    current = root
    for part in Path(relative).parts:
        if part in ("..", ".") or os.path.isabs(part):
            raise ValueError(f"Invalid relative path: {relative}")
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Refusing symlink: {current}")
        if current.exists() and current != root / relative and not current.is_dir():
            raise ValueError(f"Expected a directory: {current}")
    return current


def read_optional(path):
    if path.exists() and not path.is_file():
        raise ValueError(f"Expected a regular file: {path}")
    return path.read_bytes() if path.exists() else None


def atomic_write(path, contents, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as staged:
        try:
            staged.write(contents)
            staged.flush()
            os.fchmod(staged.fileno(), mode)
            os.fsync(staged.fileno())
            staged.close()
            os.replace(staged.name, path)
        finally:
            Path(staged.name).unlink(missing_ok=True)


def sync(root, vault, dry_run):
    vault = vault.expanduser().resolve(strict=True)
    if not vault.is_dir() or vault == root or root in vault.parents or vault in root.parents:
        raise ValueError("Choose a vault directory separate from the source checkout.")
    receipt_path = safe_path(vault, RECEIPT)
    receipt_data = read_optional(receipt_path)
    prior = json.loads(receipt_data) if receipt_data is not None else {}
    if not isinstance(prior, dict) or not all(isinstance(s, str) for s in prior.values()):
        raise ValueError(f"Invalid install receipt: {receipt_path}")
    receipt = {}
    changes = []
    preserved = []
    for name in APP_FILES:
        source = safe_path(root, name)
        if not source.is_file():
            raise ValueError(f"Missing app source: {name}")
        new = source.read_bytes()
        target = safe_path(vault, name)
        old = read_optional(target)
        old_mode = stat.S_IMODE(target.stat().st_mode) if old is not None else None
        mode = old_mode if old_mode is not None else 0o644
        if name == "JERY/refresh-dashboard.command":
            mode |= 0o100
        if name in SHELLS:
            if old is not None and old != new and prior.get(name) != digest(old):
                preserved.append(name)
                if name in prior:
                    receipt[name] = prior[name]
                continue
            receipt[name] = digest(new)
        if old != new or old_mode != mode:
            changes.append((name, old, new, old_mode, mode))

    for name in preserved:
        print(f"Keep edited note: {name}")
    for name, old, *_ in changes:
        print(f"{'Install' if old is None else 'Update'}: {name}")
    print(f"{'Preview' if dry_run else 'Sync'}: {len(changes)} app file(s), {len(preserved)} edited note(s) kept.")
    if dry_run:
        return

    # Snapshot every replaced file before the first update. Unique backup directories
    # keep previous backups across retries and also preserve pre-install code changes.
    replaced = [row for row in changes if row[1] is not None]
    if replaced:
        backup_dir = safe_path(vault, BACKUPS)
        backup_dir.mkdir(parents=True, exist_ok=True)
        backup = Path(tempfile.mkdtemp(prefix="before-sync-", dir=backup_dir))
        for name, old, _, old_mode, _ in replaced:
            atomic_write(backup / name, old, old_mode)
            if (backup / name).read_bytes() != old:
                raise OSError(f"Could not verify backup: {name}")
        print(f"Backup: {backup}")
    for name, old, new, _, mode in changes:
        target = safe_path(vault, name)
        if read_optional(target) != old:
            raise ValueError(f"File changed during sync. Rerun to recheck it: {name}")
        atomic_write(target, new, mode)
    if prior != receipt:
        atomic_write(safe_path(vault, RECEIPT), (json.dumps(receipt, indent=2) + "\n").encode(), 0o600)


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args])


def package(root, output, tag=None):
    # Pin the commit once. Read blobs directly, ignoring all working-tree contents.
    commit = git(root, "rev-parse", "--verify", "HEAD^{commit}").decode().strip()
    tree = git(root, "ls-tree", "-r", "-z", commit, "--", *RELEASE_FILES)
    blobs = {}
    for row in tree.split(b"\0"):
        if row:
            descriptor, path = row.split(b"\t", 1)
            mode, kind, oid = descriptor.decode().split()
            if mode not in ("100644", "100755") or kind != "blob":
                raise ValueError(f"Unsupported release entry: {path.decode()}")
            blobs[path.decode()] = (mode, oid)
    missing = sorted(set(RELEASE_FILES) - blobs.keys())
    if missing:
        raise ValueError("Missing committed release files: " + ", ".join(missing))
    output = output.expanduser().absolute()
    if tag:
        manifest = json.loads(git(root, "cat-file", "blob", blobs[PLUGIN + "manifest.json"][1]))
        if tag != "v" + manifest["version"]:
            raise ValueError(f"Tag {tag} does not match manifest version {manifest['version']}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".zip") as tmp:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name in sorted(RELEASE_FILES):
                mode, oid = blobs[name]
                info = zipfile.ZipInfo(name)
                info.create_system = 3
                info.external_attr = int(mode, 8) << 16
                archive.writestr(info, git(root, "cat-file", "blob", oid), zipfile.ZIP_DEFLATED)
        tmp.flush()
        with zipfile.ZipFile(tmp) as archive:
            if set(archive.namelist()) != set(RELEASE_FILES) or archive.testzip() is not None:
                raise ValueError("Release archive verification failed")
        # Link without replacing an existing artifact. Allow identical reruns.
        if output.exists() or output.is_symlink():
            if output.is_symlink() or output.read_bytes() != Path(tmp.name).read_bytes():
                raise ValueError(f"Output already exists: {output}")
        else:
            os.link(tmp.name, output)
            output.chmod(0o644)
    print(f"{digest(output.read_bytes())}  {output.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_subparsers(dest="action", required=True)
    install = options.add_parser("sync", help="Copy app changes into an existing vault directory")
    install.add_argument("--vault", type=Path, required=True)
    install.add_argument("--dry-run", action="store_true")
    release = options.add_parser("package", help="Build the allowlisted release archive from Git HEAD")
    release.add_argument("--output", type=Path, required=True)
    release.add_argument("--tag", help="Require the release tag to match the committed plugin version")
    args = parser.parse_args()
    try:
        if args.action == "sync":
            sync(ROOT, args.vault, args.dry_run)
        else:
            package(ROOT, args.output, args.tag)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
