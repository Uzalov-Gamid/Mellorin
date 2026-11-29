"""Create an independent TickTick copy, including after an uncertain POST response."""
import hashlib
import json
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .calendar_edit import form, locate, matches, version
from .calendar_series import apply_part, check_clone, checkpoint, spec, stage, unsupported


def duplicate_task(req, read, tz, store):
    # The caller holds the same cross-process lock as the ordinary create path.
    token = str(uuid.UUID(req["request"]))
    path = store / ("duplicate-" + token + ".json")
    fingerprint = hashlib.sha256(json.dumps(req, sort_keys=True).encode()).hexdigest()
    if path.exists():
        state = json.loads(path.read_text())
        if state["fingerprint"] != fingerprint:
            raise ValueError("Copy ID conflict.")
        if "result" in state:
            return state["result"]
    else:
        source = req["duplicateOf"]
        row = locate(read, source["id"], req["pid"])
        # Historical projections can omit descriptive fields. The authenticated
        # detail record supplies them; any fields the user actually saw must agree.
        observed = {**form(row, tz), **req}
        if (row.get("deleted") or row.get("status") not in (0, 2) or row.get("status") != source["sourceStatus"]
                or row["projectId"] != req["pid"] or source.get("version") and version(row) != source["version"]
                or not matches(row, "create", observed, tz)):
            raise ValueError("The source task changed in TickTick. Select it again.")
        # Completion and tracked work belong to the original. A copied task opens
        # independently, with its original parent and estimates where present.
        independent = dict(row)
        for key in ("parentId", "completedTime", "focusSummaries", "estimatedPomo", "estimatedDuration"):
            independent.pop(key, None)
        check_clone(independent, read)
        try:
            zone = ZoneInfo(row.get("timeZone") or str(tz))
        except (ValueError, ZoneInfoNotFoundError):
            unsupported("the source task has an unknown time zone.")
        wanted = spec(row, zone)
        for key in ("parentId", "estimatedPomo", "estimatedDuration"):
            if row.get(key):
                wanted[key] = row[key]
        wanted["items"] = [dict(item, id=uuid.uuid5(uuid.UUID(token), str(i)).hex[:24])
                           for i, item in enumerate(wanted["items"])]
        state = {"fingerprint":fingerprint, "part":{"wanted":wanted}}
        checkpoint(path, state)

    def save():
        checkpoint(path, state)

    part = state["part"]
    try:
        if not part.get("id"):
            stage(part, token, "duplicate", read, save)
        if part["id"] == req["duplicateOf"]["id"]:
            raise ValueError("TickTick returned the original task ID.")
        apply_part(part, read, save)
    except (ValueError, RuntimeError) as exc:
        raise type(exc)("Copy creation started. " + str(exc)) from exc
    result = {**part["verified"], "operation":"create"}
    checkpoint(path, {"fingerprint":fingerprint,"result":result})
    return result
