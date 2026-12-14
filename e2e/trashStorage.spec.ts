import { expect, test, type Page } from '@playwright/test'
import type { Snapshot, TrashEntry } from '../src/model'
import type { Store } from '../src/storage'

const storage = '/src/storage.ts'

function read(page: Page): Promise<Store> {
  return page.evaluate(async (path) => {
    const { native, load } = await import(path)
    if (native) throw new Error('Browser fixtures only')
    return load(false)
  }, storage)
}

function write(page: Page, base: Store, data: Snapshot): Promise<Store> {
  return page.evaluate(
    async ({ storage, base, data }) => {
      const { native, save } = await import(storage)
      if (native) throw new Error('Browser fixtures only')
      return save(base, data)
    },
    { storage, base, data },
  )
}

test('upgrading IndexedDB keeps v1 records, protects trash from stale writers and restores after reload', async ({
  page,
  context,
}) => {
  // Seed the old store without booting the app (which upgrades it immediately).
  await context.route('**/storage-fixture.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Storage test</title>',
    }),
  )
  await page.goto('/storage-fixture.html')
  const legacy: Snapshot = await page.evaluate(async (path) => {
    const { empty, newTask } = await import(path)
    return { ...empty(), tasks: [newTask('work', '2030-04-15', 540, 'Legacy task')] }
  }, '/src/model.ts')
  const [task] = legacy.tasks
  const rows = [
    ...legacy.lists.map((data) => ({ bucket: 'lists', id: data.id, data })),
    { bucket: 'tasks', id: task.id, data: task },
  ]
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mellorin-web', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('calendar')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const tx = req.result.transaction('calendar', 'readwrite')
          tx.objectStore('calendar').put({ revision: 41, rows }, 'data')
          tx.oncomplete = () => {
            req.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    rows,
  )
  const upgraded = await read(page)
  expect(upgraded).toEqual({ revision: 41, data: legacy })
  const series = {
    ...task,
    rule: 'FREQ=DAILY;COUNT=4',
    skip: { '2030-04-16': { single: true, start: 660 } },
  }
  const edited = { ...legacy, tasks: [series] }
  const base = await write(page, upgraded, edited)
  const sibling = await context.newPage()
  await sibling.goto('/storage-fixture.html')
  const stale = await read(sibling)
  const entry: TrashEntry = { id: 'removed', task: series, scope: 'all', deletedAt: 1234 }
  const removed = { ...base.data, tasks: [], trash: [entry] }
  await write(page, base, removed)
  await expect(
    write(sibling, stale, { ...removed, trash: [{ ...entry, id: 'duplicate' }] }),
  ).rejects.toThrow('stale')
  await page.reload()
  const stored = await read(page)
  expect(stored).toEqual({ revision: 43, data: removed })
  const error = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const old = indexedDB.open('mellorin-web', 1)
        old.onerror = () => resolve(old.error!.name)
        old.onsuccess = () => {
          old.result.close()
          resolve('downgraded')
        }
      }),
  )
  expect(error).toBe('VersionError')
  await write(page, stored, edited)
  await sibling.reload()
  expect(await read(sibling)).toEqual({ revision: 44, data: edited })
})
