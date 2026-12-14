import { describe, expect, it } from 'vitest'
import { empty, newTask, sidebarItems } from '../src/model'
import { backup, restore } from '../src/imports'
import { changes, mergeLocalChange, windowView } from '../src/storage'
import { sidebarFolders, updateHidden } from '../src/sidebar'

describe('sidebar visibility', () => {
  it('round-trips an independent navigation preference without changing calendar data', () => {
    const source = empty()
    source.tasks = [newTask('work', '2030-04-15', 600, 'Review')]
    source.lists[2].hidden = true
    const settings = {
      ...source.settings[0],
      hiddenSidebarItems: [...sidebarItems],
      hiddenSidebarLists: ['work'],
    }
    const next = { ...source, settings: [settings] }
    expect(changes(source, next).map((r) => r.bucket)).toEqual(['settings'])
    const copy = restore(backup(next))
    expect(copy.settings[0]).toEqual(settings)
    expect(copy.lists).toEqual(source.lists)
    expect(copy.tasks).toEqual(source.tasks)
    expect(windowView(settings)).not.toHaveProperty('hiddenSidebarLists')
    expect(windowView(settings)).not.toHaveProperty('hiddenSidebarItems')
    const sibling = { ...source, settings: [{ ...source.settings[0], selectedList: 'work' }] }
    expect(mergeLocalChange(source, next, sibling).settings[0]).toEqual({
      ...settings,
      selectedList: 'work',
    })
  })

  it('filters folders and sidebar search while preserving empty saved folders and renamed list identities', () => {
    const {
      lists,
      settings: [prefs],
    } = empty()
    lists[1].folder = 'Office'
    lists[2].folder = 'Campus'
    lists[2].hidden = true
    prefs.savedFolders = ['Office', 'Campus', 'Empty']
    prefs.hiddenSidebarLists = updateHidden(undefined, 'work', false)
    const groups = () => sidebarFolders(lists, prefs).map(([name]) => name)
    expect(groups()).toEqual(['', 'Campus', 'Empty'])
    lists[1].title = 'Design'
    expect(sidebarFolders(lists, prefs, new Map([['work', 1]]))).toEqual([])
    prefs.hiddenSidebarLists = updateHidden(prefs.hiddenSidebarLists, 'work', true)
    expect(prefs.hiddenSidebarLists).toBeUndefined()
    expect(groups()).toEqual(['', 'Office', 'Campus', 'Empty'])
    expect(sidebarFolders(lists, prefs, new Map([['work', 1]]))).toEqual([['Office', [lists[1]]]])
  })

  it('shows old backups by default and rejects unknown switches and bad list ids', () => {
    const original = JSON.parse(backup(empty()))
    expect(restore(JSON.stringify(original)).settings[0].hiddenSidebarItems).toBeUndefined()
    original.data.settings[0].hiddenSidebarItems = ['settings']
    expect(() => restore(JSON.stringify(original))).toThrow()
    original.data.settings[0].hiddenSidebarItems = ['all']
    original.data.settings[0].hiddenSidebarLists = ['']
    expect(() => restore(JSON.stringify(original))).toThrow()
  })
})
