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
  const { linkTasks } = await server.ssrLoadModule('/src/lists.ts')
  const { subtaskChoices, cardChanges, withCardChanges, validCardLinks } =
    await server.ssrLoadModule('/src/editorChanges.ts')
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
  // Each export records its own time. Compare every persisted field and
  // validate both timestamps independently of the time spent restoring.
  const first = backup(restored)
  const second = backup(restore(first))
  const payload = (text) => {
    const { savedAt, ...content } = JSON.parse(text)
    assert.equal(new Date(savedAt).toISOString(), savedAt)
    return content
  }
  assert.deepEqual(payload(second), payload(first))
  assert.equal(importSource(restored, preview).added, 0)
  assert.deepEqual(readListOrder([...restored.lists].reverse()), restored.lists)
  const visible = measure('Project a week', () => calendarItems(restored, '2030-04-15', '2030-04-21'))
  assert.equal(visible.length, 51)
  assert.equal(new Set(visible.map((o) => o.key)).size, 51)
  const parent = restored.tasks[0]
  const child = restored.tasks.at(-1)
  const candidates = measure('Find eligible subtasks in one list', () =>
    subtaskChoices(restored.tasks, parent.id, parent.list),
  )
  assert.equal(candidates.length, count - 1)
  assert.equal(candidates.at(-1).id, child.id)
  const draft = measure('Stage one existing task under another', () =>
    cardChanges(restored, linkTasks(restored, [child.id], parent.id, 'keep'), parent.id),
  )
  assert.equal(draft.rows.size, 1)
  const recorded = measure('Apply the staged subtask', () => withCardChanges(restored, draft))
  assert.equal(recorded.tasks.at(-1).parent, parent.id)
  assert.equal(validCardLinks(recorded, parent.id, parent, draft), true)
  const detached = linkTasks(recorded, [child.id])
  assert.equal(detached.tasks.length, count)
  assert.equal(detached.tasks.at(-1).id, child.id)
  assert.equal(cardChanges(restored, detached, parent.id), undefined)
} finally {
  await server.close()
}
