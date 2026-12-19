<p align="center"><img src="docs/mark.svg" width="72" alt="Mellorin"></p>

# Mellorin

A personal calendar that works offline. Capture an idea, give it time on your calendar, and move it when plans change. Your schedule lives on your device.

[По-русски](README.ru.md) · [Resume development](docs/resume.md) · [Product plan](docs/roadmap.md) · [Design brief](docs/design.md) · [Milestones](https://github.com/Uzalov-Gamid/Mellorin/milestones)

![Mellorin with an example week](docs/calendar-en.png)

[Customize the sidebar](docs/preferences-en.png) · [Task and list interactions](docs/interaction-reference.md)

## Try the development version

Use Node.js 24 or 26 and npm. The desktop build also needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop
```

Press **N** to capture an unscheduled task. Click a time on the grid to plan one directly. Open **Tasks** beside **Planner** to drag an item onto the calendar. Try an example week without affecting your own data.

Click an entry to edit it near its time slot or in the side panel. Paste a room link into the title or description of a task or event. **Join** appears for supported Google Meet, Zoom, Microsoft Teams, MTS Link, Yandex Telemost, SaluteJazz, Webex and Jitsi Meet invitations.

For another provider, choose **Meeting** next to priority. Paste the HTTPS room link or select **Use link from text**. Mellorin asks you to confirm the domain before opening an unrecognized service. The example meeting stays offline.

Click a list name to open its list, board or timeline. The eye controls visibility on the shared calendar. Each view shows the same records.

![A work list with sections in board view](docs/board-en.png)

For interface work, `npm run dev` runs an isolated browser preview. See [development and tests](CONTRIBUTING.md), the [feature guide](docs/calendar-status.md) and the [Obsidian migration guide](docs/port.md).

This alpha uses local SQLite. Keep a separate JSON backup before trying recovery. A one-time import creates local copies. A selected Obsidian calendar snapshot can be previewed and added once. There is no TickTick connection. Reminders require an open main window. Choose a dark or light theme in **Settings → General**. Calendar sync across devices and AI lessons are future work.

The example week includes a mail conversation, a meeting and a related task. Open **Daily brief** or **Mail** in the left rail. For real accounts, see [mail setup and limits](docs/mail.md). Calendar JSON backups exclude mail, drafts and local profile settings.

## What we are building

| Stage | User outcome | Track |
| --- | --- | --- |
| 1 · Calendar and lists | Open an empty calendar without an account. Plan a day with tasks, events, recurring work, editable blocks and optional layers. | [Calendar](https://github.com/Uzalov-Gamid/Mellorin/milestone/1) |
| 2 · Connections | Bring in selected calendars and tasks. Preview every import and keep working offline. | [Integrations](https://github.com/Uzalov-Gamid/Mellorin/milestone/2) |
| 3 · Learning | Start with one goal, [draw a learning path](docs/learning.md) and adapt each exercise to observed progress. | [Learning](https://github.com/Uzalov-Gamid/Mellorin/milestone/3) |

Development is in progress. The first targets are macOS, Windows and Linux. The interface uses React and TypeScript in Tauri 2. Rust owns persistence and the SQLite database. The calendar has no account requirement, mandatory server or task synchronization dependency. Mobile interaction needs its own usability checks.

## Project history

| Edition | Source | Last release |
| --- | --- | --- |
| Standalone calendar | [app](https://github.com/Uzalov-Gamid/Mellorin/tree/app) | In development |
| Obsidian plugin | [legacy/obsidian](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/obsidian) | [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0) |
| Original study client | [legacy/desktop](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/desktop) | [v0.2.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.2.0) |

The old applications retain their own setup instructions and data. A release for an earlier edition will not install the new calendar.

[Development](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
