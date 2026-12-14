"""Change task metadata through the authorized TickTick client and verify by ID."""
from datetime import date, datetime, time
from zoneinfo import ZoneInfo
import hashlib
import json
import uuid

from .calendar_edit import locate, verified_result, version, write_json


def tags(values):
    if not isinstance(values, list) or any(not isinstance(t, str) or not t.strip() or "," in t for t in values):
        raise ValueError("Invalid tag name.")
    return list(dict.fromkeys(t.strip() for t in values))


def anchor(task):
    value = task.get("startDate") or task.get("dueDate")
    return int(datetime.fromisoformat(value).timestamp()) if value else None


def checked_parent(read, pid, child_id, parent_id):
    seen = {child_id}
    current = parent_id
    while current:
        if current in seen:
            raise ValueError("Invalid relationship. A task would become its own ancestor.")
        seen.add(current)
        node = read("task", "get", pid, current)
        if (node.get("projectId") != pid or node.get("id") != current or node.get("deleted")
                or node.get("status") != 0):
            raise ValueError("The parent task is unavailable in the selected list.")
        current = node.get("parentId")


def edit_metadata(req, read, store):
    rid, pid, action = req["id"], req["pid"], req["action"]
    kind = action.get("type")
    if kind not in {"tags", "parent", "abandon", "reopen", "complete", "undo-complete"}:
        raise ValueError("Invalid task action.")
    key = str(uuid.UUID(req["request"]))
    receipt = store / ("metadata-" + key + ".json")
    fingerprint = hashlib.sha256(json.dumps(req, sort_keys=True).encode()).hexdigest()
    old_receipt = json.loads(receipt.read_text()) if receipt.exists() else {}
    if old_receipt and old_receipt["fingerprint"] != fingerprint:
        raise ValueError("Operation ID conflict.")
    if "result" in old_receipt:
        result = old_receipt["result"]
        if kind == "complete" and not req.get("series") and "completedTime" in old_receipt:
            return dict(result, completedTime=old_receipt["completedTime"])
        return result

    row = locate(read, rid, pid)
    current_pid = row["projectId"]
    if row.get("deleted") or row.get("id") != rid:
        raise ValueError("The task is unavailable.")
    if row.get("kind") == "NOTE" and kind in ("complete", "undo-complete", "abandon", "reopen"):
        raise ValueError("Conflict: notes have no completion status.")
    flag = row.get("repeatFlag") or ""
    if flag != req.get("rule", "") or flag and req.get("series") is not True:
        raise ValueError("The task changed in TickTick. Check its occurrences.")
    args = ["task", "update", rid, "--project", current_pid]
    before = req.get("before", {})
    def check_state(task):
        if kind in ("tags", "parent") and (task.get("status") != before.get("status")
                or "completedTime" in before and task.get("completedTime") != before["completedTime"]):
            raise ValueError("The task changed in TickTick. Check its status.")

    check_state(row)
    if kind == "complete":
        if (req.get("confirmedId") != rid or before.get("status") != 0
                or row.get("title") != before.get("title") or current_pid != pid):
            raise ValueError("Confirm completion of the selected task.")
        at = action["at"]
        arrange = "arrangeDay" in action
        if flag and (type(at) is not int or at <= 0):
            raise ValueError("Choose the current occurrence in TickTick.")

        def open_task(task, expected_at):
            return (task.get("id") == rid and task.get("projectId") == pid and not task.get("deleted")
                    and task.get("status") == 0 and task.get("kind") != "NOTE" and task.get("title") == before["title"]
                    and (task.get("repeatFlag") or "") == flag and anchor(task) == expected_at and not task.get("childIds"))

        def check_children():
            project = read("project", "data", current_pid)
            if row.get("childIds") or any(t.get("parentId") == rid and not t.get("deleted")
                                           for t in project.get("tasks", [])):
                raise ValueError("Open in TickTick: this task has subtasks.")

        def arranged(task):
            return (task.get("isAllDay") is True
                    and all(task.get(key) and datetime.fromisoformat(task[key]) == midnight
                            for key in ("startDate", "dueDate")))

        if arrange:
            if flag or at is not None:
                raise ValueError("Conflict: this task already has a schedule.")
            midnight = datetime.combine(date.fromisoformat(action["arrangeDay"]), time.min, ZoneInfo(action["timeZone"]))
            if not old_receipt or not arranged(row):
                if not open_task(row, None) or old_receipt.get("phase") not in (None, "dating"):
                    raise ValueError("Conflict: the task changed before it could be dated and completed.")
                check_children()
                latest = read("task", "get", current_pid, rid)
                if not open_task(latest, None) or old_receipt and version(latest) != version(old_receipt["before"]):
                    raise ValueError("Conflict: the task changed before it could be dated and completed.")
                # Absolute, replayable date assignment. If its response is lost,
                # inspect the row first and continue from the same durable receipt.
                old_receipt = {"fingerprint": fingerprint, "phase": "dating", "before": latest}
                write_json(receipt, old_receipt)
                value = midnight.isoformat()
                read(*args, "--start-date", value, "--due-date", value, "--all-day", "--time-zone", action["timeZone"])
                row = locate(read, rid, current_pid)
                if not arranged(row):
                    raise ValueError("TickTick has not confirmed the all-day date yet.")
            at = int(midnight.timestamp())

        # TickTick completes the live ID, never a forecast. An interrupted repeat
        # must not be sent again, even if a cached read still shows the old date.
        finished = row.get("status") == 2 and anchor(row) == at
        if flag and old_receipt.get("accepted") and row.get("status") == 0 and anchor(row) != at:
            finished = True
        if not finished:
            if anchor(row) != at or row.get("status") != 0:
                raise ValueError("Conflict: the selected task or occurrence changed in TickTick.")
            if old_receipt and not (arrange and (old_receipt.get("phase") == "dating"
                    or old_receipt.get("phase") == "completing" and version(row) == version(old_receipt["before"]))):
                raise ValueError("Conflict: verify the previous completion in TickTick.")
            check_children()
            # Recheck the live occurrence immediately before TickTick's ID-only command.
            latest = read("task", "get", current_pid, rid)
            if not open_task(latest, at) or arrange and not arranged(latest):
                raise ValueError("Conflict: the selected task or occurrence changed in TickTick.")
            write_json(receipt, {"fingerprint": fingerprint, "before": latest, "phase": "completing"})
            read("task", "complete", current_pid, rid)
            write_json(receipt, {"fingerprint": fingerprint, "accepted": True})
            row = locate(read, rid, current_pid)
            if (row.get("deleted") or arrange and not arranged(row)
                    or not (row.get("status") == 2 or flag and row.get("status") == 0 and anchor(row) != at)):
                raise ValueError("Conflict: TickTick did not confirm the completion.")
        result = verified_result(row, "metadata")
        if not flag:
            result["completedTime"] = row.get("completedTime")
        write_json(receipt, {"fingerprint": fingerprint, "result": result, "completedOccurrence": at,
                             "completedTime": row.get("completedTime")})
        return result

    if kind == "undo-complete":
        if (req.get("confirmedId") != rid or before.get("status") != 2 or "at" not in action
                or current_pid != pid or row.get("title") != before.get("title")):
            raise ValueError("Confirm reopening the selected occurrence.")
        at = action["at"]
        if (at is not None and type(at) is not int) or (flag and at is None):
            raise ValueError("Check the occurrence time.")
        if anchor(row) != at:
            if flag:
                raise ValueError("Open in TickTick: the recurring task has advanced beyond this occurrence.")
            raise ValueError("Conflict: the task date changed in TickTick.")
        if row.get("status") not in (0, 2):
            raise ValueError("Conflict: the task status changed in TickTick.")
        def matches(task):
            return (task.get("id") == rid and task.get("projectId") == pid and not task.get("deleted")
                    and task.get("status") == 0 and task.get("title") == before["title"]
                    and anchor(task) == at and (task.get("repeatFlag") or "") == flag)
        if not matches(row):
            prior = action.get("completionRequest")
            if prior:
                previous = store / ("metadata-" + str(uuid.UUID(prior)) + ".json")
                saved = json.loads(previous.read_text()) if previous.exists() else {}
                completed = saved.get("result", {})
                if (completed.get("id") != rid or completed.get("remoteVersion") != version(row)
                        or saved.get("completedOccurrence", at) != at
                        or "completedTime" in saved and saved["completedTime"] != row.get("completedTime")):
                    raise ValueError("Conflict: completion changed in TickTick before it could be undone.")
            elif "completedTime" in before and row.get("completedTime") != before["completedTime"]:
                raise ValueError("Conflict: the task completion time changed in TickTick.")
            if old_receipt and version(old_receipt["before"]) != version(row):
                raise ValueError("Conflict: the completed task changed after the first attempt to reopen it.")
            project = read("project", "data", pid)
            if row.get("childIds") or any(t.get("parentId") == rid and not t.get("deleted")
                                         for t in project.get("tasks", [])):
                raise ValueError("Open in TickTick: this task has subtasks.")
            latest = read("task", "get", pid, rid)
            if (latest.get("deleted") or version(latest) != version(row)
                    or latest.get("completedTime") != row.get("completedTime")):
                raise ValueError("Conflict: the completed occurrence changed in TickTick.")
        args.append("--status=0")
    elif kind == "tags":
        add, remove = tags(action.get("add", [])), tags(action.get("remove", []))
        if set(add).intersection(remove):
            raise ValueError("Invalid tag change.")
        existing = tags(row.get("tags") or [])
        desired = list(dict.fromkeys([t for t in existing if t not in remove] + add))
        def matches(task):
            actual = set(task.get("tags") or [])
            return all(tag in actual for tag in add) and not actual.intersection(remove)
        args.extend(("--tags", ",".join(desired)))
    elif kind == "parent":
        desired = action["value"]
        if desired is not None and (not isinstance(desired, str) or not desired.strip()):
            raise ValueError("Invalid parent task.")
        if current_pid != pid:
            raise ValueError("The task moved to a different list.")
        def matches(task):
            return (task.get("parentId") or None) == desired
        if not matches(row):
            if (row.get("parentId") or None) != before["parent"]:
                raise ValueError("The task changed in TickTick. Check its parent task.")
            checked_parent(read, current_pid, rid, desired)
        args.extend(("--parent-id", desired or "null"))
    else:
        if req.get("confirmedId") != rid or row.get("title") != before.get("title"):
            raise ValueError("Confirm the status change for the selected task.")
        desired = 0 if kind == "reopen" else -1
        if before.get("status") not in ((2, -1) if desired == 0 else (0,)):
            raise ValueError("Invalid original task status.")
        def matches(task):
            return task.get("status") == desired
        if not matches(row):
            if row.get("status") != before["status"]:
                raise ValueError("The task changed in TickTick. Check its status.")
            if flag and kind == "reopen" or row.get("childIds") or any(
                t.get("parentId") == rid and not t.get("deleted")
                for t in read("project", "data", current_pid).get("tasks", [])
            ):
                raise ValueError("Open in TickTick: the task has recurring occurrences or subtasks.")
        args.append("--status=" + str(desired))

    if not matches(row):
        if not old_receipt:
            write_json(receipt, {"fingerprint": fingerprint, "before": row})
        read(*args)
        row = locate(read, rid, current_pid)
        check_state(row)
        if row.get("deleted") or not matches(row):
            raise ValueError("Conflict: TickTick did not confirm the task change.")
    result = verified_result(row, "metadata")
    write_json(receipt, {"fingerprint": fingerprint, "result": result})
    return result
