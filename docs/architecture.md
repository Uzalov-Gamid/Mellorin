# Standalone architecture

The standalone calendar owns its data. Every persistent entity belongs to the local SQLite database. A file is an explicit import, an export, or a recovery copy. The application never discovers or loads a vault, a calendar account or an external task tool on startup.

| Boundary | Responsibility |
| --- | --- |
| React and TypeScript | Navigation, accessible controls, editor state, drag preview and rendering the visible period. |
| Calendar domain | Civil dates, durations, recurrence exceptions, grouping, layout and focus layers. Pure functions and synthetic fixtures keep behavior reproducible. |
| Rust and Tauri | Narrow commands for reading, applying a revision, backup and explicit connectors. Validate input and keep access to device capabilities out of page content. |
| SQLite | Stable entity IDs, lists, blocks, task details, series, exceptions, layers, settings, sources, import identities and trash. Commit related writes together. |

Use [Tauri's process model](https://v2.tauri.app/concept/process-model/) to separate the webview from native capabilities. [SQLite](https://www.sqlite.org/whentouse.html) is the local application database. The desktop app owns a single file per profile. Use forward migrations and preserve a restorable copy before a destructive upgrade. Keep credentials in the operating system keychain when a provider requires them. Store only a reference in the database.

## Invariants

- An edit has one stable identity. Overlapping items and tasks with identical titles remain independent.
- A recurring exception is identified by the series and original local date. Moving the occurrence leaves its identity intact.
- Switching the calendar’s layer filter never edits an appointment. Selecting a layer in the editor updates only the draft until submission. Dropping a group writes one revision. A stale write fails explicitly.
- Local edits work offline. Optional connectors may update the local copy only after selection and consent. A failure cannot erase a local schedule.
- Future AI output is declarative data validated against a versioned schema. The model cannot execute scripts or write to arbitrary paths.

## Desktop schema and upgrades

The application data directory is resolved with Tauri's `app_local_data_dir`. The installed build uses `dev.mellorin.calendar/calendar.sqlite3` under the platform's local application data root. Debug builds insert `development/` before the filename.

| Platform | Default folder |
| --- | --- |
| macOS | `~/Library/Application Support/dev.mellorin.calendar/` |
| Windows | `%LOCALAPPDATA%\\dev.mellorin.calendar\\` |
| Linux | `$XDG_DATA_HOME/dev.mellorin.calendar/`, normally `~/.local/share/dev.mellorin.calendar/` |

SQLite uses `PRAGMA user_version = 3`. Each entity table has a composite primary key `(bucket, id)` and stores one JSON payload per row. All three tables share the revision counter in `meta`.

| Introduced | Table | Buckets |
| --- | --- | --- |
| 1 | `calendar` | `lists`, `tasks` (including events and notes), `blocks`, `sources`, `settings` |
| 2 | `workspace` | `templates`, `countdowns`, `sessions`, `journal`, `markers` |
| 3 | `trash` | `trash` (one entry per deletion, keyed by its own ID) |

[Initialization](../src-tauri/src/lib.rs) creates missing tables and sets the version in one immediate transaction. Upgrades from 1 or 2 preserve existing rows and the revision. Initialization, reads and writes reject versions above 3. SQLite uses WAL and full synchronization. Copying the main file alone while WAL is active can lose committed changes.

A series owns its exceptions, keyed by original local date. An exception can carry `single: true` to record an explicit single-occurrence edit. Layer names belong to preferences, and each scheduled item stores its own layer. List and block markers map to [theme styles](../src/theme.css). Section identities, order, per-list layout, folders and parent links travel with the affected records. Selection, edit buffers, undo history, drag previews and the example workspace are temporary.

## Revisions and conflicts

Rust reads a consistent snapshot and applies only changed rows in a revision-checked transaction. A deletion updates or removes the active task and adds its trash entry in the same revision. Restoration reverses both sides. A failed write rolls back the entire revision. [Undo and redo](../src/history.ts) track changes to tasks and trash together.

Native windows receive revision notices after a commit. Each keeps its own date, scroll, selection and navigation. The [client](../src/storage.ts) rebases unrelated queued changes. Conflicting edits to a record fail. If two windows change trash for the same original task, the client rejects the overlap even when the deletion IDs differ. This prevents duplicate entries and a restore racing with removal of its entry. After a stale write, the client accepts a newer snapshot only if it can verify that the local change is already present. An editor can preserve a stale draft as a copy. A rejected write leaves the local snapshot available for export before reloading.

The browser development build uses a separate IndexedDB database, `mellorin-web`, at version 2. The upgrade retains the version 1 `calendar` object store and its `data` key. A single read-write transaction checks the revision and replaces the snapshot, including trash. Older builds requesting version 1 cannot reopen the upgraded database.

## Editing a task and its children

The [editor](../src/Editors.tsx) keeps one dialog anchored to the calendar. Opening a subtask replaces its active form while retaining the parent’s input, scroll position and return target. Each level keeps its own draft. A child opened directly from the calendar can resume its draft from the parent. Only the exact drafts consumed by the saved edit are cleared.

The [working view](../src/useSubtasks.ts) includes a temporary parent for an unsaved task. [Card changes](../src/editorChanges.ts) keep the before and after records for touched IDs and any pending trash entries. A child uses the same scheduling, completion and recurrence rules as a top-level task. Returning to the parent stages edits locally. The outer save submits a single revision and undo step. Discarding an unsaved child creates no trash entry.

Linking an existing task through the card retains its ID, descendants and board sections. Candidate selection excludes ancestors and descendants. The editor checks the affected paths again before saving. A concurrent change to a touched record blocks the save. Recovery creates new IDs for edited records and the ancestors needed to reach them, without replaying pending deletions. The existing database schema and backup format are sufficient.

## Online meetings

A meeting is a view of one task or event. The [scanner](../src/meeting.ts) reads the original title and description. It combines matching room addresses with an optional `meetingUrl` attachment, deduplicates equal links and supplies a short caption. Opening an existing calendar requires no migration. An absent recurrence override inherits the series room. An empty override removes it on that occurrence.

[Provider rules](../src/meetingProviders.ts) and [native checks](../src-tauri/src/meeting.rs) share [invitation cases](../tests/meeting-links.json). No network requests are needed to recognize rooms or draw [service marks](../src/meetingIcon.tsx). Only an explicit Join action hands an address to the OS. The example room cannot be opened.

[Manually attached URLs](../src/customMeeting.ts) have a separate [native command](../src-tauri/src/custom_meeting.rs) and [shared tests](../tests/custom-meetings.json). The command validates HTTPS, presents the domain and requires confirmation on each handoff. A generic iCalendar URL or an unrelated link in prose cannot opt into this action. The private iCalendar extension `X-MELLORIN-MEETING-URL;VALUE=TEXT` preserves explicit attachments. Treat exports, the system clipboard and invitation text as private because they can contain room access codes.

## Backups and interoperability

[JSON backup version 3](../src/backup.ts) includes trash and single-occurrence flags. The [reader](../src/imports.ts) accepts versions 1 and 2, treating absent newer collections as empty. A version 3 backup must include the `trash` array, even when empty. Restore validates identities, bounds, repeat rules and live references, shows a preview and requires a separate replacement action. A trash entry preserves the original task, deletion time and scope. Historical references can outlive a list, parent or source. An iCalendar export omits trash, application-only settings and grouping. Treat local files as private. This alpha has no application-level encryption.

A [task link](../src-tauri/src/links.rs) carries a local ID and optionally the original occurrence date. Only the main window drains validated links. The receiver opens a local editor without navigating to a remote page or creating an entry. Native URL dispatch depends on the platform registering the desktop package. A copied link also works in local search.

A selected .ics or Markdown file is parsed locally. Fetching an HTTPS or webcal URL is an explicit single request, with no redirects or stored private feed URL. Reimport of the same named source adds previously unseen entries and preserves local edits. No background source refresh runs. See the [learning proposal](learning.md) for the later permission boundaries.
