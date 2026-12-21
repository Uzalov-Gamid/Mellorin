# Changelog

## Unreleased

- Hovering over tasks and controls no longer opens pop-ups. Screen readers still announce task names and times. Dragging a task still shows its new time.
- Move saved tasks to Trash directly from the task card, context menu or selection. Use **Delete with subtasks** to include descendants. When a repeat needs a scope, choose the occurrences to remove. Undo and Trash restore remain available.

## 0.5.6 — 2026-12-21

These notes cover the local 0.5.6 build. See [GitHub Releases](https://github.com/Uzalov-Gamid/Mellorin/releases/latest) for the latest published package.

### First launch and recovery

- Create one local account on a new desktop installation. Existing calendars open as before. To set up sign-in after updating, go to **Settings → Profile**. Signing out locks access through the app. The calendar stays on this device without additional file encryption or cloud sync.
- The welcome screen has two animated ribbons and respects reduced motion. If the profile cannot load, retry without starting a second calendar.
- Preview imports, inspect skipped rows and choose whether to include duplicates. Before replacing the calendar, Mellorin saves and verifies a local safety copy. A failed check stops the restore. Reopen a copy from **Sources and backups**.

**Known upgrade issue.** If the very first migration from 0.5.5 starts while the original database is unreadable, restoring database access may still leave the app at `account-storage`. Keep your calendar backup and existing profile. This build does not automatically repair an interrupted initial migration.

### Calendar and lists

- Open **Work sessions** on a saved one-time task to record the time already worked and plan the next session. Recording a session keeps the task open. Completing the task is a separate action.
- Choose the repeat scope once for a bulk edit, move or deletion, then make exceptions for individual series. Editing selected dates leaves other occurrences intact. Moving one occurrence hides its repeat icon until you restore its original time.
- Customize fill, opacity, completion controls, type and patterns separately for Calendar, Month, Day schedule and Arrange tasks in **Settings → Tasks → Card appearance**.
- Calendar cards use one list-coloured fill without a side stripe. Meetings also use the list colour. The repeat icon sits closer to the time. Completion circles have a consistent size on tasks, meetings and checklists. Calendar cards show them at the top right when space permits.
- Nested tasks and meetings fit inside the outer card with four-pixel margins. Both headings stay accessible in Calendar and the Lists schedule, even when the times nearly coincide.
- At low zoom, successive short tasks use the full day column and Planner suggestions no longer cover nearby entries. Hover or focus to see exact times. Completed cards keep their hatch pattern across zoom levels.
- Resize **Arrange tasks** and the **Day schedule** in Lists independently by dragging the divider or using the arrow keys. Double-click or press Enter to reset. Each panel remembers its width across restarts and sidebar changes.
- Arrange tasks now shows compact rows in list colours with a connected subtask tree. Hover or focus to reveal completion actions. In Lists, add tasks inline or from the right rail.
- Use **Add section** on a board to insert a column first, last or before another column. Keyboard focus returns after saving or cancelling.

### Mail on Mac

- Open **All accounts** to see incoming and sent mail across addresses. Each account loads its history independently and resumes after an interruption. Filter by address and search downloaded messages. Mellorin fetches the body of an older message when you open it. A large message may show only a preview.
- Read HTML mail and imported `.eml` files with formatting and inline images, or switch to **Plain text** when available. On Mac, external images load automatically when you open formatted mail. The sender may learn that you opened the message.
- Import Google desktop OAuth credentials into macOS Keychain or use a Google app password with Gmail's IMAP and SMTP servers. If SMTP is unavailable, choose **Read only · IMAP**. On a standard Mail.ru connection, **Enable sending** checks SMTP using the saved password. Reconnect other providers to enable replies.
- Review requests in cached mail and link separate requests in one message to different tasks. Hide a message or move it to local Trash. Restoring one message preserves the rest of the thread. These actions leave the server mailbox unchanged. Linked tasks stay intact.
- Messages deleted on the server may remain in the cache. Mellorin skips custom IMAP folders and cannot open regular file attachments. See [mail setup and limits](docs/mail.md).

### Agents and meeting links on Mac

- Connect Codex CLI, Claude Code, local Ollama, OpenAI or Anthropic under **Settings → Agents**. Sign in through the installed Codex CLI, check API connections or select a local model. Choose an agent in chat and review or edit the optional day or thread context for a single question.
- In **Daily brief → Calendar requests**, preview up to 50 one-time tasks within 31 days. Check the list, dates, layer, duplicates and overlaps. Review repeated time slots by day and apply the selected tasks as one undoable change.
- Mellorin now recognizes LiveDigital rooms. Use **Meeting links** to match names and room URLs to existing tasks locally. Expand a room to check the matches. Tasks with existing links keep their original room.

## 0.5.5

The first packaged standalone Mellorin calendar for Apple silicon includes the workspace, meeting cards and editor changes from the development builds below.

- Scroll Week by one or more days and keep the first visible day on restart that day. Today or T returns to the current calendar week. The toolbar arrows keep the offset when paging by seven days.
- Move selected tasks to Trash with Delete without an extra confirmation switch. Review repeat scope and subtasks in the same dialog. Undo and restore remain available.

### 1.0.0-alpha.26

- Keep the calendar grid free of the list tree, including while planning or arranging tasks. In Lists, use the title bar button or Command+B on macOS and Ctrl+B elsewhere to toggle the tree. Open the mini calendar there to jump to a date.
- Look for two time slots and an arrow to arrange tasks. Search remains available from More, the left rail and the keyboard. In a narrow calendar, More also opens the other workspaces.
- Keep the native Mac window buttons centred above navigation when moving, resizing and zooming the window.

### 1.0.0-alpha.25

- Open the calendar with a compact navigation rail on a new desktop profile. Switch to Lists for the list tree. Pin the day beside the editor on a wide screen and schedule from List, Board or Timeline. Choose a week or two weeks per list.
- Search for lists and parents, enter a duration, manage subtasks in their own editor and inspect the selection before a bulk edit. Change the date, visibility of completed tasks and all-day row from the calendar toolbar.
- Add a local name and photo under Profile. Connect an account on macOS, import a local EML, review a thread and confirm a reply. See [mail setup and limits](docs/mail.md) for credentials, client registration and local-only operations.
- Open Daily brief for the next event and requests from selected mailboxes. Open a source message, propose a reply or create a linked task. Built-in summaries work offline. A local Ollama model is optional.
- Try synthetic mail and calls in the example week without contacting providers. Its example calls cannot be joined.

### 1.0.0-alpha.24

- Use the compact calendar toolbar to return to Today or select multiple tasks. The right edge of a wide calendar groups the task panel, planner, layers, search and quick creation.
- See the day alongside Lists. Browse dates, open an entry or start a task at a free hour. Close the editor to return to the same date and scroll position. Pin the day on wide screens to keep both visible.
- Edit tasks and subtasks in the popover or side panel. Drag checklist items by their handles or use the keyboard. Convert an item on a non-repeating task to a subtask with its own details and keep its completion state.
- Use quieter, outlined actions across the dark and light themes. Resize the sidebar and all-day row by dragging or using the divider's menu and keyboard shortcuts. Previously saved sizes remain available.

### 1.0.0-alpha.23

- Recognize supported MTS Link, Yandex Telemost, SaluteJazz, Webex and Jitsi Meet invitations alongside Google Meet, Zoom and Microsoft Teams. Existing tasks and events gain controls when read. No resave or duplicate entry is needed.
- Use **Meeting** to attach an HTTPS room from another provider. Pick a single link already in the text or enter one directly. Check the domain in a separate prompt before opening an unrecognized service.
- Identify calls by their outline and local service icon. Compact cards keep **Join** separate from the task checkbox and resize handles. The editor shows the agenda, host, copy action and link editor in both positions.
- Keep room URLs out of short task captions and notifications while preserving the original invitation for editing. Carry attached links through subtasks, templates, repeats, JSON backups and Mellorin iCalendar exports.

### 1.0.0-alpha.22

- Open Tasks next to Planner to place work on the current calendar. Switch back from the four-day preview without losing an unfinished title, search or expanded groups.
- Open a calendar entry near its time slot or a list entry in a right-hand panel. Move the same editor between both positions at window widths of 820 pixels and up. Keep the draft, subtasks, keyboard focus and the previous workspace.
- Use a denser date header and subtle card fills with a list color stripe by default. Restore solid fills in More options or switch between dark and light in Settings → General.
- Paste a supported Google Meet, Zoom or Microsoft Teams link into a task or event. Join from the editor or a roomy calendar card. Multiple links require an explicit choice. The example week uses a disabled meeting.
- Show the meeting provider and a short caption in lists, boards and timelines. Keep the original text for search and editing. Recognize compatible URL and CONFERENCE fields when importing new iCalendar events.
- Keep each workspace’s expanded lists independent so a full list does not repeat the same tasks in the sidebar. Preserve quick-add drafts across switches.

### 1.0.0-alpha.21

- Open saved entries without selecting their titles. A blank new task still accepts the first keystroke. Descriptions grow and shrink with the text, with scrolling for long notes.
- Pick priority from a single labeled flag and select layer 1, 2 or 3 directly in the editor. Repeat, Reminder, Details and entry types now have visible labels.
- Add subtasks below the description on both new and saved tasks. Enter starts another line. Change each task’s completion independently and save the group in one undoable step.
- Open a subtask in the same card and return to the parent’s draft, keyboard focus and scroll position. A conflicting edit from another window can be kept as a separate copy.
- Find an existing task in the same list, link it under a task and detach it again without losing its schedule, layer or descendants. Undo the link change before saving or with the calendar’s Undo action.
- Search long parent lists without opening thousands of options. Linking from the card keeps existing board columns. Reopen a calendar draft through its parent and protect unsaved subtask changes before deletion.
- Use Tab to move through subtask actions in the same order in Chrome and WebKit. Detach and Restore link keep keyboard focus on the same control.

### 1.0.0-alpha.20

- Keep slow horizontal gestures under the pointer in Day, Week and Multi-day. A short pause or reversal no longer triggers a turn from the previous animation. Remove system title bubbles over task cards and preserve their accessible names.
- Remember an explicit “Only this occurrence” for the original date of that repeat, including after a restart. Further moves and resizes apply directly. Other dates and recurrence-rule edits keep their scope choices.
- Recover deleted tasks and repeats in the sidebar’s searchable Trash. Restore a single entry, the remaining dates or the entire series. Trash is local, supports Undo and Redo and has no automatic expiry. The SQLite schema and JSON backups move to version 3. Older backups can still be opened.

### 1.0.0-alpha.19

- Switch actions, selected dates, menus, focus rings and settings to light blue. Use dark labels on filled controls and keep the preview distinct on the daily planner strip. List colors, task colors and priority flags stay unchanged.

### 1.0.0-alpha.18

- Keep the all-day separator inside the calendar header. On macOS, collapsing a resized row could leave a line across timed tasks at the old divider position.

### 1.0.0-alpha.17

- Use dark teal actions, selection backgrounds and focus accents across the calendar, lists, planner and settings. Existing list, card and priority colors are unchanged.
- Open the editor with a short fade from the clicked card. Menus and their backdrops appear gradually. Typing works immediately. Reduce Motion in the app or system skips the animation.
- Compare the original and proposed times before moving a repeating task. A range crossing midnight includes the end date.
- Shift a series from a previously moved occurrence without copying its custom start or duration to other days. Keep edited titles, completed items and skipped days intact.
- Include earlier open extra dates when deciding whether to offer This and following. Preserve them on a second series split and on export.

### 1.0.0-alpha.16

- A single click on the time grid starts a 15-minute task by default. Choose a different length in Settings → Tasks or drag to select an exact interval.
- Return to today with the circle between the arrows on the right. Create tasks with N, a list’s plus button or by selecting time in the grid. The calendar toolbar no longer has a separate Create button.
- Find the system time zone under General and notifications under Reminders. The calendar menu no longer duplicates those settings or offers window management commands.
- Resize All day anywhere along the bottom edge without a permanent grip. Keep hour lines behind dimmed cards and avoid snapping back to the old height on release.
- Right-click a task to pick today, tomorrow or seven days from today, open the date editor or clear the schedule with confirmation. Moving a timed task to a day preserves the displayed hour, duration, reminder and calendar time zone.
- Set priority with four flags in the menu, editor and bulk actions. The selected flag has a separate check. Use left and right arrows to move along a row.
- Choose several tags before applying them. Move a task to a list and section together, including another column in the current list. Moving a series preserves the old placement of completed occurrences.
- Choose the affected occurrences once for a quick date, priority, tags, move or copy. The prompt shows the affected date and only offers valid choices. Escape returns focus to the task.

### 1.0.0-alpha.15

- Resize a long task across the free part of either edge even when a short task appears inside it. Completed tasks keep the same hit area at the current-time line.

### 1.0.0-alpha.14

- Move the dates and tasks together as you pan the multi-day calendar. See adjacent days before the gesture settles.
- Keep the selected time visible while writing a task. Resize by the top and bottom edges without hover handles.
- Show tasks without a section in the first board column. Pick the list and column together in the task editor.
- Find secondary calendar commands under More. Use Today to return to the current date.
- Align priority flags and distinguish their colors while keeping a separate selection indicator.

### 1.0.0-alpha.13

- Keep short tasks near midnight fully clickable when scrolling to the bottom of the calendar.

### 1.0.0-alpha.12

- Respond to small two-finger movements immediately and recognize separate quick swipes in the same direction. Keep the time ruler still while the dates and tasks move together.
- Prepare nearby dates in the direction of travel. Save the last desktop position after a burst of gestures or when closing the window.

### 1.0.0-alpha.11

- Swipe through dates horizontally by touch or trackpad. Nearby periods are prepared in memory. Change swipe navigation and reduced motion in Calendar settings.
- Drag a task’s top or bottom edge to adjust its time, including on short cards and tasks that contain smaller entries.
- Use Shift+1, Shift+2 or Shift+3 to focus a layer. Shift+0 shows all layers. Find the shortcuts in the layer picker and Settings.
- Add a list beside the Lists heading. Use its ellipsis or right-click to edit, archive or delete it. Confirm the destination for existing tasks before deleting a list. Undo restores the previous arrangement.
- Customize sidebar items and individual lists without changing calendar visibility. Open Arrange tasks from More. Completed tasks get rounded square checks and optional dimming.
- Resolve leap-day birthdays consistently in calendar views.

### 1.0.0-alpha.10

- Keep the cursor in the field you choose when an event crosses midnight. Entering an end time immediately after the start no longer overwrites the end date.

### 1.0.0-alpha.9

- Open dropdowns inside Mellorin. The list picker shows each list’s color and marks the current selection. Use the arrow keys or type the first letters, then press Enter. Escape closes only the open menu.
- Use matching suggestions for folders, time zones and durations. Keep the ability to type a new value.
- Use the in-app month picker for date fields, including deadlines, planning and bulk edits.

### 1.0.0-alpha.8

- Show individual tasks without automatic or manual time blocks. Scheduling ignores old frames, and full backups preserve them.
- Use the selected time format in the editor even when the device uses a different clock. The default is 24 hours.
- Show a small color-coordinated check for completed tasks with a larger click target.

### 1.0.0-alpha.7

- Week and multi-day views fit the available width, even when entries overlap or side panels are open.
- Events and tasks have a colored background and a stripe on the left in their list’s color. Titles appear above the time.

### 1.0.0-alpha.6

- Browse lists from a dark desktop sidebar, jump between views from the navigation rail and use native macOS window controls.
- Edit tasks in a compact card and choose list, task and block colors from the palette or by hex value.
- Search application settings and set work hours, calendar layout, task defaults and reminders locally.
- Review a proposed schedule on the grid, drag tasks, skip suggestions or adjust breaks. Applying a plan is a single undoable change.

### 1.0.0-alpha.5

- Jump to a date from the month heading or with G. Schedule an entry at a single time, even at midnight, and keep it through moves and calendar exchange.
- Pick up separate drafts when switching tasks or cancelling a repeat decision. Keep other windows’ changes safe. Copy one occurrence or the whole series, stop a series and reopen it with its history intact.
- Resize the sidebar. Browse saved tags and folders, rearrange sections and recurring tasks, and keep parent links when moving within a list.
- Preview a day plan with nearby tasks, choose the scope of a repeat and set a start reminder. Find tasks beyond the first 200 in Focus.
- Import standalone task templates and empty folders and tags from the Obsidian utility. Keep restored views interactive when a notification is visible.

### 1.0.0-alpha.4

- Start the first task without assigning a time. Find it immediately in the task panel. Keep unfinished text when pressing Escape and return focus to the control that opened a dialog.
- Navigate the mini calendar and activity history with the arrow keys. Use Enter or Space to select a date. Keep undo and redo availability in sync with the calendar.
- Make the completion buttons and block titles easier to hit on short and overlapping entries. Name day groups for screen readers and show a reachable overflow button in short month views.
- Exercise a real WebView and SQLite across two launches on an isolated test profile in desktop CI.

### 1.0.0-alpha.3

- Zoom around the pointer or use the keyboard. Adjust the all-day row with the pointer or arrow keys, retain its height and see remaining free time for each day.
- Read short entries inside longer ones without losing access to either. Keep a single continuous swipe from paging more than once.
- Preserve intermediate dates when completing several instances of one series. Dismiss stale task menus before an action can replace another window's edit.
- Keep the original day of a late completion during history import. Preview missing list names and sections when full records follow a history-only file.

### 1.0.0-alpha.2

- Open lists and folders by name. Use the eye to control calendar visibility. Keep an independent list, board or timeline layout for each view.
- Add tasks, events, notes, nested tasks, sections, checklists and templates. Arrange unscheduled work, search across lists, edit selections and open a task or calendar in a separate window.
- Move and resize entries, preview groups, keep the target visible during the recurrence prompt and move nested blocks without moving unrelated work. Preserve completed instances and account for time zone changes.
- Plan a day with free intervals, countdowns, personal time markers, a journal and a focus timer. Store these records in an additive upgrade to SQLite schema 2.
- Preview a selected Obsidian snapshot and merge confirmed records once. Read version 1 backups. Improve iCalendar identities, reminders and exceptions. Protect conflicting drafts in separate windows.
- Keep the interface monochrome and load optional views from local assets on demand.

### 1.0.0-alpha.1

- Begin the standalone calendar with an offline-first design and a separate application database.
- Open a monochrome day, week, month or custom 1–14 day view with optional task and list panels. Explore a temporary example week in English or Russian.
- Capture and schedule tasks and events. Move or resize by dragging, select the date and time from an editor, undo changes and handle exceptions to repeating entries.
- Group entries with editable blocks, list markers and three focus layers. Markers remain distinguishable without color.
- Preview a local calendar file, Markdown checklist or one-time calendar link. Export iCalendar or restore a validated full JSON backup.
- Save related changes in one SQLite transaction. Refuse stale writes and unsupported newer databases. Keep development data separate from the installed application.

## Earlier editions

The [Obsidian release history](https://github.com/Uzalov-Gamid/Mellorin/blob/v0.5.0/CHANGELOG.md) ends at v0.5.0. The [first desktop client](https://github.com/Uzalov-Gamid/Mellorin/blob/legacy/desktop/CHANGELOG.md) remains available separately.
