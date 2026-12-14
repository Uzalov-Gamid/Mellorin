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
