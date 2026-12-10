"""Journalled splits of calendar-based TickTick task recurrences."""
from datetime import datetime, timedelta, timezone
from itertools import islice
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import hashlib
import json
import os
import re
import subprocess
import uuid

from dateutil.rrule import rrulestr

from .calendar_edit import form, locate, verified_result, version
from .task_cards import calendar_record


FREQUENCIES = {"DAILY", "WEEKLY", "MONTHLY", "YEARLY"}
WEEKDAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")
EDITABLE = {"start", "end", "allDay", "title", "body", "priority", "reminders", "repeatFlag", "targetPid", "timeZone", "tags", "checklist", "columnId", "repeatFrom"}
# Managed metadata can be checked and reproduced with the installed task CLI.
SIMPLE_FIELDS = {"id", "projectId", "title", "content", "desc", "startDate", "dueDate",
                 "isAllDay", "priority", "timeZone", "reminders", "repeatFlag", "repeatFrom",
                 "sortOrder", "tags", "status", "kind", "columnId", "columnName",
                 "etag", "etimestamp", "modifiedTime", "createdTime", "items"}
KEY_FLAGS = {"kind":"--kind", "items":"--items", "checklistContent":"--content", "title":"--title", "body":"--content", "priority":"--priority", "start":"--start-date",
             "end":"--due-date", "timeZone":"--time-zone", "columnId":"--column-id",
             "sortOrder":"--sort-order", "tags":"--tags", "reminders":"--reminders",
             "repeatFlag":"--repeat", "repeatFrom":"--repeat-from"}


def unsupported(message):
    raise ValueError("Open in TickTick: " + message)


def rule_parts(raw):
    if not isinstance(raw, str) or not raw.startswith("RRULE:"):
        unsupported("this recurrence rule format is unsupported.")
    parts = {}
    for item in raw[6:].split(";"):
        key, sep, value = item.partition("=")
        if (not sep or key in parts or not value or key not in
                {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"}):
            unsupported("this recurrence rule cannot be split safely.")
        parts[key] = value
    if (parts.get("FREQ") not in FREQUENCIES or "COUNT" in parts and "UNTIL" in parts
            or parts.get("WKST", "MO") not in WEEKDAYS):
        unsupported("this recurrence rule cannot be split safely.")
    for key in ("COUNT", "INTERVAL"):
        if key in parts and not re.fullmatch(r"[1-9][0-9]{0,7}", parts[key]):
            unsupported("the series boundary or interval is invalid.")
    if "UNTIL" in parts:
        if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", parts["UNTIL"]):
            unsupported("specify the exact series end date and its time zone.")
        try:
            datetime.strptime(parts["UNTIL"], "%Y%m%dT%H%M%SZ")
        except ValueError:
            unsupported("the series end date is invalid.")
    for key, lower, upper in (("BYMONTH",1,12),("BYMONTHDAY",-31,31)):
        if key in parts and any(not re.fullmatch(r"-?[0-9]{1,2}", value)
                                or not lower <= int(value) <= upper or int(value) == 0
                                for value in parts[key].split(",")):
            unsupported("the month or day in the recurrence rule is invalid.")
    if "BYDAY" in parts and any(day not in WEEKDAYS for day in parts["BYDAY"].split(",")):
        unsupported("numbered weekdays require the TickTick editor.")
    return parts


def rule_text(parts):
    return "RRULE:" + ";".join(f"{key}={value}" for key, value in parts.items())


def utc_bound(moment):
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def tail_rule(parts, skipped):
    result = dict(parts)
    if "COUNT" in result:
        result["COUNT"] = str(int(result["COUNT"]) - skipped)
    return result


def series_dates(raw, first, selected):
    parts = rule_parts(raw)
    pattern = rrulestr(raw, dtstart=first)
    if pattern.after(first, inc=True) != first:
        unsupported("the first task does not match its recurrence rule.")
    dates = iter(pattern)
    # Refuse pathological/incorrect rules before making any requests to write.
    for index, occurrence in enumerate(islice(dates, 20000)):
        if occurrence == selected:
            return parts, index, next(dates, None)
        if occurrence > selected:
            break
    unsupported("the selected date does not occur in the available series.")


def spec(row, tz):
    fields = form(row, tz)
    result = {k: fields[k] for k in ("pid", "title", "body", "start", "end", "allDay", "priority", "reminders", "repeatFlag")}
    result.update(tags=sorted(row.get("tags") or []), columnId=row.get("columnId") or "",
                  timeZone=row.get("timeZone") or str(tz), sortOrder=row.get("sortOrder"),
                  repeatFrom=str(row["repeatFrom"]) if row.get("repeatFrom") is not None and row.get("repeatFlag") else "")
    result.update(kind=row.get("kind") or "TEXT", items=row.get("items") or [],
                  checklistContent=(row.get("content") or "") if row.get("kind") == "CHECKLIST" else "")
    result["reminders"] = sorted(result["reminders"])
    return result


def moment(value, tz):
    try:
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo is None:
            raise ValueError()
        return parsed.astimezone(tz)
    except (TypeError, ValueError):
        raise ValueError("Check the occurrence date and time.") from None


def check_clone(row, read):
    if row.get("kind","TEXT") not in ("TEXT","CHECKLIST") or row.get("parentId") or row.get("childIds"):
        unsupported("the task has a hierarchy or an unsupported note type.")
    if row.get("kind") != "CHECKLIST" and (row.get("desc") or row.get("items")):
        unsupported("copying this text task would discard extra fields.")
    if re.search(r"(?:ticktick://attachment|/attachment/|attachment:)", (row.get("content") or "") + (row.get("desc") or ""), re.I):
        unsupported("the text links to attachments on the original task.")
    items = row.get("items") or []
    known = {"id","title","status","completedTime","isAllDay","sortOrder","startDate","timeZone"}
    for item in items:
        if (not isinstance(item,dict) or set(item) - known or not isinstance(item.get("title"),str)
                or item.get("status",0) not in (0,1)):
            unsupported("the checklist items contain unsupported fields or statuses.")
        for key in ("startDate","completedTime"):
            if item.get(key):
                try:
                    moment(item[key], timezone.utc)
                except ValueError:
                    unsupported("a checklist item has a date without a time zone.")
    extras = sorted(k for k,v in row.items() if k not in SIMPLE_FIELDS and v not in (None, "", 0, [], {}))
    if extras:
        unsupported("splitting the series would discard these fields: " + ", ".join(extras) + ".")
    if any("," in tag for tag in row.get("tags") or []):
        unsupported("the tag name contains a list separator.")
    try:
        children = read("project", "data", row["projectId"]).get("tasks", [])
        if any(t.get("parentId") == row["id"] and not t.get("deleted") for t in children):
            unsupported("this task has subtasks.")
        if read("task", "comment", "list", row["projectId"], row["id"]):
            unsupported("this task has comments linked to the original series.")
    except subprocess.CalledProcessError as exc:
        if re.search(r"\b(?:403|404)\b", str(exc.stderr)):
            unsupported("the subtasks and comments for this series could not be verified.")
        raise


def shifted_rule(parts, delta, explicit_rule, tz, target_tz):
    """Carry the remaining count/end, while shifting a weekly pattern by local days."""
    if explicit_rule == "":
        return ""
    result = dict(parts) if explicit_rule is None else rule_parts(explicit_rule)
    if explicit_rule is not None and not {"UNTIL","COUNT"}.intersection(result):
        result.update({k:parts[k] for k in ("UNTIL","COUNT") if k in parts})
    if "UNTIL" in result and (explicit_rule is None or "UNTIL=" not in explicit_rule):
        bound = datetime.strptime(result["UNTIL"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        result["UNTIL"] = utc_bound((bound.astimezone(tz).replace(tzinfo=None) + delta).replace(tzinfo=target_tz))
    return result


def check_baseline(req, row, tz):
    base, changes = req.get("base") or {}, req["changes"]
    remote = form(row, tz)
    # A selected section belongs to the project in which it was picked.
    if "columnId" in changes and row["projectId"] != req["pid"]:
        raise ValueError("The task changed in TickTick. Check the series list.")
    meta = base.get("recurrence")
    # Even the legacy version hash can omit exception dates and repeatFrom.
    if isinstance(meta, dict):
        if (str(meta.get("repeatFrom") or "0") != str(row.get("repeatFrom") or "0")
                or (meta.get("timeZone") or str(tz)) != (row.get("timeZone") or str(tz))
                or any(sorted(meta.get(k) or []) != sorted(row.get(k) or []) for k in ("exDate","exDates"))):
            raise ValueError("The task changed in TickTick. Check the series settings.")
    if "repeatFrom" in changes:
        from .calendar_edit import repeat_basis
        if ("repeatFrom" not in base or base.get("repeatFlag") != remote["repeatFlag"] or
                repeat_basis(row) not in (base["repeatFrom"], changes["repeatFrom"])):
            raise ValueError("Conflict: the recurrence base changed in TickTick.")
    if base.get("version") == version(row):
        return
    if (not base.get("version") or not isinstance(meta, dict)
            or not {"start","end","allDay","repeatFlag"} <= base.keys()
            or base["repeatFlag"] != remote["repeatFlag"] or base["allDay"] != remote["allDay"]):
        raise ValueError("The task changed in TickTick. Check the series.")
    for key,other in (("start","end"),("end","start")):
        old = base[key] or base[other]
        now = remote[key] or remote[other]
        if not old or not now or moment(old,tz) != moment(now,tz):
            raise ValueError("The task changed in TickTick. Check the series dates.")


def merge_series_details(changes, base, row):
    """Apply local membership/item edits to current server collections."""
    from .calendar_edit import card_details
    current = card_details(row)
    merged = dict(changes)
    for key in ("tags", "checklist"):
        if key not in changes:
            continue
        if key not in base:
            raise ValueError("Conflict: the original series details are unavailable.")
        before, local, live = base[key], changes[key], current[key]
        if live == before or local == live:
            continue
        if key == "tags":
            merged[key] = sorted((set(live) - (set(before) - set(local))) | (set(local) - set(before)))
            continue
        # The old mobile format did not always identify checklist items. In
        # that case the local edit replaces the checklist as one field.
        if not all(all(isinstance(item, dict) and item.get("id") for item in items)
                   and len({item["id"] for item in items}) == len(items) for items in (before, local, live)):
            continue
        original, desired, remote = ({item["id"]: item for item in items} for items in (before, local, live))
        items = {i: item for i, item in remote.items() if i not in original}
        for i, item in desired.items():
            previous = original.get(i)
            edits = {k: v for k, v in item.items() if previous is None or k not in previous or previous[k] != v}
            if i in remote or edits:
                items[i] = {**remote.get(i, item), **edits}
        local_order = [i for i in desired if i in original]
        changed_order = local_order != [i for i in original if i in desired]
        first, second = (desired, remote) if changed_order else (remote, desired)
        merged[key] = [items[i] for i in dict.fromkeys([*first, *second]) if i in items]
    return merged


def make_plan(req, row, read, tz):
    changes = req["changes"]
    if (req.get("scope") not in ("one", "future", "all") or not isinstance(changes, dict)
            or not changes or set(changes) - EDITABLE):
        raise ValueError("Check the scope and fields of the series change.")
    check_baseline(req, row, tz)
    if row.get("deleted") or row.get("status") != 0:
        raise ValueError("The task was closed or deleted in TickTick.")
    if not row.get("repeatFlag"):
        raise ValueError("The task changed in TickTick. Its recurrence rule is missing.")
    try:
        local_tz = ZoneInfo(row.get("timeZone") or str(tz))
    except ZoneInfoNotFoundError:
        unsupported("the series time zone is unknown.")
    initial = spec(row, local_tz)
    first = moment(initial["start"] or initial["end"], local_tz)
    length = moment(initial["end"] or initial["start"], local_tz) - first
    at = req.get("at")
    if isinstance(at, str) and re.fullmatch(r"[0-9]{1,12}", at):
        at = int(at)
    if type(at) is not int or not 0 <= at <= 253402300799 or length < timedelta():
        raise ValueError("Check the occurrence time.")
    selected = datetime.fromtimestamp(at, local_tz)
    single = req["scope"] == "one"
    entire = req["scope"] == "all"
    whole_metadata = (entire or req["scope"] == "future" and selected == first) and not (
        {"start","end","allDay","repeatFlag","timeZone"} & changes.keys())
    if selected < first:
        raise ValueError("Check the occurrence date.")
    if whole_metadata:
        # No split or recurrence change is needed for a direct content edit.
        parts, index, following = None, 0, None
    else:
        if row.get("exDate") or row.get("exDates") or str(row.get("repeatFrom") or "0") not in ("0","2"):
            unsupported("the series has exceptions or repeats based on completion.")
        parts, index, following = series_dates(initial["repeatFlag"], first, selected)
    copying = not entire and bool(index or single and following)
    if copying:
        check_clone(row, read)
    if single and (changes.get("repeatFlag") or "repeatFrom" in changes):
        unsupported("a single occurrence cannot specify a new recurrence rule.")
    at_date = lambda d: d.isoformat(timespec="seconds")
    def occurrence(d):
        return {**initial, "start":at_date(d) if initial["start"] else None,
                "end":at_date(d+length) if initial["end"] else None}
    chosen = occurrence(selected)
    if (("start" in changes) != ("end" in changes) or "start" not in changes
            and changes.get("allDay", initial["allDay"]) != initial["allDay"]):
        raise ValueError("Check the start and end of the interval.")
    from .calendar_edit import validate_card_details, validate_repeat_basis
    validate_card_details(changes, row)
    validate_repeat_basis(changes, row)
    changes = merge_series_details(changes, req["base"], row)
    chosen.update({k:v for k,v in changes.items() if k not in ("targetPid","repeatFlag","checklist")})
    if "checklist" in changes:
        chosen.update(items=changes["checklist"], kind="CHECKLIST")
    if "targetPid" in changes:
        if not isinstance(changes["targetPid"],str) or not changes["targetPid"].strip():
            raise ValueError("Check the task list.")
        chosen["pid"] = changes["targetPid"]
        if chosen["pid"] != initial["pid"]:
            # Section IDs are local to their list. As in task move, the
            # destination project determines the section for the moved item.
            chosen["columnId"] = None
    if (not isinstance(chosen["title"], str) or not chosen["title"].strip() or
            not isinstance(chosen["body"], str) or type(chosen["priority"]) is not int or
            chosen["priority"] not in (0,1,3,5) or type(chosen["allDay"]) is not bool):
        raise ValueError("Check the task title, priority and time.")
    chosen["title"] = chosen["title"].strip()
    if not isinstance(chosen["reminders"],list) or any(not isinstance(x,str) or not x.startswith("TRIGGER:") or "," in x for x in chosen["reminders"]):
        raise ValueError("Check the reminder time.")
    chosen["reminders"] = sorted(chosen["reminders"])
    try:
        target_tz = ZoneInfo(chosen["timeZone"])
    except (ValueError, TypeError, ZoneInfoNotFoundError):
        raise ValueError("Check the time zone.")
    start = moment(chosen["start"] or chosen["end"], target_tz)
    end = moment(chosen["end"] or chosen["start"], target_tz)
    if end < start:
        raise ValueError("The end must be at or after the start.")
    offset = start.replace(tzinfo=None) - selected.replace(tzinfo=None)
    if entire:
        # Input dates describe the occurrence under the pointer. Apply its
        # local wall-clock displacement and edited length to the active anchor.
        new_length = end - start
        start = (first.replace(tzinfo=None) + offset).replace(tzinfo=target_tz)
        end = start + new_length
    if chosen["start"]: chosen["start"] = at_date(start)
    if chosen["end"]: chosen["end"] = at_date(end)
    if single:
        chosen["repeatFlag"] = ""
    elif parts is not None:
        anchor = first if entire else selected
        pattern = shifted_rule(tail_rule(parts, 0 if entire else index), offset, changes.get("repeatFlag"), local_tz, target_tz)
        if pattern and start.date() != anchor.date() and "BYDAY" in pattern and "repeatFlag" not in changes:
            if pattern["FREQ"] != "WEEKLY" or {"BYMONTH","BYMONTHDAY"}.intersection(pattern):
                unsupported("changing the day for this rule requires the TickTick editor.")
            days = (start.date() - anchor.date()).days
            def shift_weekday(day):
                return WEEKDAYS[(WEEKDAYS.index(day)+days)%7]
            pattern["BYDAY"] = ",".join(shift_weekday(day) for day in pattern["BYDAY"].split(","))
            if int(pattern.get("INTERVAL",1)) > 1 and "," in pattern["BYDAY"]:
                pattern["WKST"] = shift_weekday(pattern.get("WKST","MO"))
        chosen["repeatFlag"] = rule_text(pattern) if pattern else ""
        if pattern and rrulestr(chosen["repeatFlag"], dtstart=start).after(start, inc=True) != start:
            unsupported("the new interval falls outside the recurrence rule or its boundary.")
    if not chosen["repeatFlag"]:
        chosen["repeatFrom"] = ""
    plans = {}
    if index and not entire:
        prefix = dict(parts)
        if "COUNT" in parts:
            prefix["COUNT"] = str(index)
        else:
            prefix["UNTIL"] = utc_bound(selected-timedelta(seconds=1))
        plans["original"] = {**initial, "repeatFlag":rule_text(prefix)}
        plans["branch"] = chosen
    else:
        plans["original"] = chosen
    if single and following:
        tail = occurrence(following)
        tail["repeatFlag"] = rule_text(tail_rule(parts,index+1))
        plans["tail"] = tail
    return independent_checklists(plans, req["request"])


def independent_checklists(plans, request_id):
    # Checklist items belong to one task. Give cloned items independent,
    # deterministic IDs; the original task keeps every existing item ID.
    for role, plan in plans.items():
        if role != "original" and plan["items"]:
            plan["items"] = [dict(item, id=uuid.uuid5(uuid.UUID(request_id),
                                  f"{role}:{i}:{item.get('id','')}").hex[:24])
                             for i,item in enumerate(plan["items"])]
    return plans



def epoch_seconds(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,12}", value):
        value = int(value)
    if type(value) is not int or not 0 < value <= 253402300799:
        raise ValueError("Check the times of the selected occurrences.")
    return value


def shift_interval(changes, zone):
    if (not isinstance(changes, dict) or set(changes) != {"start","end","allDay"}
            or type(changes["allDay"]) is not bool):
        raise ValueError("Check the start and end times of the selected occurrences.")
    start, end = (moment(changes[key], zone) for key in ("start", "end"))
    if end.timestamp() < start.timestamp():
        raise ValueError("The end must be at or after the start.")
    return start, end, changes["allDay"]


def selected_plan(req, row, read, tz):
    """Partition the original rule once, before issuing the first write."""
    raw = req.get("ats")
    if not isinstance(raw, list) or len(raw) < 2:
        raise ValueError("Choose multiple distinct occurrences.")
    ats = {epoch_seconds(value) for value in raw}
    anchor = epoch_seconds(req.get("at"))
    if len(ats) != len(raw) or anchor not in ats:
        raise ValueError("Check the set of selected occurrences.")
    if row.get("deleted") or row.get("status") != 0 or not row.get("repeatFlag"):
        raise ValueError("The task changed in TickTick. Check the series.")
    if row.get("exDate") or row.get("exDates") or str(row.get("repeatFrom") or "0") not in ("0","2"):
        unsupported("the series has exceptions or repeats based on completion.")
    try:
        zone = ZoneInfo(row.get("timeZone") or str(tz))
    except (ValueError, ZoneInfoNotFoundError):
        unsupported("the series time zone is unknown.")
    target = shift_interval(req.get("changes"), zone)
    check_baseline(req, row, tz)
    initial = spec(row, zone)
    first = moment(initial["start"] or initial["end"], zone)
    length = moment(initial["end"] or initial["start"], zone) - first
    if length < timedelta():
        raise ValueError("Check the original task duration.")
    parts = rule_parts(initial["repeatFlag"])
    pattern = iter(rrulestr(initial["repeatFlag"], dtstart=first))
    last = max(ats)
    dates, selected = [], []
    for occurrence in islice(pattern, 20000):
        at = int(occurrence.timestamp())
        if at > last or not dates and at != first.timestamp():
            break
        if at in ats:
            selected.append((len(dates), at))
        dates.append(occurrence)
        if at == last:
            following = next(pattern, None)
            if following is not None:
                dates.append(following)
            break
    if len(selected) != len(ats) or {at for _, at in selected} != ats:
        unsupported("the selected date does not occur in the available series.")

    # Explicit targets carry the calendar's actual drag coordinates, including a
    # per-occurrence duration that can differ around a daylight-saving boundary.
    targets = {}
    if "occurrences" in req:
        supplied = req["occurrences"]
        if not isinstance(supplied, list) or len(supplied) != len(ats):
            raise ValueError("Check the intervals for the selected occurrences.")
        for entry in supplied:
            if not isinstance(entry, dict):
                raise ValueError("Check the intervals for the selected occurrences.")
            targets[epoch_seconds(entry.get("at"))] = shift_interval(entry.get("changes"), zone)
        if (targets.keys() != ats or targets[anchor][2] != target[2] or
                any(targets[anchor][i].timestamp() != target[i].timestamp() for i in (0,1))):
            raise ValueError("Check the intervals for the selected occurrences.")
    else:
        anchor_start = datetime.fromtimestamp(anchor, zone)
        if target[2] != initial["allDay"]:
            raise ValueError("Specify an interval for each selected occurrence.")
        local_shift = target[0].replace(tzinfo=None) - anchor_start.replace(tzinfo=None)
        delta = target[0].timestamp() - anchor
        for index, at in selected:
            source_start = dates[index]
            source_end = source_start + length
            if target[2]:
                start, end = source_start + local_shift, source_end + local_shift
            else:
                start = datetime.fromtimestamp(at + delta, zone)
                end = datetime.fromtimestamp(source_end.timestamp() + delta, zone)
            targets[at] = (start, end, target[2])
        if targets[anchor][1].timestamp() != target[1].timestamp():
            raise ValueError("Keep the duration of the selected occurrence when moving it.")
    check_clone(row, read)

    plans, ranges = {}, {}
    def add(role, start_index, stop_index, picked=False):
        source_date = dates[start_index]
        at = int(source_date.timestamp())
        role = role if plans else "original"
        if picked:
            start, end, all_day = targets[at]
            wanted = {**initial, "start":start.isoformat(), "end":end.isoformat(), "allDay":all_day,
                      "repeatFlag":"", "repeatFrom":""}
        else:
            # Some zones skip an entire local hour (or day). Restarting a rule
            # on such an imaginary wall time would shift its later occurrences.
            end_date = source_date + length
            for boundary in (source_date, end_date):
                wall = datetime.fromtimestamp(boundary.timestamp(), zone)
                if wall.replace(tzinfo=None) != boundary.replace(tzinfo=None):
                    unsupported("the remaining series includes a nonexistent local time.")
            pattern = tail_rule(parts, start_index)
            if stop_index is not None:
                if "COUNT" in pattern:
                    pattern["COUNT"] = str(stop_index-start_index)
                else:
                    pattern["UNTIL"] = utc_bound(dates[stop_index].astimezone(timezone.utc) - timedelta(seconds=1))
            wanted = {**initial, "start":source_date.isoformat() if initial["start"] else None,
                      "end":end_date.isoformat() if initial["end"] else None,
                      "repeatFlag":rule_text(pattern)}
        plans[role] = wanted
        ranges[role] = {"fromAt":at, "untilAt":int(dates[stop_index].timestamp()) if stop_index is not None else None,
                        "selected":picked}

    cursor = 0
    for index, at in selected:
        if cursor < index:
            add(f"keep-{int(dates[cursor].timestamp())}", cursor, index)
        cursor = index + 1
        add(f"pick-{at}", index, cursor if cursor < len(dates) else None, True)
    if cursor < len(dates):
        add("tail", cursor, None)
    return independent_checklists(plans, req["request"]), ranges


def checkpoint(path, data):
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def stage(entry, request_id, role, read, save):
    """The CLI has no client-assigned ID. A unique title identifies a lost create ACK."""
    wanted = entry["wanted"]
    pid = wanted["pid"]
    marker = "JERY · " + str(uuid.uuid5(uuid.UUID(request_id), role))
    if entry.get("stageId"):
        rid = entry["stageId"]
    elif entry.get("creating"):
        candidates = [t for t in read("project","data",pid).get("tasks", [])
                      if t.get("projectId") == pid and t.get("title") == marker and not t.get("deleted")]
        if len(candidates) != 1:
            raise RuntimeError("TickTick has not confirmed creation of the series segment yet. Retrying will check without creating a duplicate.")
        rid = candidates[0]["id"]
    else:
        if any(t.get("title") == marker for t in read("project","data",pid).get("tasks", [])):
            raise ValueError("Series segment ID conflict.")
        entry["creating"] = True
        save()
        try:
            receipt = read("task", "create", "--project", pid, "--title", marker)
        except subprocess.CalledProcessError as exc:
            # A definite refusal did not create a task; unknown outcomes must
            # be recovered by marker before a second POST can ever be issued.
            if re.search(r"\b(?:400|401|403|404|422|429|ENOTFOUND|EAI_AGAIN|ECONNREFUSED)\b", str(exc.stderr)):
                entry["creating"] = False
                save()
            raise
        rid = receipt["id"]
    entry["stageId"] = rid
    save()
    try:
        row = locate(read, rid, pid)
    except ValueError as exc:
        if any(label in str(exc).casefold() for label in ("not found", "не найдена")):
            raise RuntimeError("The new segment is not visible in the TickTick list yet.") from exc
        raise
    if row.get("title") != marker or row.get("status") != 0 or row["projectId"] != pid or row.get("deleted"):
        raise ValueError("Series segment draft conflict.")
    entry.update(id=rid, beforeVersion=version(row), sourcePid=pid)
    save()


def checklist_values(items, cloned):
    values = []
    for item in items:
        clean = {key:value for key,value in item.items() if value is not None}
        if cloned:
            clean.pop("id", None)
        for key in ("completedTime","startDate"):
            if clean.get(key):
                clean[key] = moment(clean[key], timezone.utc).isoformat()
        clean.setdefault("status",0)
        clean.setdefault("isAllDay",False)
        values.append(clean)
    return values


def checklist_matches(actual, wanted, cloned=False):
    observed = checklist_values(actual, cloned)
    expected = checklist_values(wanted, cloned)
    if len(observed) != len(expected):
        return False
    for row, item in zip(observed, expected):
        # TickTick supplies these when a newly created item omits them.
        for key in ("id", "timeZone", "sortOrder"):
            if key not in item:
                row.pop(key, None)
        if row != item:
            return False
    return True


def field_changes(row, wanted, cloned=False):
    current = spec(row, ZoneInfo(wanted["timeZone"]))
    args = []
    for key, flag in KEY_FLAGS.items():
        value = wanted[key]
        if current[key] == value and not (key == "timeZone" and cloned and not row.get("timeZone")):
            continue
        if key == "items" and checklist_matches(current[key], value, cloned):
            continue
        if key == "columnId" and (row["projectId"] != wanted["pid"] or value is None):
            continue
        if key == "sortOrder" and value is None:
            continue
        if key == "repeatFrom" and (not wanted["repeatFlag"] or value == "" and current[key] in ("0","2")):
            continue
        if key == "body" and wanted["kind"] == "CHECKLIST":
            flag = "--desc"
        if key == "items":
            value = json.dumps(value,ensure_ascii=False,separators=(",",":"))
        if key in ("tags","reminders"):
            value = ",".join(value)
        if key in ("start","end") and value is None:
            value = "null"
        args.extend([flag, str(value)])
    for key, flag in (("parentId","--parent-id"),("estimatedDuration","--estimated-duration"),("estimatedPomo","--estimated-pomo")):
        if key in wanted and row.get(key) != wanted[key]:
            args.extend([flag, str(wanted[key])])
    if wanted["allDay"] != current["allDay"]:
        args.append("--all-day" if wanted["allDay"] else "--no-all-day")
    return args


def apply_part(entry, read, save):
    wanted = entry["wanted"]
    src, dest, rid = entry["sourcePid"], wanted["pid"], entry["id"]
    row = locate(read, rid, src, dest)
    if row["projectId"] not in (src,dest) or row.get("status") != 0 or row.get("deleted"):
        raise ValueError("The task changed in TickTick. Check the series.")
    cloned = bool(entry.get("stageId"))
    args = field_changes(row, wanted, cloned)
    if args:
        if entry.get("done") or version(row) != entry["beforeVersion"]:
            raise ValueError("The task changed in TickTick. Check the series fields.")
        read("task", "update", rid, "--project", row["projectId"], *args)
        row = locate(read, rid, src, dest)
        if field_changes(row, wanted, cloned):
            raise RuntimeError("TickTick has not confirmed the series segment fields yet.")
        entry["beforeVersion"] = version(row)
        save()
    if row["projectId"] != dest:
        if entry.get("done"):
            raise ValueError("The task changed in TickTick. Check the list.")
        read("task", "move", "--from", src, "--to", dest, "--task", rid)
        row = locate(read, rid, dest, src)
    if (row["projectId"] != dest or row.get("deleted") or row.get("status") != 0
            or field_changes(row, wanted, cloned)):
        raise RuntimeError("TickTick has not confirmed the series segment yet.")
    entry["done"] = True
    entry["verified"] = verified_result(row, "series-edit")
    # Use the same task shape as the dashboard snapshot. The calendar can target
    # a confirmed branch by its real ID before the full snapshot is refreshed.
    entry["verified"]["record"] = calendar_record(row, {})
    save()


def edit_series(req, read, tz, store):
    """Called with the calendar actions lock held; every remote write is recoverable."""
    request_id = str(uuid.UUID(req["request"]))
    path = Path(store) / ("series-" + request_id + ".json")
    fingerprint = hashlib.sha256(json.dumps(req,sort_keys=True).encode()).hexdigest()
    state = None
    if path.exists():
        state = json.loads(path.read_text())
        if state["fingerprint"] != fingerprint:
            raise ValueError("Series change ID conflict.")
        if "result" in state:
            return state["result"]
    if state is None or state.get("started") is False:
        row = locate(read, req["id"], req["pid"])
        try:
            ranges = None
            if req.get("scope") == "selected":
                plans, ranges = selected_plan(req, row, read, tz)
            else:
                plans = make_plan(req, row, read, tz)
        except (IndexError, OverflowError, OSError) as exc:
            unsupported("the occurrence date is ambiguous.")
        state = dict(fingerprint=fingerprint, source=row, started=False,
                     parts={role:dict(wanted=wanted) for role,wanted in plans.items()})
        if ranges is not None:
            state["ranges"] = ranges
        state["parts"]["original"].update(id=row["id"], sourcePid=row["projectId"], beforeVersion=version(row))
        checkpoint(path, state)
    parts = state["parts"]
    # Older in-flight TEXT splits predate checklist field verification.
    for entry in parts.values():
        if "kind" not in entry["wanted"]:
            source = state["source"]
            entry["wanted"].update(kind=source.get("kind") or "TEXT", items=source.get("items") or [],
                                   checklistContent=source.get("content","") if source.get("kind") == "CHECKLIST" else "")
    save = lambda: checkpoint(path, state)
    try:
        original_entry = parts["original"]
        original = locate(read, req["id"], req["pid"], original_entry["wanted"]["pid"])
        if state.get("started") is False:
            if original != state["source"]:
                raise RuntimeError("The source changed before the first write. Retrying the selection.")
            # A previously staged request must retain its exact plan and marker IDs.
            state["started"] = True
            save()
        if (original.get("deleted") or original.get("status") != 0 or
                version(original) != original_entry["beforeVersion"] and field_changes(original, original_entry["wanted"])):
            raise ValueError("The task changed in TickTick. Check the original series.")
        # Confirm each replacement before shortening the source. If the service
        # stops responding here the original schedule is still intact.
        for role, entry in parts.items():
            if role != "original":
                if not entry.get("id"):
                    stage(entry, request_id, role, read, save)
                apply_part(entry, read, save)
        apply_part(parts["original"], read, save)
    except ValueError as exc:
        raise ValueError("Series split started. " + str(exc)) from exc
    except RuntimeError as exc:
        # Non-terminal: the queue retries the identical payload and UUID.
        raise ValueError("TickTick has not confirmed the series split yet. " + str(exc)) from exc
    original = parts["original"]["verified"]
    result = {k:v for k,v in original.items() if k != "record"}
    result["expected"] = [dict(entry["verified"], role=role) for role,entry in parts.items()]
    branch_role = "branch"
    if "ranges" in state:
        result["branches"] = []
        for part in result["expected"]:
            interval = state["ranges"][part["role"]]
            part.update(interval)
            if interval["selected"]:
                result["branches"].append({"at":str(interval["fromAt"]), "id":part["id"]})
                if interval["fromAt"] == int(req["at"]):
                    branch_role = part["role"]
    for role in ("branch","tail"):
        if role == "tail" and role not in parts:
            continue
        stamp = parts.get(branch_role if role == "branch" else role, parts["original"])["verified"]
        for key, name in (("id","Id"),("pid","Pid"),("remoteVersion","Version"),("remoteModified","Modified")):
            result[role+name] = stamp[key]
    # Only unfinished work needs source snapshots and replay details.
    checkpoint(path, {"fingerprint":fingerprint, "result":result})
    return result
