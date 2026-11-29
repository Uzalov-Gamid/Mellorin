"""Portable dashboard settings. Personal values stay in the current vault."""
import json
import os
import shutil
from pathlib import Path
from zoneinfo import ZoneInfo

VAULT = Path(__file__).resolve().parents[2]
CONFIG_FILE = VAULT / "JERY/local-config.json"
try:
    SETTINGS = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
except FileNotFoundError:
    SETTINGS = {}


def setting(key, default=None):
    value = SETTINGS
    for part in key.split("."):
        if not isinstance(value, dict) or part not in value:
            return default
        value = value[part]
    return value


def local_path(key, default=None):
    value = setting(key, default)
    if not value:
        return None
    return VAULT / Path(value).expanduser()


def executable(name):
    override = setting("ticktick.cli") if name == "ticktick" else setting("tools." + name)
    if override:
        return str(Path(override).expanduser())
    system = shutil.which(name)
    if system:
        return system
    for directory in ("/opt/homebrew/bin", "/usr/local/bin"):
        candidate = Path(directory) / name
        if os.access(candidate, os.X_OK):
            return str(candidate)
    return name


ZONE = ZoneInfo(setting("profile.timeZone", "UTC"))
PROJECT_NAME = setting("projects.name", "Project")
PROJECT_KEY = setting("projects.key", "project")
