<p align="center">
  <img src="docs/mark.svg" width="72" height="72" alt="">
</p>
<h1 align="center">Mellorin</h1>
<p align="center">
  <strong>A calendar for the work between meetings.</strong><br>
  Schedule tasks, keep the original email a click away and plan your week offline.
</p>
<p align="center">
  <a href="https://github.com/Uzalov-Gamid/Mellorin/releases/download/v0.5.5/Mellorin-0.5.5-macOS-arm64.zip"><strong>Download for Mac</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.5">Release notes</a> &nbsp;·&nbsp;
  <a href="README.ru.md">По-русски</a>
</p>
<p align="center"><sub>0.5.5 &nbsp; · &nbsp; Apple silicon &nbsp; · &nbsp; macOS 13.3 or later</sub></p>

[![Five days in Mellorin. The right panel groups unscheduled tasks by list, with subtasks expanded under Prepare the demo.](docs/calendar-en.png)](docs/calendar-en.png)

The **0.5.5 download** includes the standalone calendar, lists, meeting links and mail. The screenshots show the **0.5.6 development build** with a redesigned task panel and individual requests from email. All examples use fictional data. [See what's changed](CHANGELOG.md)

## Plan your first week

1. **Capture a task.** Press <kbd>N</kbd> to write it down without picking a date. If you already know when to do it, click the time on the calendar.
2. **Find a gap.** Open **More options → Arrange tasks**. Drag a task into a free hour. Resize it by its edge or move it to another day.
3. **Keep the context.** Paste a meeting invitation into the task. Use **Join** on the calendar when the call starts. Mellorin recognizes Google Meet, Zoom, Microsoft Teams, MTS Link and other services.

> **Try it with sample data.** Choose **Try an example week** on an empty calendar. Explore the inbox, move a meeting and change views. Your own calendar stays untouched.

## Keep the project and the day in view

Open a list as a **Board** and pin **Day schedule** beside it. In this example, Wednesday's check-in ends at noon. You can see the hour before the next task and decide whether you have time to trim the intro and add captions.

[![Work board with preparation, meetings and follow-up columns beside Wednesday’s schedule](docs/board-en.png)](docs/board-en.png)

Switch to **List** for a quick review or **Timeline** to see how the work spans several days. All three views use the same tasks. Open a subtask in its own card to add a date, description or checklist.

## Turn a message into a plan

An email about Friday's demo asks for two things. Acknowledge it now and schedule time to prepare the slides. The linked task takes you back to the original request.

| Read across accounts | Follow up on each request |
| --- | --- |
| [![Unified inbox showing a conversation about Friday’s demo](docs/mail-en.png)](docs/mail-en.png) | [![Two requests in one thread, with Prepare slides linked to the second](docs/requests-en.png)](docs/requests-en.png) |
| Browse incoming and sent mail together, or filter by address. | Draft a reply, create a task or link work that is already scheduled. |

Start the next morning with the [Daily brief](docs/brief-en.png). It brings together the next meeting and messages that need attention. The built-in overview works offline with downloaded mail.

[Set up mail on Mac](docs/mail.md) · [Local sign-in and optional agents](docs/local-access.md)

## Get Mellorin running

### Mac download

Download the [0.5.5 ZIP](https://github.com/Uzalov-Gamid/Mellorin/releases/download/v0.5.5/Mellorin-0.5.5-macOS-arm64.zip), extract **Mellorin.app** and move it to **Applications**. The build is signed ad hoc and lacks Apple notarization. macOS may block the first launch. [Release details and checksum](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.5)

**Before updating**, export a calendar backup and quit Mellorin. Calendar JSON backups exclude mail, drafts and local profile settings.

<details>
<summary><strong>Testing 0.5.6 or upgrading from 0.5.5</strong></summary>

On a fresh desktop installation, choose **Create account**. An existing calendar normally opens directly. To add sign-in later, go to **Settings → Profile**. The profile controls access on this device. The SQLite database remains unencrypted and there is no cross-device sync.

If the database is unreadable during the first upgrade, a retry can still fail with `account-storage`. Keep your backup and the existing profile. [Recovery notes](CHANGELOG.md#first-launch-and-recovery)

In this build, **Delete** moves saved tasks straight to **Trash**. Choose **Delete with subtasks** to include the whole branch. For a series, choose which occurrences to remove. Use **Undo** or restore a task from **Trash**.

</details>

<details>
<summary><strong>Mail, external images and agent access</strong></summary>

On Mac, 0.5.6 supports Gmail, Microsoft and IMAP setup. Formatted messages load remote images automatically, which may tell the sender you opened a message. Search covers downloaded mail. Folder changes and Trash are local. Custom IMAP folders and regular file attachments are unavailable.

Under **Settings → Agents**, choose Codex CLI, Claude Code, local Ollama, OpenAI or Anthropic. Review the optional calendar or message excerpts before sharing them with an agent. **Daily brief → Calendar requests** lets you check proposed dates and conflicts before saving.

</details>

<details>
<summary><strong>Build the desktop app from source</strong></summary>

The interface uses React and TypeScript. Tauri 2 and Rust handle desktop integration and SQLite storage. Install Node.js 24 or 26, npm, stable Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Review the [license](LICENSE) before building.

```sh
npm ci
npm run desktop
```

For interface work, `npm run dev` opens an isolated browser preview. Windows and Linux are development targets. [Development and tests](CONTRIBUTING.md) · [Architecture](docs/architecture.md)

</details>

## Keyboard shortcuts on Mac

| Key | Action |
| --- | --- |
| <kbd>N</kbd> | Capture a task |
| <kbd>T</kbd> / <kbd>G</kbd> | Return to today / jump to a date |
| <kbd>←</kbd> / <kbd>→</kbd> | Move the visible week one day at a time |
| <kbd>⌘</kbd> + <kbd>B</kbd> | Toggle the sidebar in Lists |
| <kbd>⌘</kbd> + <kbd>F</kbd> | Search tasks and lists |
| <kbd>⌘</kbd> + <kbd>Z</kbd> | Undo the last change |

## Guides and support

[Feature guide](docs/calendar-status.md) · [Import from Obsidian](docs/port.md) · [Roadmap](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [Report a bug](https://github.com/Uzalov-Gamid/Mellorin/issues) · [Security](SECURITY.md)

Mellorin for Mac runs independently of Obsidian. Earlier editions have separate downloads and data stores. [Obsidian plugin 0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0) · [Study client 0.2.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.2.0)

[License](LICENSE) · [Contributing](CONTRIBUTING.md)
