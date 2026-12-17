# Working on Mellorin

Start a short branch from `app`. Pick a [tracked user outcome](https://github.com/Uzalov-Gamid/Mellorin/issues) and keep the change, regression tests and release note together. Use synthetic fixtures. Screenshots, logs, test snapshots and release bundles must exclude real names, tasks, private feed links and credentials.

Run the frontend type check, tests and build, then run the native tests. Verify the affected path in a real window. Include narrow layouts, keyboard operation and the empty state when relevant. State which operating systems were checked. Keep unresolved acceptance criteria open.

## Local setup

Use Node.js 24 or 26, npm, stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. `npm ci` installs the locked JS dependencies including the Tauri CLI. Choose one server at a time on port 1433.

| What you need | Command |
| --- | --- |
| Edit the interface with [Vite](https://vite.dev/guide/features.html) | `npm run dev` |
| Run a native window using a separate development database | `npm run desktop` |
| Watch affected [Vitest](https://vitest.dev/guide/cli.html) tests | `npm run test:watch` |
| Check one module | `npm test -- tests/model.test.ts` |
| Check types and domain logic in parallel | `npm run quick` |
| Verify import, rendering data and backup recovery for 50,001 synthetic tasks | `npm run test:large` |
| Time a 50,001-task SQLite reopen and 100 durable edits, separately from the quick loop | `npm run test:large:native` |
| Check only Rust and SQLite | `npm run test:native` |
| Check styles and formatting | `npm run format:check` and `cargo fmt --manifest-path src-tauri/Cargo.toml --check` |
| Run browser scenarios with locally installed Chrome | `npm run test:ui` |
| Verify a real desktop start, edit and restart in an isolated profile | `npm run build` then `npm run test:desktop` |
| Verify logic, types, Rust and the production frontend | `npm run check` |
| Build an optimized desktop bundle | `npm run bundle` or `npm run bundle -- --bundles app` on macOS |

For Playwright Chromium, run `npx playwright install chromium` and set `MELLORIN_BROWSER=chromium`. For WebKit use `npx playwright install webkit` and `MELLORIN_BROWSER=webkit`. Browser tests start an isolated context and a local development server when needed. The browser preview is independent of both native databases. The example week exists only in memory. Do not select personal calendars for test fixtures.

Edit React components and CSS with the development server running. Native builds are needed for Rust and Tauri configuration changes. Packaging creates binaries under `src-tauri/target/release/bundle`. The first dependency compilation can take longer. See [measurements](docs/performance.md), [platform paths](docs/architecture.md) and [the status checklist](docs/calendar-status.md).

The desktop check copies the production web assets and native sources into a temporary directory, adds a [test driver](scripts/desktop-page.mjs) to that copy and builds a separately named debug executable. It starts the OS WebView three times in a fresh profile. The first launch creates an all-day task and a subtask through the editor. The next launch edits the task and detaches the child. The third links the same child again through search. After each exit the [test runner](scripts/desktop-check.mjs) independently checks SQLite integrity, task IDs, links and field values. For headless Linux with Xvfb, use `dbus-run-session -- xvfb-run -a npm run test:desktop`.

## Pull requests

The calendar workflow runs UI checks alongside Rust tests, a desktop executable build and the restart check on macOS, Windows and Linux. It uses lockfiles and separate platform caches. The required `verify` job aggregates all results. These builds do not sign installers or prove that a new user can navigate the application. Record manual checks separately.

The plugin is frozen at [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0). Its behavior and tests inform the calendar. Work on the standalone edition must not modify a user's vault or start a synchronization process.

This repository retains its [existing license](LICENSE).
