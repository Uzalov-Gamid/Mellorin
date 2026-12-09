"""Persist board section names and task placement through the authenticated TickTick CLI."""

import fcntl
import json
import re
import subprocess
from uuid import UUID

from .calendar_edit import STORE
from .calendar_series import checkpoint


def text(req, key):
    value = req.get(key)
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        raise ValueError(f"Missing or invalid board field: {key}.")
    return value.strip()


def columns(read, pid):
    return {col["id"]: col for col in read("project", "column", "list", pid)
            if col.get("id") and col.get("projectId") == pid}


def rename(read, pid, cid, name, current, expected=None):
    if current.get("name") != name:
        if expected is not None and current.get("name") != expected:
            raise ValueError("The section name changed in TickTick. Refresh the board.")
        read("project", "column", "update", pid, cid, "--name", name)
        if columns(read, pid).get(cid, {}).get("name") != name:
            raise ValueError("TickTick has not confirmed the section name yet. Try again.")
    return {"id": cid, "name": name}


def create(req, read, pid, name, store):
    # Column creation has no client-assigned ID. Preserve the request's identity
    # even when another device creates the same section name or the POST times out.
    token = str(UUID(text(req, "request")))
    receipt = store / ("board-section-" + token + ".json")
    marker = "Mellorin · " + token
    state = json.loads(receipt.read_text()) if receipt.exists() else {"pid": pid, "name": name}
    if (state["pid"], state["name"]) != (pid, name):
        raise ValueError("Section creation request ID conflict.")
    if "result" in state:
        return state["result"]
    current = columns(read, pid)
    cid = state.get("id")
    if not cid:
        matches = [col["id"] for col in current.values() if col.get("name") == marker]
        if state.get("pending"):
            if len(matches) != 1:
                raise ValueError("TickTick has not confirmed section creation yet. Retry to check its status.")
            cid = matches[0]
        else:
            if matches:
                raise ValueError("Section creation request ID conflict.")
            state["pending"] = True
            checkpoint(receipt, state)
            try:
                response = read("project", "column", "create", pid, "--name", marker)
            except subprocess.CalledProcessError as exc:
                if re.search(r"\b(?:400|401|403|404|422|429|ENOTFOUND|EAI_AGAIN|ECONNREFUSED)\b", str(exc.stderr)):
                    state["pending"] = False
                    checkpoint(receipt, state)
                raise
            if not isinstance(response, dict) or not response.get("id"):
                raise ValueError("Missing new section ID from TickTick. Retry to check its status.")
            cid = response["id"]
        state["id"] = cid
        checkpoint(receipt, state)
        if cid not in current:
            current = columns(read, pid)
    if cid not in current:
        raise ValueError("The new section is not visible in TickTick yet. Try again.")
    result = rename(read, pid, cid, name, current[cid], marker)
    checkpoint(receipt, {**state, "result": result})
    return result


def move(req, read, pid, cid):
    tid = text(req, "taskId")
    rank = req.get("sortOrder")
    if "sortOrder" in req and (type(rank) is not int or abs(rank) > 2**53 - 1):
        raise ValueError("Invalid task sort order.")

    def current_task():
        task = read("task", "get", pid, tid)
        if (not task or task.get("id") != tid or task.get("projectId") != pid
                or task.get("deleted") or task.get("status") != 0):
            raise ValueError("This task is no longer active in the selected list.")
        return task

    def matches(task):
        return (task.get("columnId") or "") == cid and (rank is None or task.get("sortOrder") == rank)

    task = current_task()
    if not matches(task):
        if "before" in req and (task.get("columnId") or "") not in (req["before"], cid):
            raise ValueError("The task moved in TickTick. Refresh the board.")
        args = ["task", "update", tid, "--id", tid, "--project", pid]
        if cid or task.get("columnId"):
            args.extend(["--column-id", cid])
        if rank is not None:
            args.append("--sort-order=" + str(rank))
        read(*args)
        if not matches(current_task()):
            raise ValueError("TickTick has not confirmed the task position yet. Try again.")
    result = {"id": tid, "columnId": cid}
    if rank is not None:
        result["sortOrder"] = rank
    return result


def board_action(req, read, store=STORE):
    action, pid = text(req, "action"), text(req, "projectId")
    if action not in ("createSection", "renameSection", "moveCard"):
        raise ValueError("Unknown board action.")
    store.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (store / "actions.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if action == "createSection":
            return create(req, read, pid, text(req, "name"), store)
        # Durable calendar commands express an absolute change to the named
        # section or task. Replaying a completed command must not undo a later
        # phone edit, even if the worker crashed before it observed the receipt.
        receipt = None
        if "request" in req:
            token = str(UUID(text(req, "request")))
            receipt = store / ("board-edit-" + token + ".json")
            state = json.loads(receipt.read_text()) if receipt.exists() else {}
            if state and state.get("intent") != req:
                raise ValueError("Board action request ID conflict.")
            if "result" in state:
                return state["result"]
            if not state:
                checkpoint(receipt, {"intent": req})
        cid = "" if action == "moveCard" and req.get("columnId") == "" else text(req, "columnId")
        current = columns(read, pid) if cid else {}
        if cid and cid not in current:
            raise ValueError("This section is no longer in the selected list.")
        if action == "renameSection":
            result = rename(read, pid, cid, text(req, "name"), current[cid],
                            None if receipt else req.get("before"))
        else:
            fields = {k:v for k,v in req.items() if k != "before"} if receipt else req
            result = move(fields, read, pid, cid)
        if receipt:
            checkpoint(receipt, {"intent": req, "result": result})
        return result
