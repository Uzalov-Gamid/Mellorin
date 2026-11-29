"""Set five local wakeups from the verified Moscow timetable and deliver on time."""
import json
import os
import plistlib
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

from check import CACHE, MOSCOW, NAMES
from dashboard.local_settings import local_path

LABEL = "dev.jery.mihrab-notify"
AGENT = Path.home() / "Library" / "LaunchAgents" / (LABEL + ".plist")
SENT = CACHE.with_name("notified.json")
SENDER = local_path("paths.prayerNotifier")


def todays_times(record, now):
    if record.get("date") != now.date().isoformat():
        return {}
    times = record.get("times")
    if not isinstance(times, dict) or any(not isinstance(times.get(n), str)
            or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", times[n]) for n in NAMES):
        return {}
    ordered = [times[n] for n in NAMES]
    return times if sorted(set(ordered)) == ordered else {}


def read_record(path):
    try:
        data = json.loads(path.read_text())
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, ValueError):
        return {}


def atomic_write(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
    os.replace(tmp.name, path)


def arm(record, now):
    times = todays_times(record, now)
    if not times:
        return
    timers = []
    for name in NAMES:
        hour, minute = map(int, times[name].split(":"))
        local = now.replace(hour=hour, minute=minute, second=0, microsecond=0).astimezone()
        timers.append({"Hour": local.hour, "Minute": local.minute})
    config = plistlib.dumps(dict(Label=LABEL, ProgramArguments=[
        sys.executable, "-B", str(Path(__file__).resolve())],
        StartCalendarInterval=timers, RunAtLoad=True))
    domain = f"gui/{os.getuid()}"
    service = domain + "/" + LABEL
    ctl = "/bin/launchctl"
    loaded = subprocess.run([ctl, "print", service], capture_output=True).returncode == 0
    if AGENT.exists() and AGENT.read_bytes() == config and loaded:
        return
    if loaded:
        subprocess.run([ctl, "bootout", service], check=True)
    atomic_write(AGENT, config)
    subprocess.run([ctl, "bootstrap", domain, str(AGENT)], check=True)


def notify(record, now, sent_path, deliver):
    times = todays_times(record, now)
    minute = now.strftime("%H:%M")
    name = next((n for n in NAMES if times.get(n) == minute), None)
    if not name:
        return
    date = now.date().isoformat()
    history = read_record(sent_path)
    sent = history.get("sent", []) if history.get("date") == date else []
    if name in sent:
        return
    # launchd serializes invocations. Reserve before asking Notification Center.
    def save(names):
        atomic_write(sent_path, json.dumps({"date": date, "sent": names}, ensure_ascii=False).encode())
    save([*sent, name])
    try:
        deliver(name, minute)
    except (OSError, subprocess.SubprocessError):
        save(sent)
        raise


def show(name, minute):
    if SENDER:
        subprocess.run([str(SENDER), name, minute, datetime.now(MOSCOW).date().isoformat()],
                       check=True, timeout=15)
    else:
        # Pass notification content as arguments, never as executable AppleScript.
        script = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run'
        subprocess.run(["osascript", "-e", script, name, minute], check=True, timeout=15)


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        if SENDER:
            sys.exit(subprocess.run([str(SENDER), "--test"]).returncode)
        show("Prayer reminder", "Test")
    elif len(sys.argv) == 1:
        notify(read_record(CACHE), datetime.now(MOSCOW), SENT, show)
    else:
        sys.exit("Usage: reminders.py [--test]")
