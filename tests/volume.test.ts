import { it, expect } from 'vitest'
import { empty, newTask, occurrence } from '../src/model'
import { columnsFor, hierarchy } from '../src/lists'

it('resolves a deep reverse-ordered task chain without recursion or repeated parent walks', () => {
  const data = empty()
  const base = newTask('work', null, null, 'Task')
  const count = 50_001
  data.tasks = Array.from({ length: count }, (_, index) => {
    const i = count - 1 - index
    return {
      ...base,
      id: 'row-' + i,
      parent: i ? 'row-' + (i - 1) : undefined,
      priority: i ? 0 : 3,
      created: index,
    }
  })
  const rows = data.tasks.map((t) => occurrence(t))
  const columns = columnsFor(data, rows, data.lists[1], { group: 'priority' }, false)
  expect(columns.map((c) => c.items.length)).toEqual([count, 0, 0, 0])
  const tree = hierarchy(columns[0].items)
  expect(tree).toHaveLength(count)
  expect(tree[0].o.id).toBe('row-0')
  expect(tree.at(-1)?.depth).toBe(count - 1)
})
it('each repeated parent keeps its own occurrence while children are mounted only once', () => {
  const base = newTask('work', '2030-04-15', null, 'Task')
  const parent = { ...base, id: 'root', rule: 'FREQ=DAILY' }
  const child = occurrence({ ...base, id: 'child', parent: 'root' })
  const rows = [occurrence(parent), occurrence(parent, '2030-04-16'), child]
  expect(hierarchy(rows).map(({ o, depth }) => [o.key, depth])).toEqual([
    ['root@2030-04-15', 0],
    ['child', 1],
    ['root@2030-04-16', 0],
  ])
})
