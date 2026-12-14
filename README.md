<p align="center"><img src="JERY/dashboard/assets/mellorin.png" alt="" width="80" height="80"></p>

# Mellorin for Obsidian

**Final Obsidian edition · [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0).** This branch preserves the plugin. Future development continues in the [Mellorin repository](https://github.com/Uzalov-Gamid/Mellorin) as a standalone application.

Mellorin brings a weekly calendar, TickTick tasks and interactive study sessions into an existing Markdown vault. Open the dashboard in Obsidian, move between a task and its source notes, and see changes against the material you actually use.

[Русский](README.ru.md) · [Development guide](docs/development.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md) · [Releases](https://github.com/Uzalov-Gamid/Mellorin/releases)

| Workspace | What you can do |
| --- | --- |
| Calendar | See recurring tasks, edit time blocks and group adjacent English lessons. Nested blocks keep their own color and time scale. |
| Study | Start a reading, listening, vocabulary, speaking, writing, grammar or error-review session. Keep drafts in Obsidian and record completed work in the vault. |
| Overview | Review tasks, available time, study progress and data from configured integrations. |
| Navigation | Use the keyboard across views. Press `?` for available shortcuts. |

## Develop with your vault

The repository is a working copy of the application. Obsidian runs the installed copy in your vault. To preview an edit on your own notes, sync from the checkout to the vault, then reload the plugin. The development guide covers the first sync, the required local files and verification. [Development guide](docs/development.md)

This release targets an existing, configured desktop Obsidian vault on macOS. Some views read a specific Markdown structure, and external integrations use locally installed tools. The release archive contains application files. Your notes, account configuration, task snapshots and lesson history stay on your computer.

## Project history

The `obsidian` branch starts the Obsidian implementation. The original standalone Tauri application is preserved in [legacy/desktop](https://github.com/Uzalov-Gamid/Mellorin/tree/legacy/desktop). Its [v0.2.0 release](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.2.0) remains available.

Mellorin retains the existing repository license. Third-party components retain their own notices. [License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES)
