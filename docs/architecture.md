# Application and vault

Mellorin has two distinct file flows. During development the installer copies application files into a vault. At runtime the installed application reads and updates local data on behalf of its user.

```mermaid
flowchart LR
    Git[Application checkout] -->|sync| Plugin[Obsidian plugin]
    Git -->|sync| Backend[Python dashboard backend]
    Plugin -->|read or save a lesson| Notes[Vault notes]
    Plugin -->|user action or refresh| Backend
    Backend -->|authorized CLI| Tasks[TickTick]
    Backend -->|write| Snapshot[Local dashboard snapshot]
    Snapshot -->|render| Plugin
```

## Calendar

The backend reads task lists and occurrences and produces a weekly snapshot. The plugin projects pending edits onto this snapshot so a calendar interaction remains visible while its remote write is being confirmed. Locally created blocks belong to the vault's Obsidian storage. Automatic English blocks are derived from the configured list and scheduled times.

Gym blocks use the configured Sport list for timed workouts and Routine for adjacent preparation, travel and shower tasks. The block ends at the shower. Dinner and all-day packing reminders stay separate. A manual Gym block covering a workout takes precedence. Archived lists stay out of active navigation while completed entries remain in calendar history.

## Lessons

The plugin opens the material and files for a selected format. A draft can survive leaving the lesson. Finishing can write a dated lesson record and update the vocabulary or progress log. Completed task history and lesson notes are runtime data. The Git release contains the rendering, storage and review logic.

## Releases

A release is built from a specific Git commit and an explicit file list. The installer uses that same application layout on the target machine. It preserves edited page templates and creates local backups before replacing existing code. The plugin ID remains `jery-study-desk` so an upgrade can reuse existing state.
