"""Explicit Week form operations. Store deletion backups outside the vault."""
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import fcntl
import hashlib
import json
import re
import subprocess
import uuid

from .local_settings import local_path
from .calendar_checklist import accepted_items, same_before, visual_items, wire_items

STORE = local_path("paths.calendarReceipts", "JERY/dashboard/.local/calendar")
FIELDS = ("id","projectId","etag","modifiedTime","title","startDate","dueDate","isAllDay",
          "priority","status","reminders","repeatFlag","content","desc","items","parentId","childIds")


def version(row, *, canonical=True):
    if canonical and row.get("items"):
        row = dict(row, items=visual_items(row["items"]))
    data = [row.get(k) for k in FIELDS]
    return hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()


def version_matches(row, expected):
    return expected == version(row) or bool(row.get("items")) and expected == version(row, canonical=False)


def stamp(value, tz):
    if not value:
        return None
    return datetime.fromisoformat(value).astimezone(tz).isoformat(timespec="seconds")


def card_details(row):
    return dict(tags=sorted(row.get("tags") or []), columnId=row.get("columnId") or "",
                checklist=visual_items(row.get("items") or []))


def repeat_basis(row):
    value = row.get("repeatFrom")
    return str(value) if value is not None and row.get("repeatFlag") else ""


def validate_repeat_basis(req, row=None):
    if "repeatFrom" not in req:
        return
    row = row or {}
    if (req["repeatFrom"] not in ("0", "1", "2") or req.get("kind") == "NOTE" or
            not req.get("repeatFlag", row.get("repeatFlag"))):
        raise ValueError("Check the recurrence rule and its base.")
    if "basisBefore" in req:
        baseline = req["basisBefore"]
        if ((row.get("repeatFlag") or "") != baseline["rule"] or
                repeat_basis(row) not in (baseline["value"], req["repeatFrom"])):
            raise ValueError("Conflict: the recurrence base changed in TickTick.")


def validate_card_details(req, row=None):
    if "tags" in req:
        from .calendar_metadata import tags
        if sorted(tags(req["tags"])) != sorted(req["tags"]):
            raise ValueError("Invalid tag name.")
    if "columnId" in req and (not isinstance(req["columnId"], str) or req.get("targetPid")):
        raise ValueError("Check the list before choosing the section.")
    if "checklist" in req:
        items = req["checklist"]
        if (req.get("kind") == "NOTE" or not isinstance(items, list) or
                any(not isinstance(i, dict) or not isinstance(i.get("title"), str) or
                    not i["title"].strip() or i.get("status", 0) not in (0, 1) for i in items)):
            raise ValueError("Invalid task checklist.")
        ids = [item["id"] for item in items if item.get("id")]
        if any(not isinstance(item_id, str) for item_id in ids) or len(set(ids)) != len(ids):
            raise ValueError("Invalid task checklist item identities.")
        if row and row.get("kind") != "CHECKLIST" and row.get("desc"):
            raise ValueError("Conflict: this task has a separate TickTick description. Keep its original type.")
    if row:
        current = card_details(row)
        for key, previous in req.get("detailsBefore", {}).items():
            if key == "checklist" and key in req:
                if same_before(current[key], previous) or same_before(current[key], wire_items(req[key])):
                    continue
                raise ValueError("Conflict: the task details changed in TickTick.")
            if key in req and current.get(key) != previous and current.get(key) != req[key]:
                raise ValueError("Conflict: the task details changed in TickTick.")


def card_details_match(row, req, known_ids=None):
    if "checklist" in req:
        if row.get("kind") != "CHECKLIST" or accepted_items(row.get("items") or [], req["checklist"], known_ids) is None:
            return False
    return (("tags" not in req or sorted(row.get("tags") or []) == sorted(req["tags"])) and
            ("columnId" not in req or (row.get("columnId") or "") == req["columnId"]))


def form(row, tz):
    return dict(id=row["id"], pid=row["projectId"], title=row.get("title") or "", kind=row.get("kind") or "TEXT",
                body=(row.get("desc") if row.get("kind")=="CHECKLIST" else row.get("content")) or "",
                priority=row.get("priority") or 0, allDay=bool(row.get("isAllDay")),
                start=stamp(row.get("startDate"),tz), end=stamp(row.get("dueDate"),tz),
                series=bool(row.get("repeatFlag")), repeatFlag=row.get("repeatFlag") or "",
                timeZone=row.get("timeZone") or str(tz), reminders=row.get("reminders") or [], version=version(row),
                recurrence={k: row[k] for k in ("repeatFrom","timeZone","exDate","exDates")
                            if row.get(k) is not None})


def write_json(path, value):
    tmp = path.with_name(path.name+".tmp")
    tmp.write_text(json.dumps(value,ensure_ascii=False))
    tmp.chmod(0o600)
    tmp.replace(path)


def matches(row, op, req, tz, known_ids=None):
    current = form(row, tz)
    if op in ("create", "update") and not card_details_match(row, req, known_ids):
        return False
    if op == "create" and current["kind"] != ("CHECKLIST" if "checklist" in req else req.get("kind") or "TEXT"):
        return False
    if op == "update" and current["kind"] == "NOTE" and req.get("kind") != "NOTE":
        return False
    if req.get("kind") == "NOTE" and current["kind"] != "NOTE":
        return False
    if op == "move":
        delta = timedelta(minutes=req["delta"])
        def shifted(value):
            return (datetime.fromisoformat(value) + delta).astimezone(tz).isoformat(timespec="seconds")
        return ((current["start"] or current["end"]) == shifted(req["start"])
                and (current["end"] or current["start"]) == shifted(req["end"])
                and current["allDay"] == req["allDay"] and current["repeatFlag"] == req["rule"])
    if op == "unschedule":
        return not current["start"] and not current["end"] and not current["series"]
    return (current["title"] == req["title"].strip() and current["priority"] == req["priority"]
            and current["allDay"] == req["allDay"] and current["body"] == req["body"]
            and ("timeZone" not in req or current["timeZone"] == req["timeZone"])
            and ("reminders" not in req or sorted(current["reminders"]) == sorted(req["reminders"]))
            and ("repeatFlag" not in req or current["repeatFlag"] == req["repeatFlag"])
            and ("repeatFrom" not in req or repeat_basis(row) == req["repeatFrom"])
            and (current["start"] or current["end"]) == stamp(req["start"], tz)
            and (current["end"] or current["start"]) == stamp(req["end"], tz))


class TaskNotFound(ValueError):
    pass


def is_http_404(error):
    message = error.stderr or ""
    if isinstance(message, bytes):
        message = message.decode(errors="replace")
    return message.strip() == "404" or bool(re.search(r"(?:API error|HTTP(?:/\d(?:\.\d)?)?)\s+404\b", message, re.I))


def locate(read, rid, pid, alternate=None, *, include_archived=False):
    """TickTick can return the task's new project, or 404 at its old address."""
    checked = {}
    tombstone = None

    def get_at(project_id):
        if not project_id:
            return None
        if project_id not in checked:
            try:
                row = read("task", "get", project_id, rid)
            except subprocess.CalledProcessError as exc:
                if not is_http_404(exc):
                    raise
                row = None
            if row is not None:
                if row.get("id") != rid:
                    raise ValueError("TickTick returned a different task.")
                if not row.get("projectId"):
                    if not row.get("deleted"):
                        raise ValueError("TickTick returned a different task.")
                    row = dict(row, projectId=project_id)
            checked[project_id] = row
        return checked[project_id]

    for project_id in (pid, alternate):
        row = get_at(project_id)
        if row:
            if not row.get("deleted"):
                return row
            tombstone = row
    for summary in read("task", "filter", "--status", "0,2,-1" if include_archived else "0"):
        if summary.get("id") == rid:
            row = get_at(summary.get("projectId"))
            if row:
                if not row.get("deleted"):
                    return row
                tombstone = row

    # Search and date indexes can lag a list move. Verify list membership by
    # the stable task ID and the containing project (ignoring old copies).
    project_ids = [p["id"] for p in read("project", "list")]
    members = {}
    origin_visible = False
    for project_id in dict.fromkeys([*project_ids, *checked]):
        try:
            data = read("project", "data", project_id)
        except subprocess.CalledProcessError as exc:
            if not is_http_404(exc):
                raise
            continue
        if project_id == pid and isinstance(data.get("tasks"), list) and data.get("project", {}).get("id", pid) == pid:
            origin_visible = True
        for row in data.get("tasks", []):
            if row.get("id") != rid or row.get("projectId") != project_id:
                continue
            if row.get("deleted"):
                tombstone = row
                continue
            detail = get_at(project_id)
            if detail:
                if not detail.get("deleted"):
                    return detail
                tombstone = detail
                continue
            members[project_id] = row
    if len(members) == 1:
        return next(iter(members.values()))
    if members:
        raise ValueError("TickTick has not confirmed the task list yet.")
    if include_archived:
        # Project data omits completed tasks. A 404 at the former address may
        # be a move to another list, so check by ID before acknowledging absence.
        for project_id in project_ids:
            row = get_at(project_id)
            if row and not row.get("deleted"):
                return row
        if not origin_visible:
            raise ValueError("TickTick has not confirmed access to the original task list yet.")
    if tombstone:
        return tombstone
    raise TaskNotFound("Task not found in TickTick.")


def verified_result(row, op):
    return {"id": row["id"], "operation": op, "pid": row["projectId"],
            "remoteModified": row.get("modifiedTime"), "remoteVersion": version(row)}


def check_edit_state(row, op, req):
    if "history" not in req:
        if row.get("deleted") or row.get("status") != 0:
            raise ValueError("The task was closed or deleted in TickTick.")
        return
    history = req["history"]
    if (not isinstance(history, dict) or "completedTime" not in history or not req.get("version")
            or op not in ("update", "delete", "unschedule") or row.get("status") != 2
            or row.get("deleted") or row.get("repeatFlag") or req.get("repeatFlag")
            or history["completedTime"] != row.get("completedTime")):
        raise ValueError("Task history changed in TickTick. Review the entry again.")


def finish_fields(read, row, op, req, tz, known_ids=None):
    """Field update precedes the project move. The same receipt resumes either step."""
    check_edit_state(row, op, req)
    if not matches(row, op, req, tz, known_ids):
        raise ValueError("TickTick returned different values. Refresh the snapshot before retrying.")
    target = req.get("targetPid") if op == "update" else None
    if target and row["projectId"] != target:
        if row["projectId"] != req["pid"]:
            raise ValueError("The task changed in TickTick. Check the list.")
        if row.get("repeatFlag") and req.get("series") is not True:
            raise ValueError("Choose an action for the entire series.")
        read("task", "move", "--from", row["projectId"], "--to", target, "--task", row["id"])
        row = locate(read, row["id"], target, req["pid"])
        check_edit_state(row, op, req)
        if row["projectId"] != target or not matches(row, op, req, tz, known_ids):
            raise ValueError("TickTick has not confirmed the move to the list yet.")
    result = verified_result(row, op)
    if "checklist" in req:
        result.update(accepted_items(row.get("items") or [], req["checklist"], known_ids))
    return result


def delete_children(row, project):
    return set(row.get("childIds") or []) | {task["id"] for task in project["tasks"]
        if task.get("parentId") == row["id"] and not task.get("deleted")}


def delete_task(op, req, read, cli, receipt, fingerprint):
    rid, pid = req["id"], req["pid"]
    if not rid or req.get("confirmedId") != rid:
        raise ValueError("Confirm deletion of the selected task.")
    saved = json.loads(receipt.read_text()) if receipt.exists() else {}
    if saved.get("operation") == "delete" and saved.get("id") == rid and saved.get("fingerprint", fingerprint) == fingerprint:
        return saved
    if saved and not (saved.get("pending") and saved.get("op") == "delete" and saved.get("pid") == pid
                      and saved.get("id") == rid and saved.get("fingerprint") == fingerprint):
        raise ValueError("Conflict: the original deletion receipt does not match this task.")
    if op == "check-delete" and not saved:
        raise ValueError("The original deletion receipt is unavailable. Check the task in TickTick.")

    try:
        row = locate(read, rid, saved.get("targetPid") or pid, pid, include_archived=True)
    except TaskNotFound:
        row = None
    target = row["projectId"] if row else saved.get("targetPid") or pid
    if row and not row.get("deleted"):
        if op == "check-delete":
            raise ValueError("TickTick still returns this task. Deletion is unconfirmed.")
        project = read("project", "data", target)
        if row.get("status") == 0 and not any(task["id"] == rid for task in project["tasks"]):
            # A moved task can remain readable at its former address.
            for hit in read("task", "filter", "--status", "0,2,-1"):
                if hit.get("id") == rid and hit.get("projectId") and hit["projectId"] != target:
                    candidate = read("task", "get", hit["projectId"], rid)
                    if candidate.get("id") != rid or candidate.get("projectId") != hit["projectId"] or candidate.get("deleted"):
                        raise ValueError("TickTick has not confirmed the task list yet.")
                    row, target = candidate, candidate["projectId"]
                    project = read("project", "data", target)
                    break
        if row.get("repeatFlag") and req.get("series") is not True:
            raise ValueError("Choose an action for the entire series.")
        if "history" in req:
            check_edit_state(row, "delete", req)
            if req["history"]["completedTime"] is None and version(row) != req["version"]:
                raise ValueError("Task history changed in TickTick. Review the entry again.")
        children = delete_children(row, project)
        if children and not req.get("includeChildren"):
            raise ValueError("This task has subtasks. Confirm that you want to delete them too.")
        if req.get("includeChildren") and (
                "expectedChildren" in req and len(children) > req["expectedChildren"]
                or "expectedChildIds" in req and not children.issubset(req["expectedChildIds"])):
            raise ValueError("The subtasks changed. Confirm deletion again.")
        backup = receipt.with_name(receipt.stem + "-before-delete.json")
        if saved:
            if not backup.is_file():
                raise ValueError("Conflict: the original deletion backup is unavailable.")
            previous = json.loads(backup.read_text())
            if previous["task"].get("id") != rid or not children.issubset(delete_children(previous["task"], previous["project"])):
                raise ValueError("The subtasks changed. Confirm deletion again.")
            if version(row) != version(previous["task"]):
                write_json(receipt.with_name(receipt.stem + "-before-delete-retry.json"), dict(task=row, project=project))
        else:
            write_json(backup, dict(task=row, project=project))
        pending = dict(pending=True, op="delete", pid=pid, targetPid=target, id=rid, fingerprint=fingerprint)
        write_json(receipt, pending)
        # The CLI exits successfully only after an HTTP success. TickTick's GET
        # can keep serving an active-looking row after that acknowledgement.
        try:
            subprocess.run([cli, "task", "delete", target, rid], capture_output=True, check=True, timeout=45)
        except subprocess.CalledProcessError as exc:
            if not is_http_404(exc):
                raise
            # DELETE reported this specific address missing. Look for an active
            # index entry or a move/archived copy before treating that as success.
            def after_missing_delete(*args):
                if args == ("task", "get", target, rid):
                    raise exc
                data = read(*args)
                # Some GET addresses return a row belonging to a different
                # project. Such an echo is not evidence that the ID moved.
                if args[:2] == ("task", "get") and data.get("id") == rid and data.get("projectId") == target:
                    raise exc
                return data
            try:
                remaining = locate(after_missing_delete, rid, target, pid, include_archived=True)
            except TaskNotFound:
                remaining = None
            if remaining and not remaining.get("deleted"):
                write_json(receipt, dict(pending, targetPid=remaining["projectId"]))
                raise ValueError("TickTick has not confirmed deletion yet.") from exc

    result = dict(id=rid, operation="delete", pid=target, fingerprint=fingerprint)
    write_json(receipt, result)
    return result


def complete_lesson(req, read, cli, tz):
    """The complete endpoint addresses the live task, never a forecast occurrence."""
    pid, rid = req["pid"], req["id"]
    start = stamp(req["start"], tz)
    if not start or not req["title"]:
        raise ValueError("This lesson has no linked task.")
    STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
    token = str(uuid.UUID(req["request"]))
    receipt = STORE / ("lesson-" + token + ".json")
    with (STORE / "actions.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if receipt.exists():
            return json.loads(receipt.read_text())
        try:
            row = read("task", "get", pid, rid)
        except subprocess.CalledProcessError as exc:
            if "404" not in str(exc.stderr):
                raise
            return {"message": "The task is no longer available in TickTick."}
        if row.get("projectId") != pid or row.get("id") != rid:
            raise ValueError("TickTick returned a different task.")
        if (stamp(row.get("startDate") or row.get("dueDate"), tz) != start
                or row.get("title") != req["title"] or row.get("deleted")):
            return {"message": "The linked task changed. Your lesson result was saved separately."}
        if row.get("status") == 2:
            result = {"message": "The task was already completed in TickTick."}
        elif row.get("status") == 0:
            subprocess.run([cli, "task", "complete", pid, rid], capture_output=True,
                           text=True, check=True, timeout=45)
            result = {"message": "Task completed in TickTick."}
        else:
            return {"message": "The task is no longer active in TickTick."}
        write_json(receipt, result)
        return result


def valid_form_rule(rule):
    from .calendar_series import rule_parts
    if not rule:
        return True
    try:
        rule_parts(rule)
    except (TypeError, ValueError):
        return False
    return True


def missing_creation_list(part, error, read):
    """Distinguish a missing destination from an offline or throttled client."""
    pid = part["wanted"]["pid"]
    if part.get("id") or part.get("stageId") or re.fullmatch(r"inbox\d+", pid):
        return False
    # A missing staging marker on its own is not evidence that the list is gone.
    if not ((isinstance(error, subprocess.CalledProcessError) and is_http_404(error))
            or (part.get("creating") and isinstance(error, RuntimeError))):
        return False
    try:
        projects = read("project", "list")
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    return (isinstance(projects, list) and bool(projects)
            and all(isinstance(p, dict) and isinstance(p.get("id"), str) and p["id"] and p["id"] != pid
                    for p in projects))


def create_list_item(req, read, tz):
    # The CLI accepts --kind on update. Reuse the same durable, identifiable
    # create used by series splits, so a lost response cannot create two notes.
    from .calendar_series import apply_part, checkpoint, spec, stage

    rid = str(uuid.UUID(req["request"]))
    receipt = STORE / ("list-item-" + rid + ".json")
    fingerprint = hashlib.sha256(json.dumps(req, sort_keys=True).encode()).hexdigest()
    if receipt.exists():
        state = json.loads(receipt.read_text())
        if state["fingerprint"] != fingerprint:
            raise ValueError("Conflict: the creation request changed.")
        if "result" in state:
            result = state["result"]
            if "checklist" in req and "checklist" not in result and result.get("remoteVersion"):
                # Older create receipts predate item aliases. Recover only the
                # same verified revision; a subsequent phone edit has its own IDs.
                try:
                    row = locate(read, result["id"], result["pid"])
                except TaskNotFound:
                    return result
                if (row["projectId"] == result["pid"] and not row.get("deleted")
                        and version_matches(row, result["remoteVersion"]) and matches(row, "create", req, tz, [])):
                    result.update(accepted_items(row.get("items") or [], req["checklist"], []))
                    checkpoint(receipt, state)
            return result
    else:
        title = req["title"].strip()
        start, end = stamp(req["start"], tz), stamp(req["end"], tz)
        if not title or not isinstance(req["body"], str) or req["priority"] not in (0, 1, 3, 5):
            raise ValueError("List item was not created. Check the title and priority.")
        if bool(start) != bool(end) or start and end < start:
            raise ValueError("List item was not created. The end must be at or after the start.")
        if req.get("repeatFlag") and (req.get("kind") == "NOTE" or not start or not valid_form_rule(req["repeatFlag"])):
            raise ValueError("List item was not created. Check the recurrence rule and date for this item.")
        ordinary_timed = start and not req["allDay"] and req.get("kind") != "NOTE" and not any(
            key in req for key in ("tags", "columnId", "checklist", "repeatFrom"))
        reminders = req.get("reminders", ["TRIGGER:PT0S"] if ordinary_timed else []) or []
        if not isinstance(reminders, list) or any(not isinstance(r, str) or not r.startswith("TRIGGER:") or "," in r for r in reminders):
            raise ValueError("List item was not created. Check the reminder time.")
        validate_card_details(req)
        validate_repeat_basis(req)
        checklist = "checklist" in req
        try:
            task_zone = ZoneInfo(req.get("timeZone") or str(tz))
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Check the time zone.") from None
        wanted = spec(dict(id=rid, projectId=req["pid"], kind="CHECKLIST" if checklist else req.get("kind") or "TEXT",
                           title=title, content="" if checklist else req["body"], desc=req["body"] if checklist else "",
                           items=req.get("checklist", []), tags=req.get("tags", []), columnId=req.get("columnId"),
                           repeatFlag=req.get("repeatFlag") or "", repeatFrom=req.get("repeatFrom"),
                           priority=req["priority"], startDate=start, dueDate=end, reminders=reminders,
                           isAllDay=bool(start and req["allDay"]), timeZone=str(task_zone)), task_zone)
        if checklist:
            wanted["items"] = req["checklist"]
        if req.get("restoredFrom"):
            for key in ("estimatedDuration", "estimatedPomo", "sortOrder"):
                if req.get(key) is not None:
                    wanted[key] = req[key]
        state = {"fingerprint":fingerprint, "part":{"wanted":wanted}}
        checkpoint(receipt, state)
    def save():
        checkpoint(receipt, state)

    part = state["part"]
    try:
        if not part.get("id"):
            stage(part, rid, "list-item", read, save)
        apply_part(part, read, save)
    except (ValueError, RuntimeError, subprocess.SubprocessError, OSError) as exc:
        detail = str(exc) if isinstance(exc, (ValueError, RuntimeError)) else "TickTick did not confirm the action. Retry sync."
        detail = detail.replace("series segment", "list item").replace("series fields", "item fields")
        known_id = part.get("id") or part.get("stageId")
        prefix = ("List item creation started. " + (f"TickTick ID {known_id}. " if known_id else "")
                  if known_id or part.get("creating") else "List item was not created. ")
        if missing_creation_list(part, exc, read):
            detail = "Conflict: the original list is unavailable in TickTick."
        raise ValueError(prefix + detail) from exc
    result = {k:v for k,v in part["verified"].items() if k != "record"}
    result["operation"] = "create"
    if "checklist" in req:
        raw = part["verified"]["record"]["ticktickSnapshot"]
        result.update(accepted_items(raw.get("items") or [], req["checklist"], []))
    checkpoint(receipt, {"fingerprint":fingerprint, "result":result})
    return result


def calendar_edit(op, req, read, cli, tz):
    STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
    if op not in ("metadata","inspect","check-delete","create","update","unschedule","delete","move","series-edit"):
        raise ValueError("Unknown calendar action.")
    pid=req["pid"]
    def live():
        row = locate(read, req["id"], pid, req.get("targetPid"))
        if op not in ("inspect", "move") and row["projectId"] != pid:
            raise ValueError("The task changed in TickTick. Check the list.")
        return row
    with (STORE/"actions.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        if op=="create" and "duplicateOf" in req:
            from .calendar_duplicate import duplicate_task
            return duplicate_task(req, read, tz, STORE)
        if op=="create":
            # Never start a second POST when replaying an older direct create receipt.
            legacy = STORE / (str(uuid.UUID(req["request"])) + ".json")
            if not legacy.exists():
                return create_list_item(req, read, tz)
        if op=="series-edit":
            from .calendar_series import edit_series
            return edit_series(req, read, tz, STORE)
        if op=="metadata":
            from .calendar_metadata import edit_metadata
            return edit_metadata(req, read, STORE)
        if op=="inspect":
            if req.get("verifyDeleted") is True:
                try:
                    current = locate(read, req["id"], pid, include_archived=True)
                except TaskNotFound:
                    current = None
                if current is None or current.get("deleted"):
                    return {"id": req["id"], "pid": pid, "deleted": True, "confirmedDeleted": True}
            else:
                current=live()
            data={**form(current,tz), **card_details(current), "repeatFrom":repeat_basis(current)}
            data.update(status=current.get("status"),deleted=bool(current.get("deleted")),
                        tags=current.get("tags") or [],parent=current.get("parentId"),
                        completedTime=current.get("completedTime"))
            children=set(current.get("childIds") or [])
            if not data["deleted"] and current.get("status") == 0:
                project=read("project","data",current["projectId"])
                children.update(t["id"] for t in project.get("tasks",[]) if t.get("parentId")==current["id"])
            data["children"]=len(children)
            if req.get("calendarRecord") and not data["deleted"]:
                from .task_cards import calendar_record
                data["record"]=calendar_record(current, {}, children)
            return data
        token=str(uuid.UUID(req["request"]))
        receipt=STORE/(token+".json")
        fingerprint=hashlib.sha256(json.dumps(req,sort_keys=True).encode()).hexdigest()
        if op in ("delete", "check-delete"):
            return delete_task(op, req, read, cli, receipt, fingerprint)
        row=None
        known_ids = None
        if op == "create":
            known_ids = []
        elif "checklist" in req.get("detailsBefore", {}):
            known_ids = [item["id"] for item in req["detailsBefore"]["checklist"] if item.get("id")]
        if receipt.exists():
            saved=json.loads(receipt.read_text())
            if not saved.get("pending"):
                return saved
            known_ids = saved.get("knownChecklistIds", known_ids)
            retry_unchanged=False
            if (saved.get("op") == op and saved.get("pid") == pid
                    and saved.get("fingerprint",fingerprint) == fingerprint
                    and (op == "create" or saved.get("id") == req["id"])):
                rid = saved.get("id")
                verified = None
                if op == "create" and not rid:
                    found = read("task","search",req["title"].strip(),"--projects",pid,"--status","0")
                    candidates = [t for t in found if matches(t,op,req,tz,known_ids)]
                    confirmed = len(candidates) == 1
                    rid = candidates[0]["id"] if confirmed else None
                    if confirmed:
                        verified = locate(read, rid, pid)
                        confirmed = verified["projectId"] == pid and matches(verified, op, req, tz, known_ids)
                else:
                    current=locate(read,rid,pid,req.get("targetPid"))
                    verified=current
                    check_edit_state(current, op, req)
                    confirmed = matches(current,op,req,tz,known_ids)
                    if ("history" in req and req.get("targetPid") and current["projectId"]==pid
                            and saved.get("beforeVersion")!=version(current)):
                        raise ValueError("Task history changed in TickTick. Check the list again.")
                    if current["projectId"] not in (pid, req.get("targetPid")) and op != "move":
                        raise ValueError("The task changed in TickTick. Check the list.")
                    if op in ("move","update","unschedule") and not confirmed:
                        # These operations set absolute values. Repeat only the
                        # original wire request when its full before-image still
                        # matches. A competing edit or an ambiguous create/delete
                        # must remain visible for reconciliation.
                        retry_unchanged=(saved.get("fingerprint")==fingerprint
                                         and version_matches(current, saved.get("beforeVersion"))
                                         and (op=="move" or current["projectId"]==pid))
                        if retry_unchanged:
                            row=current
                if confirmed:
                    result = (finish_fields(read,verified,op,req,tz,known_ids) if verified is not None
                              else {"id":rid,"operation":op})
                    write_json(receipt,result)
                    return result
            if not retry_unchanged:
                raise ValueError("The previous change is awaiting confirmation. Refresh the calendar and check the task.")
        if row is None and op!="create":
            row=live()
        if row:
            if op=="update" and row.get("kind")=="NOTE" and req.get("kind")!="NOTE":
                raise ValueError("Conflict: this task is now a note in TickTick. Reopen it from the list.")
            if req.get("kind")=="NOTE" and row.get("kind")!="NOTE":
                raise ValueError("Conflict: this item changed type in TickTick.")
            check_edit_state(row, op, req)
            if op=="update":
                validate_card_details(req, row)
                validate_repeat_basis(req, row)
        if op=="move":
            current=form(row,tz)
            delta=req["delta"]
            if type(delta) is not int or not delta or abs(delta)>7*1440:
                raise ValueError("Invalid interval for the move.")
            if (row.get("deleted") or row.get("status")!=0 or current["allDay"]!=req["allDay"]
                    or current["repeatFlag"]!=req["rule"]
                    or (current["start"] or current["end"])!=stamp(req["start"],tz)
                    or (current["end"] or current["start"])!=stamp(req["end"],tz)):
                raise ValueError("The task changed in TickTick. Refresh the calendar.")
            if current["series"] and req.get("series") is not True:
                raise ValueError("Confirm moving the entire series.")
            offset=timedelta(minutes=delta)
            base=datetime.fromisoformat(current["start"] or current["end"])
            if current["allDay"] and delta%1440:
                raise ValueError("Move all-day tasks by whole days.")
            if ";BY" in current["repeatFlag"].upper() and base.date()!=(base+offset).date():
                raise ValueError("The recurrence rule determines the days for this series.")
            args=["task","update",row["id"],"--project",row["projectId"]]
            for key,flag in (("start","--start-date"),("end","--due-date")):
                if current[key]:
                    args.extend((flag,(datetime.fromisoformat(current[key])+offset).isoformat()))
            write_json(receipt,dict(pending=True,op=op,pid=pid,id=row["id"],
                                    beforeVersion=version(row),fingerprint=fingerprint))
            read(*args)
            verified=locate(read,row["id"],row["projectId"],pid)
            if not matches(verified,op,req,tz):
                raise ValueError("The move is awaiting confirmation. Refresh the calendar.")
            result=verified_result(verified,op)
            write_json(receipt,result)
            return result
        if row and not version_matches(row, req.get("version")):
            raise ValueError("The task changed in TickTick. Reopen the editor.")
        if row and row.get("repeatFlag") and req.get("series") is not True:
            raise ValueError("Choose an action for the entire series.")
        args=["task","create"] if op=="create" else ["task","update",row["id"]]
        args+=["--project",pid]
        if op=="unschedule":
            args+=["--start-date","null","--due-date","null","--reminders","","--no-all-day"]
            if row.get("repeatFlag"):args+=["--repeat",""]
        else:
            title=req["title"].strip()
            if not title or req["priority"] not in (0,1,3,5):raise ValueError("Check the title and priority.")
            start=stamp(req["start"],tz)
            end=stamp(req["end"],tz)
            old={**form(row,tz), **card_details(row)} if row else {}
            undated=not start and not end and not old.get("start") and not old.get("end")
            if not undated and (not start or not end or end<start):
                raise ValueError("The end must be at or after the start.")
            if title!=old.get("title"):args+=["--title",title]
            if req["priority"]!=old.get("priority"):args+=["--priority",str(req["priority"])]
            converting = "checklist" in req and (row or {}).get("kind") != "CHECKLIST"
            if converting:
                args += ["--kind", "CHECKLIST", "--content", "", "--desc", req["body"]]
            elif req["body"] != old.get("body", ""):
                args += ["--desc" if row and row.get("kind") == "CHECKLIST" else "--content", req["body"]]
            if "checklist" in req and (converting or req["checklist"] != old["checklist"]):
                args += ["--items", json.dumps(wire_items(req["checklist"]), ensure_ascii=False)]
            if "tags" in req and sorted(req["tags"]) != old["tags"]:
                args += ["--tags", ",".join(req["tags"])]
            if "columnId" in req and req["columnId"] != old["columnId"]:
                args += ["--column-id", req["columnId"]]
            task_zone=req.get("timeZone") or (row or {}).get("timeZone") or str(tz)
            if "timeZone" in req:
                try:
                    ZoneInfo(req["timeZone"])
                except (ValueError, TypeError, ZoneInfoNotFoundError):
                    raise ValueError("Check the time zone.")
            if not undated and (not row or task_zone!=old["timeZone"] or start!=(old["start"] or old["end"]) or end!=(old["end"] or old["start"]) or req["allDay"]!=old["allDay"]):
                args+=["--start-date",start,"--due-date",end,"--time-zone",task_zone]
                if req["allDay"]:args+=["--all-day"]
                elif row:args+=["--no-all-day"]
                if "history" not in req and "reminders" not in req and not req["allDay"] and (not row or old["allDay"] and not old["reminders"]):
                    args+=["--reminders","TRIGGER:PT0S"]
            if "reminders" in req:
                reminders=req["reminders"]
                if not isinstance(reminders,list) or any(not isinstance(r,str) or not r.startswith("TRIGGER:") or "," in r for r in reminders):
                    raise ValueError("Check the reminder time.")
                if not row or sorted(reminders)!=sorted(old["reminders"]):
                    args+=["--reminders",",".join(reminders)]
            if "repeatFlag" in req:
                rule=req["repeatFlag"]
                if rule!=old.get("repeatFlag",""):
                    if not valid_form_rule(rule):
                        raise ValueError("Check the recurrence rule.")
                    args+=["--repeat",rule]
            if "repeatFrom" in req and repeat_basis(row or {}) != req["repeatFrom"]:
                args += ["--repeat-from", req["repeatFrom"]]
            if not row:
                existing=read("task","search",title,"--projects",pid,"--status","0")
                if any(t.get("kind")!="NOTE" and t["title"]==title and stamp(t.get("startDate"),tz)==start for t in existing):
                    raise ValueError("This task already exists in this list at this time.")
        fields_done = row is not None and matches(row,op,req,tz)
        pending=dict(pending=True,op=op,pid=pid,id=row["id"] if row else None,fingerprint=fingerprint)
        if row:
            pending["beforeVersion"]=version(row)
            if "checklist" in req:
                known_ids = [item["id"] for item in row.get("items") or [] if item.get("id")]
                pending["knownChecklistIds"] = known_ids
        write_json(receipt,pending)
        if not fields_done:
            response=read(*args)
            rid=row["id"] if row else response["id"]
            if not row:
                write_json(receipt,dict(pending,id=rid))
            row=locate(read,rid,pid,req.get("targetPid"))
        result=finish_fields(read,row,op,req,tz,known_ids)
        write_json(receipt,result)
        return result
