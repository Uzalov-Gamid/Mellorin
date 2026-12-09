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
    for row in dated:
        rid = row["id"]
        previous = tasks.get(rid)
        if previous is not None:
            moved = row.get("projectId") != previous.get("projectId")
            if moved and (row.get("deleted") or row.get("status") != 2):
                continue
            if (row.get("modifiedTime") or "") <= (previous.get("modifiedTime") or ""):
                continue
        elif row.get("status") == 0 and row.get("projectId") in lists:
            continue
        tasks[rid] = row
    return {rid: row for rid, row in tasks.items() if not row.get("deleted")}
