# Changelog

## Unreleased

## 0.5.0 — Final Obsidian edition

This release preserves the calendar, study tools and vault integration before development moves to a standalone application. Existing vaults keep their notes, settings, history and local edits. To upgrade, use the included installer and reload the plugin. The [installation guide](https://github.com/Uzalov-Gamid/Mellorin/blob/v0.5.0/docs/development.md) includes a preview command.

- Group each workout with its adjoining preparations, trips and shower in a Gym block. Dinner stays separate. A manual Gym block covering the workout takes precedence. The underlying tasks keep their own times and reminders.

- Retry interrupted TickTick reads once. If rechecking past study activity fails, the calendar can still refresh using the same intervals verified earlier that day. Current data and permission errors still require a successful response.
- Stop retrying creates in a missing TickTick list. A confirmed rejection can follow an explicit move to another list. Unconfirmed creates keep their original receipts for verification. Incoming changes still refresh if delivery fails.

- Keep the selected time and day steady during small pointer movements when dragging a task. A task picked up inside a block keeps its width in the drag preview.
- Automatic College blocks span their scheduled tasks and the breaks between them. A later commute no longer adds idle time after the last task.
- Moving a scheduled task snaps its nearest edge to the quarter-hour grid and preserves its duration. A 20-minute task can now land with its end at 10:30 and its start at 10:10.
- Zoom the time grid from 36 to 152 pixels per hour. The final step above TickTick's 144 gives a 15-minute slot two more pixels. Day, Week and Multi-Day share the same time scale, while the column widths adapt to the number of days. Short tasks keep their own click targets inside overlapping blocks.
- Keep checklist edits attached to the same item when TickTick assigns it a new ID. A second offline edit can rename or complete the saved item without adding a copy.
- Undo a drag on a single, non-recurring task to restore its original time, including minutes between grid lines.
- Arrange Tasks shows open tasks without a date. Completing one there places it in All day on the local date of the click, including when it syncs later.
- Limit a calendar block to its selected list to keep unrelated appointments outside it. Checklist creation accepts item identifiers and defaults supplied by TickTick.
- Snap dragged tasks to the displayed quarter hour and preserve pending moves across calendar windows. A single recurring occurrence can be moved again before delivery.
- Show Monday through Sunday in Week view. Multi-Day starts on today or the selected date, including when set to seven days.
- Choose when the calendar exchanges changes with TickTick: after each change, every 30 minutes, or manually with Sync now. Queued edits are saved locally.

- Apply lesson completion, study bookings, college reminders and board changes in the local calendar immediately. The calendar delivers queued changes to TickTick after reconnection.
- Share the automatic snapshot interval across window focus, reconnect and calendar writes to reduce TickTick rate limits.
- Hide archived TickTick lists from active tasks and list choices while preserving completed calendar history.
- Sync calendar task edits automatically across Obsidian and TickTick. Pending local edits take precedence in the fields they change. Phone edits to other fields flow back into open calendar views.
- Recover creates and confirmed deletions after a lost response. Calendar sync shows the current delivery state while retries run in the background.
- Rotate the ten active Test and Spelling words. Three independent correct answers free a place for another word. After two saved rounds, returning words share up to two places when the dictionary has enough alternatives.
- Complete tasks using the TickTick CLI’s supported arguments.
- Rename, reschedule and resize completed one-off tasks from the calendar while preserving their completion time. Edits made immediately after checking a task wait for TickTick to confirm completion.

## 0.4.0 — Calendar workspace and vocabulary practice

Open the calendar in its own Obsidian window, schedule tasks from your lists and switch between List, Board and Timeline. Vocabulary practice now supports flashcards, spelling and consecutive test rounds. The dashboard can also refresh your balance offline.

- Restore the Daily Activity widgets below the calendar on initial page load.
- Continue a vocabulary test with another round while keeping its linked task open. Completed rounds save their progress once.
- On Linux, run dashboard commands with the configured user Python environment when it is available.
- Give timed block headings their own space above the first task. At dense zoom, short tasks share the row with the heading and retain their full height.
- Route Find through the focused calendar’s Obsidian keyboard scope, including separate windows. Text editors keep their own Find command.
- Keep confirmed historical days separate by account when multiple accounts use the same vault. Reuse earlier archives when their list ownership is identifiable.
- Group an expanded parent and its subtasks on the board. Tags wrap beneath the description, and a single-list board omits repeated list-color dots.
- Reuse adjacent days from a partial local history read while browsing, even across calendar windows. Confirmed history takes precedence.
- Open task and note actions directly in Arrange with a right-click or Shift+F10. Closing nested menus and date controls returns to the same filtered row.
- Match SQL study continuations to an explicitly identified open exercise and suppress stale or ambiguous stopping points.
- Copy a link to a saved task or note from List or Board. Links to recurring tasks keep the selected occurrence when opened.
- Continue an unfinished study session from calendar options. Open the recorded stopping point in a separate window and keep the calendar in place.
- Return to the originating calendar window when its separate task card closes.
- Open task search with Command-F or Control-F while the calendar has focus. Escape returns to the row that opened it.
- Browse dates already in the local snapshot without starting a background command. Day and Multi-Day keep their position when the snapshot updates.
- Keep Arrange filters and scroll position when the catalogue refreshes. Empty combinations keep the selected list, tag or priority.
- Show birthdays and countdowns in the calendar’s all-day row from View Options. Select an event to open its local editor.
- Keep task drafts, selection and scroll positions when switching between List, Board and Timeline. Guard drafts when their source changes.
- Preview the overlap in minutes with nearby tasks while extending a timed calendar card.
- Show the next available time slot in a prayer marker, taking classes and overlapping tasks into account.
- Group board cards by date, creation time, priority or tag and sort within each group. Each list remembers its grouping and sort direction.
- Insert a section at the left edge from the board toolbar. Use per-column quick input, horizontal wheel scrolling, and a card context menu for dates, priority, list changes and duplication.
- Add Countdown and Focus to the calendar rail. Browse local birthday and countdown cards, run a manual Pomodoro or stopwatch, and view focus history alongside imported TickTick sessions.
- Edit board sections in place, add tasks within a section, drag cards and columns, and select column widths per list. Double-click a card to open its details in another window.
- Restore the visible calendar window’s scroll position after Obsidian adopts or reloads its page.
- Release the expanded calendar when the plugin reloads and restore its position in the same window.
- Keep both block times visible at dense zoom. Narrow headings use condensed type, with start and end stacked beside the name in the smallest lanes. Short blocks reserve space beside their first task.
- Indicate a task sync conflict with a small warning beside its title. Keep the dashed outline for the selected free-time window.
- Show a block’s name and time directly on its tint. Use clear space in adjoining lanes for the time range while keeping parallel tasks clickable.
- Open task lists as a workspace with list, board and timeline views. Respect saved list modes and section order, including empty board columns. Select a task to view or edit it beside the list.
- Search tasks, notes, lists and tags from a centered search window. Return to the same calendar or list when it closes.
- Keep the block name legible in narrow time lanes and show the time range alongside it when space permits.
- Show the block color across the day for its full duration, including behind separate tasks scheduled in parallel.
- Fill the current Obsidian window with the calendar, or open a calendar window that starts filled. Use the side rail for the grid, task lists, search and scheduling. List results now show sections, subtasks and aligned checkboxes.
- Draw a single colored edge where the last task ends with its block, including short nested tasks.
- Drag short scheduled tasks by their titles and resize them using the right-hand grips. Calendar popouts show local moves immediately and retain the target while choosing which occurrences to move.
- Browse lists, folders, Inbox, Today and undated tasks beside the calendar. Filter the Arrange drawer by overdue status and hierarchy.
- Switch days by reusing visible columns. The compact toolbar and separate window retain the selected date, task and scroll position.
- Keep short task titles and the edge of a surrounding block visible when the next task starts at the same time.
- Edit tags, list sections, checklists, reminders and repeat rules in task cards. Save and preview reusable task and note templates on this Mac.
- Browse 1–14 calendar days, including locally cached history, and open the calendar in its own Obsidian window. Trackpad swipes advance one day at a time.
- Schedule tasks from Arrange, create tasks and notes in the calendar, and open prayer markers for their times.
- Move task blocks, choose which occurrences of a series to edit, and complete or undo tasks with offline queuing and conflict recovery.
- Refresh the Balance widget from the local registry even when TickTick is offline. Upcoming payments remain visible when another billing date needs checking.
- Show open retakes as full-width rows in Study & Projects, with available exam details and space for wrapped titles.
- Vocabulary now offers Test, Flashcards and Spelling. Flashcards browse the dictionary in batches. Test and Spelling share an active set and track progress for each word.

## 0.3.0 — Mellorin for Obsidian

First release of the Obsidian implementation under the Mellorin name. The existing plugin ID is retained so an installed vault keeps its settings and drafts.

- Weekly calendar with TickTick recurrence, bulk edits, a local edit queue and nested event blocks.
- English study sessions with keyboard navigation, vocabulary practice and automatic dictation playback.
- Dashboard, tasks, study, goals and reference views backed by the open vault.
- Application-only source checkout, local configuration, one-way development sync and a reproducible release file list.

## Desktop releases

The Tauri client has its own [changelog at v0.2.0](https://github.com/Uzalov-Gamid/Mellorin/blob/v0.2.0/CHANGELOG.md). Its release assets and tags remain available.
