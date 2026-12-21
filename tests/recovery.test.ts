import { describe, expect, it, vi } from 'vitest'
import { backup } from '../src/backup'
import { reviewBackup } from '../src/recovery'
import { empty, newTask } from '../src/model'
import { saveReviewed } from '../src/storage'

describe('reviewed calendar writes', () => {
  it('includes the export time without inferring an old timestamp from the import date', () => {
    const data = empty()
    const sample = reviewBackup(backup(data), 'review.json')
    expect(sample.savedAt).toMatch(/^\d{4}-\d\d-\d\dT/)
    const legacy = reviewBackup(JSON.stringify({ version: 2, data }), 'earlier.json')
    expect(legacy.savedAt).toBeUndefined()
    expect(legacy.calendar).toEqual(data)
    expect(() => reviewBackup(JSON.stringify({ version: 3, data: {} }), 'partial.json')).toThrow()
  })
  it('cannot merge an unreviewed task into a replacement or agent proposal', async () => {
    const base = empty()
    const prior = { ...base, tasks: [newTask('work', null, null, 'Added after review')] }
    const protect = vi.fn()
    await expect(
      saveReviewed({ data: prior, revision: 1 }, base, empty(), false, protect),
    ).rejects.toThrow('stale')
    expect(protect).not.toHaveBeenCalled()
  })
  it('protects the durable calendar even when the owner and popout use different views', async () => {
    const data = empty()
    const base = empty()
    base.settings[0].area = 'lists'
    const protect = vi.fn(async () => {
      throw Error('recovery-failed')
    })
    await expect(saveReviewed({ data, revision: 1 }, base, empty(), true, protect)).rejects.toThrow(
      'recovery-failed',
    )
    expect(protect).toHaveBeenCalledWith(data)
  })
})
