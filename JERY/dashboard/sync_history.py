"""Bounded local history of dashboard syncs. Store outcomes, never task contents."""
import sqlite3
import time
import subprocess
from contextlib import contextmanager
from pathlib import Path

from .local_settings import local_path

DATABASE = local_path("paths.syncDatabase", "JERY/dashboard/.local/sync.sqlite3")
WEEK = 7 * 86400


# Display historical records and records from older sync clients in English.
LEGACY_LABELS = {
    "Операция не подтверждена": "Operation unconfirmed",
    "TickTick временно ограничил частоту запросов": "TickTick temporarily limited the request rate",
    "TickTick отклонил авторизацию": "TickTick rejected authorization",
    "Не удалось получить ответ TickTick": "TickTick did not respond",
    "Истекло время ожидания ответа": "Request timed out",
    "Готово": "Done",
    "Завершение занятия": "Finish lesson",
    "Обновление дашборда": "Refresh dashboard",
    "Календарь": "Calendar",
    "Данные сна": "Sleep data",
    "Подбор задач": "Find tasks",
    "Планирование задачи": "Schedule task",
    "Перенос задачи": "Move task",
    "Свободные окна": "Free time",
    "Напоминание": "Reminder",
    "Подключено к текущей синхронизации": "Joined the current sync",
    "Общий запрос завершён": "Shared request completed",
    "Данные не подтверждены": "Data unconfirmed",
    "Календарь · чтение": "Calendar · read",
    "Календарь · создание": "Calendar · create",
    "Календарь · перенос задачи": "Calendar · move task",
    "Календарь · изменение повторений": "Calendar · edit occurrences",
    "Календарь · изменение": "Calendar · update",
    "Календарь · удаление": "Calendar · delete",
    "Календарь · снятие времени": "Calendar · unschedule",
    "Колледж": "College",
    "Проверка расписания": "Schedule check",
    "GitHub недоступен": "GitHub unavailable",
    "Не удалось подтвердить расписание группы": "Could not verify the group schedule",
    "Не удалось сверить пары с TickTick": "Could not compare classes with TickTick",
    "Совпадает с TickTick": "Matches TickTick"
}


def display_label(value):
    for old, new in (("Расхождений · ", "Differences · "), ("Назначено мне · ", "Assigned to me · ")):
        if value.startswith(old):
            return new + value[len(old):]
    return LEGACY_LABELS.get(value, value)


@contextmanager
def connection():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DATABASE, timeout=8)
    try:
        with db:
            db.execute("""CREATE TABLE IF NOT EXISTS events
                (id INTEGER PRIMARY KEY, at INTEGER, source TEXT, origin TEXT,
                 operation TEXT, state TEXT, detail TEXT)""")
            yield db
    finally:
        db.close()


def record(source, origin, operation, state, detail=""):
    now = int(time.time())
    with connection() as db:
        db.execute("DELETE FROM events WHERE at < ?", (now - WEEK,))
        return db.execute("INSERT INTO events VALUES(NULL,?,?,?,?,?,?)",
                          (now, source, origin, operation, state, detail)).lastrowid


def finish(event_id, state, detail):
    with connection() as db:
        db.execute("UPDATE events SET state=?,detail=? WHERE id=?", (state, detail, event_id))


def recent(limit):
    with connection() as db:
        db.row_factory = sqlite3.Row
        rows = db.execute(
            "SELECT * FROM events WHERE at>=? ORDER BY at DESC,id DESC LIMIT ?",
            (int(time.time()) - WEEK, limit))
        return [dict(row, source=display_label(row["source"]), operation=display_label(row["operation"]),
                     detail=display_label(row["detail"])) for row in rows]


@contextmanager
def attempt(source, origin, operation):
    event_id = record(source, origin, operation, "running")
    try:
        yield
    except BaseException as err:
        detail = "Operation unconfirmed"
        if isinstance(err, subprocess.CalledProcessError):
            diagnostic = str(err.stderr or "").lower()
            if "429" in diagnostic or "rate limit" in diagnostic or "too many" in diagnostic:
                detail = "TickTick temporarily limited the request rate"
            elif any(code in diagnostic for code in ("401", "403", "unauthorized")):
                detail = "TickTick rejected authorization"
            else:
                detail = "TickTick did not respond"
        elif isinstance(err, subprocess.TimeoutExpired):
            detail = "Request timed out"
        finish(event_id, "error", detail)
        raise
    else:
        finish(event_id, "ok", "Done")
