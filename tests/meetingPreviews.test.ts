import { describe, expect, it } from 'vitest'
import { taskRef } from '../src/lists'
import { displayTitle } from '../src/meeting'
import { empty, newTask, occurrence } from '../src/model'
import { dueAlerts } from '../src/projections'
import { findEntries } from '../src/toolsFind'

const day = '2030-04-15'
const zoom = 'https://us02web.zoom.us/j/12345678901?pwd=TestTitleCode'
const room = 'https://meet.example.org/design#key=TestNoteCode'

describe('meeting previews', () => {
  it('matches full text and task links but keeps invitation details out of result labels and excerpts', () => {
    const task = newTask('work', day, 540, 'Review (' + zoom + ')')
    task.meetingUrl = room
    task.notes = 'Agenda\n' + room + '\nSlides https://docs.example.org/slides'
    task.checks = [{ id: 'check', title: 'Send report', done: false }]
    task.tags = ['design']
    const state = { ...empty(), tasks: [task] }
    const before = structuredClone(state)
    for (const q of ['review', 'TestTitleCode', 'TestNoteCode', taskRef(occurrence(task))]) {
      const hit = findEntries(state, q, false, day).get('tasks')?.[0]
      expect(hit).toMatchObject({
        name: 'Review',
        snippet: '',
        target: { title: task.title, notes: task.notes, meetingUrl: room },
      })
    }
    const hit = findEntries(state, 'slides', false, day).get('tasks')?.[0]
    expect(hit?.snippet).toBe('Agenda Slides https://docs.example.org/slides Send report #design')
    expect(state).toEqual(before)
  })

  it('never cuts a recognized URL in the middle when the matching word follows a long token', () => {
    const task = newTask('work', day, 540, zoom)
    task.notes = zoom + 'x'.repeat(150) + ' minutes'
    const state = { ...empty(), tasks: [task] }
    expect(findEntries(state, 'minutes', false, day).get('tasks')?.[0]).toMatchObject({
      name: 'Zoom',
      snippet: 'minutes',
    })
  })

  it('uses the specific occurrence for a reminder without rewriting the series or the invitation', () => {
    const task = newTask('work', day, 540, 'Regular plan')
    task.rule = 'FREQ=DAILY'
    task.reminder = true
    task.skip[day] = { title: room, meetingUrl: room }
    const state = { ...empty(), tasks: [task] }
    const [alert] = dueAlerts(state, day, 540)
    expect(displayTitle(alert)).toBe('meet.example.org')
    expect(alert.title).toBe(room)
    expect(task.title).toBe('Regular plan')
  })
})
