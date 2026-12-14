// Stress the public import -> calendar -> backup path outside the quick edit loop.
// Uses synthetic Markdown. Does not read a user profile or open a network port.
import { strict as assert } from 'node:assert'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  mode: 'test',
  appType: 'custom',
  logLevel: 'error',
  ssr: { noExternal: ['rrule'], resolve: { mainFields: ['module', 'main'] } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
function measure(label, run) {
  const before = performance.now()
  const value = run()
  console.log(label, Math.round(performance.now() - before), 'ms')
  return value
}
try {
  const { empty } = await server.ssrLoadModule('/src/model.ts')
  const { importSource, readSource, restore, backup } = await server.ssrLoadModule('/src/imports.ts')
  const { calendarItems } = await server.ssrLoadModule('/src/projections.ts')
  const { readListOrder } = await server.ssrLoadModule('/src/storage.ts')
  const count = 50001
  const lines = Array.from(
    { length: count },
    (_, i) => '- [ ] Record ' + i + (i % 1000 === 0 ? ' @due(2030-04-15)' : ''),
  ).join('\n')
  const preview = measure('Parse a Markdown list', () => readSource(lines, 'Scale.md'))
  const plan = measure('Merge 50,001 records', () => importSource(empty(), preview))
  assert.equal(plan.added, count)
  const json = measure('Write a portable backup', () => backup(plan.data))
  console.log('Backup size', Buffer.byteLength(json), 'bytes')
  const restored = measure('Restore and validate', () => restore(json))
  assert.equal(restored.tasks.length, count)
  assert.equal(backup(restored), backup(restore(backup(restored))))
  assert.equal(importSource(restored, preview).added, 0)
  assert.deepEqual(readListOrder([...restored.lists].reverse()), restored.lists)
  const visible = measure('Project a week', () => calendarItems(restored, '2030-04-15', '2030-04-21'))
  assert.equal(visible.length, 51)
  assert.equal(new Set(visible.map((o) => o.key)).size, 51)
} finally {
  await server.close()
}
