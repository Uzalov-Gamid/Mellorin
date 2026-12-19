<p align="center"><img src="docs/mark.svg" width="72" alt="Mellorin"></p>

# Mellorin

A personal calendar that works offline. Capture an idea, give it time on your calendar, and move it when plans change. Your schedule lives on your device.

[По-русски](README.ru.md) · [Resume development](docs/resume.md) · [Product plan](docs/roadmap.md) · [Design brief](docs/design.md) · [Milestones](https://github.com/Uzalov-Gamid/Mellorin/milestones)

**[Download Mellorin v0.5.5 for macOS](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.5)** · Apple Silicon · macOS 13.3 or later

This is the first packaged release of the standalone calendar. The app has a local ad hoc signature and has not been notarized by Apple. macOS may block the first launch.

![Mellorin with an example week](docs/calendar-en.png)

[Customize the sidebar](docs/preferences-en.png) · [Task and list interactions](docs/interaction-reference.md)

## Get started

Press **N** to capture an unscheduled task. Click a time on the grid to plan one directly. Open **More options → Arrange tasks** to drag an item from the right panel onto the calendar. Try an example week without affecting your own data.

In **Week** view, scroll horizontally or press **←** or **→** to move one visible day at a time. The toolbar arrows move a full week. **Today** returns to the current week using your preferred first day.

When deleting selected tasks, choose which occurrences and subtasks to include, then press **Delete**. There is no extra confirmation checkbox. Use **Undo** or restore the entries from **Trash**.

Click an entry to edit it near its time slot or in the side panel. Paste a room link into the title or description of a task or event. **Join** appears for supported Google Meet, Zoom, Microsoft Teams, MTS Link, Yandex Telemost, SaluteJazz, Webex and Jitsi Meet invitations.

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

Mellorin stores the calendar in a local SQLite database. Keep a separate JSON backup before trying recovery. A one-time import creates local copies. A selected Obsidian calendar snapshot can be previewed and added once. There is no TickTick connection. Reminders require an open main window. Choose a dark or light theme in **Settings → General**. Calendar sync across devices and AI lessons are future work.

The example week includes a mail conversation, a meeting and a related task. Open **Daily brief** or **Mail** in the left rail. For Gmail, import a desktop OAuth client in Mail or use an eligible Google app password. Microsoft uses OAuth. See [mail setup and limits](docs/mail.md). Calendar JSON backups exclude mail, drafts and local profile settings.

## What we are building

| Stage | User outcome | Track |
| --- | --- | --- |
| 1 · Calendar and lists | Open an empty calendar without an account. Plan a day with tasks, events, recurring work and optional layers. | [Calendar](https://github.com/Uzalov-Gamid/Mellorin/milestone/1) |
| 2 · Connections | Bring in selected calendars and tasks. Preview every import and keep working offline. | [Integrations](https://github.com/Uzalov-Gamid/Mellorin/milestone/2) |
| 3 · Learning | Start with one goal, [draw a learning path](docs/learning.md) and adapt each exercise to observed progress. | [Learning](https://github.com/Uzalov-Gamid/Mellorin/milestone/3) |

The v0.5.5 package is for Apple Silicon Macs. Windows and Linux builds are development targets. The interface uses React and TypeScript in Tauri 2. Rust owns persistence and the SQLite database. New desktop profiles in the 0.5.6 development build use a local account. Existing calendars open as before. Set up sign-in in **Settings → Profile**. The account does not encrypt the calendar or sync it to a server. Select **Settings → Agents** to connect a supported CLI or API, or use the built-in overview offline. Mobile interaction needs its own usability checks.

## Project history

| Edition | Source | Last release |
| --- | --- | --- |
| Standalone calendar | [app](https://github.com/Uzalov-Gamid/Mellorin/tree/app) | [v0.5.5](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.5) |
| Obsidian plugin | [legacy/obsidian](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/obsidian) | [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0) |
| Original study client | [legacy/desktop](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/desktop) | [v0.2.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.2.0) |

The old applications retain their own setup instructions and data. A release for an earlier edition will not install the new calendar.

[Development](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
