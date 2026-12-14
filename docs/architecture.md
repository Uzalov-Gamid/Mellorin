# Standalone architecture

The standalone calendar owns its data. Every persistent entity belongs to the local SQLite database. A file is an explicit import, an export, or a recovery copy. The application never discovers or loads a vault, a calendar account or an external task tool on startup.

| Boundary | Responsibility |
| --- | --- |
| React and TypeScript | Navigation, accessible controls, editor state, drag preview and rendering the visible period. |
| Calendar domain | Civil dates, durations, recurrence exceptions, grouping, layout and focus layers. Pure functions and synthetic fixtures keep behavior reproducible. |
| Rust and Tauri | Narrow commands for reading, applying a revision, backup and explicit connectors. Validate input and keep access to device capabilities out of page content. |
| SQLite | Stable entity IDs, lists, blocks, task details, series, exceptions, layers, settings, sources, import identities and future learning records. Commit related writes together. |

Use [Tauri's process model](https://v2.tauri.app/concept/process-model/) to separate the webview from native capabilities. [SQLite](https://www.sqlite.org/whentouse.html) is the local application database. The desktop app owns a single file per profile. Use forward migrations and preserve a restorable copy before a destructive upgrade. Keep credentials in the operating system keychain when a provider requires them. Store only a reference in the database.

## Invariants

- An edit has one stable identity. Overlapping items and tasks with identical titles remain independent.
- A recurring exception is identified by the series and original local date. Moving the occurrence leaves its identity intact.
- A layer switch never changes an appointment. Dropping a group writes one revision. A stale write fails explicitly.
- Local edits work offline. Optional connectors may update the local copy only after selection and consent. A failure cannot erase a local schedule.
- Future AI output is declarative data validated against a versioned schema. The model cannot execute scripts or write to arbitrary paths.
