<p align="center"><img src="docs/mark.svg" width="72" alt="Mellorin"></p>

# Mellorin

A personal calendar that works offline. Capture an idea, give it time on your calendar, and move it when plans change. Your schedule lives on your device.

[По-русски](README.ru.md) · [Resume development](docs/resume.md) · [Product plan](docs/roadmap.md) · [Design brief](docs/design.md) · [Milestones](https://github.com/Uzalov-Gamid/Mellorin/milestones)

**[Download the latest published Mac build](https://github.com/Uzalov-Gamid/Mellorin/releases/latest)** · Apple Silicon · macOS 13.3 or later

The app has a local ad hoc signature and has not been notarized by Apple. macOS may block the first launch. Windows and Linux builds are development targets.

## What's new in the local 0.5.6 build

21 December 2026 · [All changes since 0.5.5](CHANGELOG.md)

Until 0.5.6 is published, the download above points to 0.5.5.

Before updating, back up your calendar. If the database cannot be read on the first attempt to migrate a 0.5.5 calendar, a retry may still fail. See the [upgrade note](CHANGELOG.md#first-launch-and-recovery).

- **Work sessions.** Open the menu on a saved one-time task. Record time already worked and schedule the next session without completing the task.
- **Calendar and lists.** Set card styles for each view in **Settings → Tasks → Card appearance**. Resize **Arrange tasks** and **Day schedule** independently. Choose the scope of a bulk edit once, then adjust individual recurring series.
- **Mail.** Read incoming and sent mail across accounts, filter by address and resume interrupted downloads. Turn separate requests in one message into distinct tasks. Restore a message from local Trash without changing the mailbox on the server.
- **Planning.** In **Daily brief → Calendar requests**, [ask an agent](docs/local-access.md#планирование-с-агентом) to propose up to 50 one-time tasks within 31 days. Review the list, dates, layer, duplicates and overlaps before saving. Undo the whole batch in one step. Use **Meeting links** to match room URLs to existing tasks locally.

![Mellorin with an example week](docs/calendar-en.png)

[Customize the sidebar](docs/preferences-en.png) · [Task and list interactions](docs/interaction-reference.md)

## Get started

On a fresh 0.5.6 desktop installation, choose **Create account**. The account is local to this device. Existing calendars open as before after an update from 0.5.5. To add sign-in later, open **Settings → Profile**. Sign-in controls access through the app. It does not encrypt the database or sync your calendar to a server.

Press **N** to capture an unscheduled task. Click a time on the grid to plan one directly. Open **More options → Arrange tasks** to drag an item from the right panel onto the calendar. Try an example week without affecting your own data.

In **Week** view, scroll horizontally or press **←** or **→** to move one visible day at a time. The toolbar arrows move a full week. **Today** returns to the current week using your preferred first day.

Deleting a saved task or selection moves it straight to **Trash**. Unselected subtasks stay in their list unless you choose **Delete with subtasks**. For repeating tasks, choose which occurrences to remove when prompted. Use **Undo** or restore the entries from **Trash**.

Click an entry to edit it near its time slot or in the side panel. Paste a room link into the title or description of a task or event. **Join** appears for supported Google Meet, Zoom, Microsoft Teams, MTS Link, Yandex Telemost, SaluteJazz, LiveDigital, Webex and Jitsi Meet invitations.

For another provider, choose **Meeting** next to priority. Paste the HTTPS room link or select **Use link from text**. Mellorin asks you to confirm the domain before opening an unrecognized service. The example meeting stays offline.

Open **Lists** to see a list, board or timeline. The list tree and mini calendar are available only here. Press **⌘B** on Mac to show or hide the sidebar. The eye controls visibility on the shared calendar. Each view shows the same records.

![A work list with sections in board view](docs/board-en.png)

## Build from source

Use Node.js 24 or 26 and npm. The desktop build also needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop
```

For interface work, `npm run dev` runs an isolated browser preview. See [development and tests](CONTRIBUTING.md), the [feature guide](docs/calendar-status.md) and the [Obsidian migration guide](docs/port.md).

## Data and connections

Mellorin stores your calendar in SQLite on this device. Export a separate JSON backup before recovery. In 0.5.6, **Sources and backups** shows skipped import rows and saves a verified safety copy before replacing the calendar. Calendar backups exclude mail, drafts and local profile settings.

Preview an Obsidian snapshot and import it once to create local copies. There is no TickTick connection. Reminders require an open main window. Choose a dark or light theme in **Settings → General**.

### Mail and agents on Mac

Try the example week to explore a conversation, a meeting and a related task without connecting a mailbox. Open **Daily brief** or **Mail** in the left rail. For Gmail, import a desktop OAuth client in Mail or use an eligible Google app password. Microsoft uses OAuth. If outgoing mail is unavailable, choose **Read only · IMAP** for IMAP or Gmail with an app password.

**Opening an HTML message on Mac automatically loads external images.** The sender may learn that you opened the message. Search covers downloaded mail. Messages deleted on the server may remain in the cache. Mellorin skips custom IMAP folders and cannot open regular file attachments. See [mail setup and limits](docs/mail.md).

Use the built-in overview offline or [connect an agent](docs/local-access.md) in **Settings → Agents**. Choose Codex CLI, Claude Code, local Ollama, OpenAI or Anthropic. Review and edit any optional calendar or mail excerpts before sharing them with the selected agent for a single question.

## What we are building

| Stage | User outcome | Track |
| --- | --- | --- |
| 1 · Calendar and lists | Open a local calendar offline. Plan a day with tasks, events, recurring work and optional layers. | [Calendar](https://github.com/Uzalov-Gamid/Mellorin/milestone/1) |
| 2 · Connections | Bring in selected calendars and tasks. Preview every import and keep working offline. | [Integrations](https://github.com/Uzalov-Gamid/Mellorin/milestone/2) |
| 3 · Learning | Start with one goal, [draw a learning path](docs/learning.md) and adapt each exercise to observed progress. | [Learning](https://github.com/Uzalov-Gamid/Mellorin/milestone/3) |

The interface uses React and TypeScript in Tauri 2. Rust handles persistence in SQLite. Calendar sync across devices and AI lessons are future work. Mobile interaction needs its own usability checks.

## Project history

| Edition | Source | Last release |
| --- | --- | --- |
| Standalone calendar | [app](https://github.com/Uzalov-Gamid/Mellorin/tree/app) | [Latest published build](https://github.com/Uzalov-Gamid/Mellorin/releases/latest) |
| Obsidian plugin | [legacy/obsidian](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/obsidian) | [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0) |
| Original study client | [legacy/desktop](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/desktop) | [v0.2.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.2.0) |

The old applications retain their own setup instructions and data. A release for an earlier edition will not install the new calendar.

[Development](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
