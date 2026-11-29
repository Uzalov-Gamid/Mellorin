"""Resolve current TickTick list membership across the project and date endpoints."""


def current_task_rows(lists, dated):
    tasks = {}
    for pid, rows in lists.items():
        for row in rows:
            if row.get("status") != 0 or row.get("deleted") or row.get("projectId") != pid:
                continue
            previous = tasks.get(row["id"])
            if previous is None or (row.get("modifiedTime") or "") >= (previous.get("modifiedTime") or ""):
                tasks[row["id"]] = row
    # The date index can still contain the old project after a move. Membership
    # of active tasks comes from the lists, while the index also covers history and Inbox.
    for t in dated:
        if t.get("deleted"):
            continue
        previous = tasks.get(t["id"])
        if previous is not None:
            if t.get("status") != 2 or (t.get("modifiedTime") or "") <= (previous.get("modifiedTime") or ""):
                continue
        elif t.get("status") == 0 and t.get("projectId") in lists:
            continue
        tasks[t["id"]] = t
    return tasks
