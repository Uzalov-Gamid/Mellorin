"""Change task metadata through the authorized TickTick client and verify by ID."""
import hashlib
import json
import uuid

from .calendar_edit import locate, verified_result, write_json


def tags(values):
    if not isinstance(values, list) or any(not isinstance(t, str) or not t.strip() or "," in t for t in values):
        raise ValueError("Invalid tag name.")
    return list(dict.fromkeys(t.strip() for t in values))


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
    if kind not in {"tags", "parent", "abandon", "reopen"}:
        raise ValueError("Invalid task action.")
    key = str(uuid.UUID(req["request"]))
    receipt = store / ("metadata-" + key + ".json")
    fingerprint = hashlib.sha256(json.dumps(req, sort_keys=True).encode()).hexdigest()
    old_receipt = json.loads(receipt.read_text()) if receipt.exists() else {}
    if old_receipt and old_receipt["fingerprint"] != fingerprint:
        raise ValueError("Operation ID conflict.")
    if "result" in old_receipt:
        return old_receipt["result"]

    row = locate(read, rid, pid)
    current_pid = row["projectId"]
    if row.get("deleted") or row.get("id") != rid:
        raise ValueError("The task is unavailable.")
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
    if kind == "tags":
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
