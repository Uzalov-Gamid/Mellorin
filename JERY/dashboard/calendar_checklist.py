"""TickTick checklist order, preconditions, and verified item identities."""
from datetime import datetime, timezone


def visual_items(items):
    # The API's array order is not reliable when it supplies ranks. Old unranked
    # lists retain their array order, as do ties (Python sorting is stable).
    if all(type(item.get("sortOrder")) is int for item in items):
        return sorted(items, key=lambda item: item["sortOrder"])
    return list(items)


def wire_items(items):
    """The editor supplies visual order, including for newly added items."""
    if len(items) < 2:
        return items
    ranks = [item.get("sortOrder") for item in items]
    if all(type(rank) is int for rank in ranks) and all(a < b for a, b in zip(ranks, ranks[1:])):
        return items
    # Give every row a rank if mixed old/new ranks cannot describe that order.
    return [dict(item, sortOrder=index * 65536) for index, item in enumerate(items)]


def fields(item):
    result = {key: value for key, value in item.items() if value is not None and key != "sortOrder"}
    for key in ("startDate", "completedTime"):
        if result.get(key):
            result[key] = datetime.fromisoformat(result[key]).astimezone(timezone.utc).isoformat()
    result.setdefault("status", 0)
    result.setdefault("isAllDay", False)
    return result


def same_before(actual, expected):
    return [fields(item) for item in visual_items(actual)] == [fields(item) for item in visual_items(expected)]


def accepted_items(actual, wanted, known_ids=None):
    """A read-back may assign IDs only to items absent from the write's baseline."""
    if len(actual) != len(wanted):
        return None
    known = {item.get("id") for item in wanted} if known_ids is None else set(known_ids)
    known.discard(None)
    rows = visual_items(actual)
    aliases, seen, wanted_ids = {}, set(), {item["id"] for item in wanted if item.get("id")}
    for row, item in zip(rows, wanted):
        observed, expected = fields(row), fields(item)
        saved_id, wanted_id = observed.pop("id", None), expected.pop("id", None)
        if saved_id and saved_id in seen:
            return None
        seen.add(saved_id)
        if wanted_id != saved_id:
            if wanted_id in known or saved_id in known or saved_id in wanted_ids or wanted_id and not saved_id:
                return None
            if wanted_id:
                aliases[wanted_id] = saved_id
        for key in ("timeZone", "completedTime"):
            if key not in expected and (key == "timeZone" or expected["status"] == 1):
                observed.pop(key, None)
        if observed != expected:
            return None
    return {"checklist": rows, "checklistAliases": aliases}
