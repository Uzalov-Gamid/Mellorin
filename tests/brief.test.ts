import { describe, it, expect } from 'vitest'
import { empty, newTask, today, sumDays } from '../src/model'
import { exampleMail } from '../src/mailExamples'
import { mergeInbox, attachAccount, forgetAccount, emptyMail, type NativeMessage } from '../src/mailData'
import {
  agenda,
  dayAnswer,
  questionContext,
  dayContext,
  excerpt,
  gaps,
  needsReview,
  relatedTask,
  threadAnswer,
  threadContext,
} from '../src/briefModel'

describe('Daily brief', () => {
  it('ignores hidden, completed and past tasks, joins overlapping busy time and respects the planner threshold', () => {
    const d = empty(false)
    const day = sumDays(today(), 1)
    const task = (hour: number, duration: number) => ({
      ...newTask('work', day, hour * 60, 'Task ' + hour),
      duration,
    })
    d.tasks = [
      task(8, 60),
      task(11, 60),
      task(9.5, 120),
      task(13, 60),
      { ...task(15, 60), done: true },
      { ...task(16, 60), list: 'study' },
    ]
    d.lists.find((l) => l.id === 'study')!.hidden = true
    Object.assign(d.settings[0], { workStart: 540, workEnd: 1080, minGap: 45 })
    const { remaining } = agenda(d, day, 540)
    expect(remaining).toHaveLength(3)
    expect(gaps(remaining, 540, 1080)).toEqual(['09:00–09:30', '12:00–13:00', '14:00–18:00'])
    expect(dayAnswer(d, 'When am I free tomorrow?', false)).toMatch(
      /45 minutes.*\n12:00–13:00, 14:00–18:00/,
    )
    expect(dayContext(d, day, 540).timed).toHaveLength(3)
    expect(questionContext(d, 'Meeting tomorrow').day).toBe(day)
    expect(dayAnswer(d, 'Find “TASK 11”', false)).toContain('Task 11')
    expect(dayAnswer(d, 'Find “Task 16”', false)).toContain('No open items')
    expect(dayAnswer(d, 'Number of steps?', false)).toContain('I can show plans')
  })
  it('keeps unsent drafts visible first, omits replies and all messages from deselected accounts', () => {
    const mail = exampleMail()
    const first = mail.threads[0]
    expect(needsReview(mail)[0].id).toBe(first.id)
    first.unread = false
    first.draft = 'Confirm the date'
    expect(needsReview(mail)[0].id).toBe(first.id)
    first.messages.push({ ...first.messages.at(-1)!, outgoing: true })
    expect(needsReview(mail)).not.toContain(first)
    mail.settings.briefAccountIds = []
    expect(needsReview(mail)).toEqual([])
  })
  it('removes links and excludes addresses and drafts from the model context', () => {
    const thread = exampleMail().threads[0]
    thread.draft = 'Never include unsent drafts'
    thread.messages.at(-1)!.body = 'Please confirm https://example.org/meeting?private=1'
    expect(excerpt(thread.messages.at(-1)!.body)).toBe('Please confirm …')
    expect(JSON.stringify(threadContext(thread))).not.toMatch(/private|@|Never include/)
    expect(threadAnswer(thread, 'Draft a reply', false)).toContain('Hello Alex')
  })
  it('distinguishes a suggestion from an explicit task connection', () => {
    const thread = exampleMail().threads[0]
    const data = empty()
    const a = newTask('work', null, null, 'Prepare slides')
    const b = newTask('work', null, null, 'Send meeting notes')
    data.tasks = [a, b]
    expect(threadAnswer(thread, 'When is the deadline?', false)).toContain('before Friday')
    expect(relatedTask(thread, data)).toBe(a)
    expect(thread.taskId).toBeUndefined()
    thread.taskId = b.id
    expect(relatedTask(thread, data)).toBe(b)
  })
})

describe('Mail synchronization', () => {
  const one = { id: 'a', provider: 'google' as const, email: 'work@example.org' }
  const two = { id: 'b', provider: 'imap' as const, email: 'home@example.net' }
  const row: NativeMessage = {
    id: '1',
    accountId: 'a',
    threadId: 'conversation',
    from: 'alex@example.org',
    fromName: 'Alex',
    subject: 'Slides',
    date: 1000,
    body: 'Can you confirm?',
    unread: true,
  }
  it('rejects foreign account rows and preserves local state on duplicate and overlapping pages', () => {
    const initial = attachAccount(emptyMail(), one)
    const account = initial.accounts[0]
    const state = mergeInbox(initial, account, [row, row, { ...row, accountId: 'b' }])
    expect(state.threads).toHaveLength(1)
    expect(needsReview(state)).toHaveLength(0)
    Object.assign(state.threads[0], {
      folder: 'archive',
      taskId: 'linked',
      draft: 'text',
      starred: true,
      unread: false,
    })
    const again = mergeInbox(state, account, [row])
    expect(again.threads[0]).toMatchObject({
      unread: false,
      starred: true,
      draft: 'text',
      taskId: 'linked',
      folder: 'archive',
    })
    const refreshed = mergeInbox(again, account, [{ ...row, id: '2', date: 5000 }, row])
    expect(refreshed.threads[0].messages.map((m) => m.id)).toEqual(['1', '2'])
    expect(refreshed.threads[0].unread).toBe(true)
  })
  it('disconnect only removes the target mailbox and clears remaining references to its sending address', () => {
    const initial = attachAccount(attachAccount(emptyMail(), one), two)
    const state = mergeInbox(initial, initial.accounts[0], [row])
    const all = mergeInbox(state, state.accounts[1], [{ ...row, accountId: 'b' }])
    all.settings.briefAccountIds = ['a', 'b']
    all.threads.forEach((t) => {
      t.draftFromId = 'a'
      t.draft = 'unsent'
    })
    const kept = forgetAccount(all, 'a')
    expect(kept.accounts.map((a) => a.id)).toEqual(['b'])
    expect(kept.settings).toMatchObject({ defaultAccountId: 'b', briefAccountIds: ['b'] })
    expect(kept.threads).toHaveLength(1)
    expect(kept.threads[0]).toMatchObject({ accountId: 'b', draft: 'unsent', draftFromId: undefined })
  })
})
