# Local development measurements

Reference run during the first standalone calendar implementation. Apple M4 with 16 GB of RAM, macOS 26.6.2, Node.js 26.13.1, npm 12.2.3 and Rust 1.100.0. These measurements describe this development machine. They are not CI targets or estimates for first-time dependency downloads.

## Editing the interface

An isolated copy used the same installed dependencies and a fresh Vite cache. A pre-launched headless Chrome opened the empty calendar. The server was started in-process through the Vite API. The welcome screen appeared in 529 ms including server start. A reload took 109 ms.

With the example week open and an unsaved draft in the editor, a harmless attribute on the React application shell changed five times. Each measurement started before the file write and ended after the new attribute appeared in the page. The document start time and draft stayed unchanged. A CSS variable was measured separately.

| Change | Measurements in ms | Median |
| --- | --- | --- |
| React component | 153, 98, 97, 99, 102 | 99 ms |
| Stylesheet | 71, 102, 102, 100, 101 | 101 ms |

Use `npm run dev` or `npm run desktop` for this loop. Both use a running Vite server. A full packaging command rebuilds embedded frontend assets and may trigger Rust compilation.

## Checks

Three consecutive invocations of each command, timed from process launch to exit including npm. Dependencies and Rust build outputs were already present. The quick check runs TypeScript and Vitest concurrently. Native tests include a temporary on-disk database, reopen and conflicting-window checks.

| Command | Measurements in ms | Median |
| --- | --- | --- |
| `npm test -- tests/model.test.ts` | 651, 398, 405 | 405 ms |
| `npm test` | 433, 442, 431 | 433 ms |
| `npm run quick` | 1397, 1531, 1504 | 1.50 s |
| `npm run test:native` | 1136, 402, 438 | 438 ms |
| `npm run build` | 2336, 2420, 2326 | 2.34 s |

## Release builds and interaction checks

The full macOS package includes type checking, Vite, compilation of native code and assembly of a .app. With dependencies already compiled, two runs of `npm run bundle -- --bundles app` took 32.77 s and 82.24 s. The second competed with WebKit tests and other desktop activity. Both included a fresh native compilation of the embedded assets. A separate local run also tested an isolated packaged application by adding a synthetic entry, quitting the process and reopening the same database. Chrome and WebKit scenarios run separately from the quick check.

For an update, repeat the measurements after installing the locked dependencies, note the hardware, separate warm and cold runs, and record any concurrent work. The next performance gate is a large on-disk calendar across the three desktop platforms. Include database open, first visible week, date changes, drag latency and memory use. See [#69](https://github.com/Uzalov-Gamid/Mellorin/issues/69) and [#75](https://github.com/Uzalov-Gamid/Mellorin/issues/75).

## Calendar and lists in 1.0.0-alpha.2

The same Mac ran the commands below sequentially with installed dependencies and a warm build cache. Each measurement includes the npm process. The quick check runs 167 unit tests alongside type checking. The normal native command runs 13 tests. An explicit stress test stays outside the edit loop.

| Command | Three runs in ms | Median |
| --- | --- | --- |
| `npm test -- tests/model.test.ts` | 438, 421, 414 | 421 ms |
| `npm test` | 869, 926, 1058 | 926 ms |
| `npm run quick` | 3693, 3497, 3384 | 3.50 s |
| `npm run test:native` | 517, 385, 396 | 396 ms |
| `npm run build` | 2831, 2995, 3044 | 3.00 s |
| `npm run test:large` | 813, 800, 794 | 800 ms |

### A year of appointments

A fresh headless Chrome context opened the production web assets served locally at 1440 × 920. Measurements ran from the automation command through two animation frames after the requested content appeared. Initial display took 129 ms with the browser already running. A JSON restore loaded 10,000 synthetic tasks in 286 ms. Each of 365 days had 16 half-hour tasks, with 4,160 undated tasks. There were 112 entries in the visible week.

| Interaction | Samples in ms | Median |
| --- | --- | --- |
| Reload with those records in IndexedDB | 94, 97, 79, 80, 79 | 80 ms |
| Alternate Next and Previous week from the keyboard | 64, 44, 36, 44, 58, 39, 53, 48, 46, 34 | 45 ms |
| Move a drag preview one quarter hour at a time | 44, 33, 32, 32, 33, 31, 31, 33 | 32.5 ms |

Dropping the task and waiting for the saved state took 64 ms. Its duration remained 30 minutes. Browser timings include automation overhead and exclude the native bridge. Cold start of a packaged application on each platform still needs its own measurement.

### Large databases and lists

- `npm run test:large` reads 50,001 synthetic tasks from Markdown. It verifies import, a full JSON round trip, reimport with no duplicates and projection of 51 visible items. It also times subtask candidate selection, staging a single link and applying that change. These measurements exclude rendering and disk writes. The [editor scenarios](../e2e/editorSubtasks.spec.ts) exercise both search directions with 1,200 additional tasks and check that at most 40 results appear at once.
- `npm run test:large:native` runs the [SQLite test](../src-tauri/src/volume.rs) in a temporary directory. The first compilation for this test profile took 66 seconds. With the profile cached, the test itself took 0.71 s. Inserting a list and 50,001 full task records in one transaction took 186 ms. The median of 100 single-row edits was 38 microseconds and the 95th percentile was 57 microseconds. The median of five warm opens including reading and decoding every row was 48.4 ms, or 66.2 ms including JSON serialization. Each reopen verified every value. SQLite reported a clean integrity check.
- [Browser checks](../e2e/volume.spec.ts) verify initial batches of 200 rows per column, search and selection across all 50,001 tasks, independent expansion and order when dragging at a page boundary. Chrome and WebKit ran these cases separately.
