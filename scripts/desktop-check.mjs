// Run the actual desktop WebView three times in a disposable build. Keep all test
// code out of the shipping app and leave the developer's two profiles alone.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'vite'

assert(existsSync('dist/index.html'), 'Run npm run build before the desktop check')
const host = process.platform
const id = 'dev.mellorin.check-' + randomUUID()
const root = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'mellorin-check-'))
const web = join(root, 'dist')
const app = join(root, 'src-tauri')
const target = resolve('src-tauri/target')
const folder = {
  darwin: join(homedir(), 'Library', 'Application Support'),
  win32: process.env.LOCALAPPDATA,
  linux: process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'),
}[host]
assert(folder, 'Unsupported desktop environment')
const file = join(folder, id, 'development', 'calendar.sqlite3')
assert(!existsSync(file))
console.log('Checking isolated profile', id)

cpSync('dist', web, { recursive: true })
cpSync('LICENSE', join(root, 'LICENSE'))
for (const name of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'capabilities', 'icons', 'src']) {
  cpSync(join('src-tauri', name), join(app, name), { recursive: true })
}
// Every run has a new crate path. Only the Rust test executable links this
// copy, so avoid retaining a separate static library and cdylib for each run.
const manifest = join(app, 'Cargo.toml')
const toml = readFileSync(manifest, 'utf8')
writeFileSync(manifest, toml.replace(/^crate-type\s*=\s*\[.*\]$/m, 'crate-type = ["rlib"]'))
// A separate executable name lets Cargo reuse its dependency cache without
// replacing the default debug executable next to it.
cpSync(join(app, 'src/main.rs'), join(app, 'src/bin/mellorin-check.rs'))
// Only the fixture can resize its window to test narrow and docked editors.
const capability = join(app, 'capabilities/default.json')
const checks = JSON.parse(readFileSync(capability, 'utf8'))
checks.permissions.push(
  'core:window:allow-set-size',
  'core:window:allow-set-min-size',
  'core:window:allow-set-max-size',
)
writeFileSync(capability, JSON.stringify(checks))
// WKWebView console errors do not reach the invoking terminal. Only the
// temporary crate listens for page failures so the test reports its failing
// step, rather than hanging until the overall launch timeout.
const library = join(app, 'src/lib.rs')
const rust = readFileSync(library, 'utf8')
const setup = '.setup(|app| {'
assert(rust.includes(setup))
writeFileSync(
  library,
  rust.replace(
    setup,
    setup +
      `
            use tauri::Listener;
            app.listen("desktop-check-step", |event| {
                eprintln!("Desktop check: {}", event.payload());
            });
            app.listen("desktop-check-failure", |event| {
                eprintln!("Desktop check failed: {}", event.payload());
                std::process::exit(1);
            });
  `,
  ),
)
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
config.identifier = id
// A test window may be behind other applications while running the native
// check. Keep animation frames and timer-based assertions active in this fixture.
config.app.windows[0].backgroundThrottling = 'disabled'
config.productName = 'Mellorin Check'
config.plugins['deep-link'].desktop.schemes = ['mellorin-check']
writeFileSync(join(app, 'tauri.conf.json'), JSON.stringify(config))
await build({
  configFile: false,
  logLevel: 'error',
  publicDir: false,
  define: { __CHECK_ID__: JSON.stringify(id) },
  build: {
    target: ['es2022', 'safari16'],
    emptyOutDir: false,
    outDir: web,
    lib: { entry: 'scripts/desktop-page.mjs', formats: ['es'], fileName: () => 'check.js' },
  },
})
const index = join(web, 'index.html')
const html = readFileSync(index, 'utf8')
assert(html.includes('</body>'))
writeFileSync(index, html.replace('</body>', '<script type="module" src="/check.js"></script></body>'))
execFileSync(
  'cargo',
  [
    'build',
    '--locked',
    '--manifest-path',
    manifest,
    '--target-dir',
    target,
    '--features',
    'tauri/custom-protocol',
    '--bin',
    'mellorin-check',
  ],
  // Incremental state from a disposable crate cannot help the next run.
  { stdio: 'inherit', env: { ...process.env, CARGO_INCREMENTAL: '0' } },
)
const executable = join(target, 'debug', host === 'win32' ? 'mellorin-check.exe' : 'mellorin-check')
let previous
for (const expected of ['Created in Mellorin', 'Reopened in Mellorin', 'Linked in Mellorin']) {
  const start = performance.now()
  execFileSync(executable, [], { stdio: 'inherit', timeout: 90000, cwd: root })
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    const tasks = db.prepare("SELECT id, data FROM calendar WHERE bucket = 'tasks'").all()
    assert.equal(tasks.length, 2)
    const { id, data } = tasks.find((row) => JSON.parse(row.data).date)
    const task = JSON.parse(data)
    const child = JSON.parse(tasks.find((row) => row.id !== id).data)
    assert.equal(child.parent, expected === 'Reopened in Mellorin' ? undefined : id)
    assert.equal(child.title, 'Select cover')
    assert.equal(child.list, task.list)
    assert.equal(child.layer, 3)
    assert.equal(child.notes, 'Choose a cover for the printed copy')
    assert.equal(child.meetingUrl, undefined)
    assert.equal(task.meetingUrl, 'https://calls.example.org/room/design')
    assert.equal(child.date, null)
    assert.equal(task.title, expected)
    assert.equal(task.layer, previous ? 3 : 2)
    assert.equal(task.priority, previous ? 1 : 3)
    assert.equal(task.notes, previous ? '' : 'First line\nSecond line\nThird line')
    assert.equal(task.start, null)
    assert.ok(task.date && task.list)
    const identity = { id, date: task.date, list: task.list, child: child.id }
    if (previous) assert.deepEqual(identity, previous)
    previous = identity
    console.log(
      expected,
      '· launch, edit, exit and database verification',
      Math.round(performance.now() - start),
      'ms',
    )
  } finally {
    db.close()
  }
}
// Keep synthetic records beside the temporary test build after a local run.
if (!process.env.CI) {
  try {
    renameSync(join(folder, id), join(root, 'profile'))
  } catch {
    // A cross-volume move or a WebView process still using its cache can
    // prevent relocation. This never touches another profile.
    console.warn('Check profile remains in the application data directory', id)
  }
}
