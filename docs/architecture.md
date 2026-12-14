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

## First desktop schema

The application data directory is resolved with Tauri's `app_local_data_dir`. The installed build uses `dev.mellorin.calendar/calendar.sqlite3` under the platform's local application data root. Debug builds insert `development/` before the filename.

| Platform | Default folder |
| --- | --- |
| macOS | `~/Library/Application Support/dev.mellorin.calendar/` |
| Windows | `%LOCALAPPDATA%\\dev.mellorin.calendar\\` |
| Linux | `$XDG_DATA_HOME/dev.mellorin.calendar/`, normally `~/.local/share/dev.mellorin.calendar/` |

Schema 1 uses a `calendar` table with a composite primary key `(bucket, id)`. Each list, task or event, block, import source and preference record has an individual JSON payload. A series owns its exceptions. Layer names belong to preferences, and each scheduled item stores its own layer. Calendar and block markers are stable enum values. Rendering maps them to [theme styles](../src/theme.css). Selection, edit buffers, undo history, drag previews and the example workspace are temporary.

Rust reads a consistent snapshot at startup and applies only changed rows within a revision-checked SQLite transaction. The database uses WAL and full synchronization. A failed operation rolls back the entire revision. Another window that is already stale must export or reload. The application initializes new files and refuses newer schema versions. Before the first incompatible schema change, add migration fixtures and a verified pre-upgrade backup. A raw copy of the main file while WAL is active is not a supported backup.

Versioned JSON is the full portable backup. Restore validates identities, references, bounds and repeat rules, shows a preview and requires a separate replacement action. An iCalendar export is for interoperability and omits application-only settings and grouping. Treat local files as private. This alpha has no application-level encryption.

The development server uses its own IndexedDB database in the browser. The installed build uses Tauri commands and SQLite. A selected .ics or Markdown file is parsed locally. Fetching an HTTPS or webcal URL is an explicit single request, with no redirects or stored private feed URL. Reimport of the same named source adds previously unseen entries and preserves local edits. No background source refresh runs. See the [learning proposal](learning.md) for the later permission boundaries.
