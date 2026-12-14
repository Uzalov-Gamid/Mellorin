import { beforeEach, describe, expect, it, vi } from 'vitest'
import { observeTaskLinks } from '../src/links'
import { resolveRef, taskRef } from '../src/lists'
import { empty, newTask, occurrence } from '../src/model'

const ipc = vi.hoisted(() => ({
  native: true,
  label: 'main',
  invoke: vi.fn<() => Promise<unknown>>(),
  listen: vi.fn<(name: string, wake: (event: unknown) => void) => Promise<() => void>>(),
  unlisten: vi.fn(),
}))
vi.mock('../src/storage', () => ({
  get native() {
    return ipc.native
  },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: ipc.invoke }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: ipc.label, listen: ipc.listen }),
}))

beforeEach(() => {
  vi.resetAllMocks()
  ipc.native = true
  ipc.label = 'main'
  ipc.invoke.mockResolvedValue([])
  ipc.listen.mockResolvedValue(ipc.unlisten)
})

describe('local desktop task links', () => {
  it('subscribes before taking the launch queue and resolves only an existing occurrence without writing to storage', async () => {
    const day = '2032-02-29'
    const task = {
      ...newTask('work', day, 540, 'Planning'),
      id: 'разбор/№1? +%2F#',
      rule: 'FREQ=DAILY;COUNT=3',
      skip: { '2032-03-01': null },
    }
    const data = { ...empty(), tasks: [task] }
    const before = structuredClone(data)
    const valid = taskRef(occurrence(task))
    ipc.invoke.mockResolvedValueOnce([
      valid,
      valid.replace(day, '2032-03-01'),
      'mellorin://task/missing',
    ])
    const opened: string[] = []
    const stop = await observeTaskLinks((link) => {
      const row = resolveRef(data, link)
      if (row) opened.push(row.key)
    })
    expect(ipc.listen).toHaveBeenCalledWith('task-links-ready', expect.any(Function))
    expect(ipc.listen.mock.invocationCallOrder[0]).toBeLessThan(ipc.invoke.mock.invocationCallOrder[0])
    expect(ipc.invoke.mock.calls).toEqual([['take_task_links']])
    expect(opened).toEqual([occurrence(task).key])
    expect(data).toEqual(before)
    stop()
    stop()
    expect(ipc.unlisten).toHaveBeenCalledTimes(1)
  })
  it('ignores malformed IDs, non-task routes, invalid dates and extra commands', async () => {
    const base = 'mellorin://task/'
    const valid = base + "id_.!~*'()"
    ipc.invoke.mockResolvedValueOnce([
      null,
      {},
      20,
      'https://example.com',
      'file:///example',
      'mellorin://new/a',
      'mellorin://task@other/a',
      'mellorin://task:80/a',
      base,
      base + 'a/b',
      base + 'a#b',
      base + 'a?date=2026-02-29',
      base + 'a?date=1899-12-31',
      base + 'a?date=2201-01-01',
      base + 'a?date=2027-01-01&url=https://example.com',
      base + 'a?command=delete',
      base + '%FF',
      base + '%ZZ',
      base + '%2e%2E',
      base + '%00',
      base + '%0d%0a',
      base + 'a'.repeat(513),
      base + '%D0%B0'.repeat(257),
      valid,
    ])
    const receive = vi.fn()
    const stop = await observeTaskLinks(receive)
    expect(receive.mock.calls).toEqual([[valid]])
    stop()
  })
  it('preserves order during startup, coalesces repeated wakeups and never uses their payloads', async () => {
    const receive = vi.fn()
    const one = 'mellorin://task/first'
    const two = 'mellorin://task/second'
    ipc.invoke
      .mockImplementationOnce(async () => {
        const wake = ipc.listen.mock.calls[0][1]
        wake({ payload: 'mellorin://task/forged' })
        wake({})
        return [one]
      })
      .mockResolvedValueOnce([two])
    const stop = await observeTaskLinks(receive)
    expect(receive.mock.calls).toEqual([[one], [two]])
    expect(ipc.invoke).toHaveBeenCalledTimes(2)
    stop()
  })
  it('accepts a warm launch and ignores late replies after cleanup', async () => {
    const receive = vi.fn()
    const stop = await observeTaskLinks(receive)
    const wake = ipc.listen.mock.calls[0][1]
    ipc.invoke.mockResolvedValueOnce(['mellorin://task/later'])
    wake({})
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith('mellorin://task/later'))
    ipc.invoke.mockResolvedValueOnce(['mellorin://task/late'])
    wake({})
    stop()
    wake({})
    await Promise.resolve()
    expect(ipc.invoke).toHaveBeenCalledTimes(3)
    expect(receive).toHaveBeenCalledTimes(1)
  })
  it('releases the listener when the initial command fails', async () => {
    ipc.invoke.mockRejectedValueOnce(Error('unavailable'))
    await expect(observeTaskLinks(vi.fn())).rejects.toThrow('unavailable')
    expect(ipc.unlisten).toHaveBeenCalledTimes(1)
  })
  it('does not consume native links in a web preview or an auxiliary window', async () => {
    for (const label of ['task-1', 'calendar-2', 'main']) {
      ipc.label = label
      ipc.native = label !== 'main'
      const stop = await observeTaskLinks(vi.fn())
      stop()
    }
    expect(ipc.listen).not.toHaveBeenCalled()
    expect(ipc.invoke).not.toHaveBeenCalled()
  })
})
