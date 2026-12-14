<p align="center"><img src="docs/mark.svg" width="72" alt="Mellorin"></p>

# Mellorin

A personal calendar that works offline. Capture an idea, give it time on your calendar, and move it when plans change. Your schedule lives on your device.

[По-русски](README.ru.md) · [Product plan](docs/roadmap.md) · [Design brief](docs/design.md) · [Milestones](https://github.com/Uzalov-Gamid/Mellorin/milestones)

![Mellorin with a monochrome example week](docs/calendar-en.png)

## Try the development version

Use Node.js 24 or 26 and npm. The desktop build also needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop
```

Click any time or press **N** to schedule something. Select **No date** to keep an idea in Tasks. Try an example week without affecting your data. Change the language from Settings. For interface work, `npm run dev` runs an isolated browser preview. See [development and tests](CONTRIBUTING.md) and [the implementation checklist](docs/calendar-status.md).

This alpha uses local SQLite. Keep a separate JSON backup before trying recovery. A one-time import creates local copies. Continuous external synchronization, AI lessons and theme switching are future work.

## What we are building

| Stage | User outcome | Track |
| --- | --- | --- |
| 1 · Calendar | Open an empty calendar without an account. Plan a day with tasks, events, recurring work, editable blocks and optional layers. | [Calendar](https://github.com/Uzalov-Gamid/Mellorin/milestone/1) |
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
