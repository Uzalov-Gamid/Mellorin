# Working on Mellorin

Start a short branch from `app`. Pick a [tracked user outcome](https://github.com/Uzalov-Gamid/Mellorin/issues) and keep the change, regression tests and release note together. Use synthetic fixtures. Screenshots, logs, test snapshots and release bundles must exclude real names, tasks, private feed links and credentials.

Run the frontend type check, tests and build, then run the native tests. Verify the affected path in a real window. Include narrow layouts, keyboard operation and the empty state when relevant. State which operating systems were checked. Keep unresolved acceptance criteria open.

The plugin is frozen at [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0). Its behavior and tests inform the calendar. Work on the standalone edition must not modify a user's vault or start a synchronization process.

This repository retains its [existing license](LICENSE).
