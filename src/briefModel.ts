import type { MailData, MailThread } from './mail'
import { conversationMessages, latestIncoming } from './mailData'
import { displayTitle, meetingFor } from './meeting'
import {
  type Snapshot,
  type Segment,
  type Occurrence,
  today,
  nowMins,
  splitDays,
  sumDays,
  clock,
} from './model'
import { visibleBlocks } from './layout'
import { calendarItems } from './projections'

const request =
  /\?|\b(?:confirm|please|can you|could you|deadline|before|by friday|invited|asap|review|urgent)\b|пожалуйста|прошу|можешь|можете|проверь|пришли|пришлите|подтверд|срочн|дедлайн|приглашен/iu
const addresses = /https?:\/\/[^\s]+/gi
export function excerpt(body: string) {
  const lines = body
    .replace(addresses, '…')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s &&
        !/^>|^(thanks|regards|best|hi\b|hello\b|привет|добрый день|здравствуйте)[^.!?]{0,40}[!,]?$/i.test(
          s,
        ),
    )
  return (lines.find((line) => request.test(line)) || lines[0] || body.replace(addresses, '…')).slice(
    0,
    320,
  )
}
// Outgoing replies count as handled. A saved provider draft, spam or an
// archived sibling must not displace the actual incoming request.
export function inboxConversation(thread: MailThread) {
  if (thread.folder !== 'inbox') return
  const messages = conversationMessages(thread).filter(
    (m) => thread.localFolder || !m.remoteFolder || m.remoteFolder === 'inbox' || m.outgoing,
  )
  if (!messages.length || messages.at(-1)?.outgoing) return
  return messages.length === thread.messages.length
    ? thread
    : { ...thread, subject: messages[0].subject ?? thread.subject, messages }
}

export function needsReview(mail: MailData) {
  const allowed = new Set(mail.settings.briefAccountIds)
  return mail.threads
    .flatMap((thread) => {
      if (!allowed.has(thread.accountId)) return []
      const t = inboxConversation(thread)
      if (!t) return []
      const last = t.messages.at(-1)
      return last &&
        (!!t.draft ||
          request.test(last.body.slice(0, 4000)) ||
          !!meetingFor({ kind: 'task', title: t.subject, notes: last.body.slice(0, 4000) }))
        ? [t]
        : []
    })
    .sort(
      (a, b) =>
        Number(!!b.draft) - Number(!!a.draft) ||
        Number(b.unread) - Number(a.unread) ||
        b.messages.at(-1)!.date.localeCompare(a.messages.at(-1)!.date),
    )
}
export function agenda(data: Snapshot, day = today(), minute = nowMins()) {
  const { timed, allDay } = splitDays(calendarItems(data, day, day, false), [day]).get(day)!
  const remaining = timed.filter((s) => s.end > minute).sort((a, b) => a.start - b.start)
  const meeting = remaining.find((s) => meetingFor(s.occ) || s.occ.kind === 'event')
  return { day, minute, meeting, remaining, allDay }
}
export function gaps(items: Pick<Segment, 'start' | 'end'>[], start: number, end: number, min = 20) {
  let cursor = start
  const list: string[] = []
  for (const item of items) {
    if (item.end <= cursor || item.start >= end) continue
    if (item.start - cursor >= min) list.push(clock(cursor) + '–' + clock(item.start))
    cursor = Math.max(item.end, cursor)
  }
  if (end - cursor >= min) list.push(clock(cursor) + '–' + clock(end))
  return list
}
export function relatedTask(thread: MailThread, data: Snapshot) {
  const found = data.tasks.find((task) => task.id === thread.taskId)
  if (found) return found
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu) ?? []
  const terms = new Set(words(thread.subject + ' ' + latestIncoming(thread)?.body.slice(0, 600)))
  let score = 0,
    match
  for (const task of data.tasks) {
    if (
      task.done ||
      task.abandoned ||
      task.kind !== 'task' ||
      data.lists.some((l) => l.id === task.list && l.archived)
    )
      continue
    const n = words(displayTitle(task)).filter((word) => terms.has(word)).length
    if (n > score) {
      score = n
      match = task
    }
  }
  return match
}
export function suggestion(thread: MailThread, ru: boolean) {
  const last = latestIncoming(thread)
  const name = last?.fromName.trim().split(/\s+/)[0]
  const person = name && !name.includes('@') ? ', ' + name : ''
  return ru
    ? 'Здравствуйте' +
        person +
        '!\n\nСпасибо за письмо. Я получил ваше сообщение по теме «' +
        thread.subject +
        '». Уточню детали и отвечу отдельно.'
    : 'Hello' +
        (person ? ' ' + name : '') +
        ',\n\nThanks for your message about “' +
        thread.subject +
        '”. I’ll review the details and get back to you.'
}
export function dayContext(data: Snapshot, day = today(), minute = nowMins()) {
  const a = agenda(data, day, minute)
  return {
    day,
    now: clock(minute),
    timed: a.remaining
      .slice(0, 30)
      .map((s) => [clock(s.start), clock(s.end), displayTitle(s.occ).slice(0, 160)]),
    allDay: a.allDay.slice(0, 20).map((o) => displayTitle(o).slice(0, 160)),
  }
}
export function threadContext(thread: MailThread) {
  const messages = conversationMessages(thread)
  return {
    subject: messages.length ? (messages[0].subject ?? thread.subject).slice(0, 300) : '',
    messages: messages.slice(-5).map((m) => ({
      author: m.outgoing ? 'Me' : m.fromName.slice(0, 80),
      message: m.body.replace(addresses, '[link]').slice(0, 1200),
    })),
  }
}
export function questionContext(data: Snapshot, question: string) {
  return /tomorrow|завтра/i.test(question) ? dayContext(data, sumDays(today(), 1), 0) : dayContext(data)
}
export function dayAnswer(data: Snapshot, question: string, ru: boolean) {
  const tomorrow = /tomorrow|завтра/i.test(question)
  const d = tomorrow ? sumDays(today(), 1) : today()
  const a = agenda(data, d, tomorrow ? 0 : nowMins())
  const settings = data.settings[0]
  if (/free|when can|available|свобод|окн|когда могу/i.test(question)) {
    const minimum = settings.minGap || 20
    const reservations = visibleBlocks(data, d, a.remaining)
    const slots = gaps(
      [...a.remaining, ...reservations].sort((a, b) => a.start - b.start),
      Math.max(a.minute, settings.workStart ?? 540),
      settings.workEnd ?? 1080,
      minimum,
    )
    return slots.length
      ? (ru
          ? 'Свободные интервалы в рабочее время от ' + minimum + ' мин'
          : 'Free time of at least ' + minimum + ' minutes during working hours') +
          '\n' +
          slots.join(', ')
      : ru
        ? 'В рабочее время нет свободного интервала от ' + minimum + ' мин.'
        : 'No free working interval of at least ' + minimum + ' minutes.'
  }
  const quoted = question
    .match(/["“«]([^"”»]{1,120})["”»]/)?.[1]
    ?.trim()
    .toLocaleLowerCase()
  if (quoted) {
    const active = new Set(data.lists.filter((l) => !l.hidden && !l.archived).map((l) => l.id))
    const matches = data.tasks.filter(
      (item) =>
        active.has(item.list) &&
        !item.done &&
        !item.abandoned &&
        displayTitle(item).toLocaleLowerCase().includes(quoted),
    )
    return (
      matches
        .slice(0, 12)
        .map(
          (item) =>
            displayTitle(item) +
            ' · ' +
            (item.date ?? (ru ? 'Без даты' : 'No date')) +
            (item.start !== null ? ' ' + clock(item.start) : ''),
        )
        .join('\n') || (ru ? 'Открытых дел с таким названием нет.' : 'No open items with that title.')
    )
  }
  const meetings = /meet|call|zoom|встреч|созвон|звонок/i.test(question)
  const items = a.remaining.filter((s) => !meetings || meetingFor(s.occ) || s.occ.kind === 'event')
  const list = items.map((s) => clock(s.start) + '–' + clock(s.end) + '  ' + displayTitle(s.occ))
  if (!meetings)
    list.push(
      ...a.allDay.map((o: Occurrence) => (ru ? 'Весь день' : 'All day') + '  ' + displayTitle(o)),
    )
  if (
    !meetings &&
    !tomorrow &&
    !/next|today|schedule|agenda|calendar|plan|day|сегодня|дальше|расписани|план|день|календар|задач|дела/i.test(
      question,
    )
  )
    return ru
      ? 'Могу показать планы, встречи и свободные интервалы на сегодня или завтра. Для поиска укажите часть названия в кавычках.'
      : 'I can show plans, meetings and free time today or tomorrow. Put part of a task title in quotes to look it up.'
  return (
    (tomorrow ? (ru ? 'Завтра' : 'Tomorrow') : ru ? 'Сегодня' : 'Today') +
    '\n' +
    (list.join('\n') ||
      (ru ? 'В календаре больше нет подходящих записей.' : 'No matching items left on the calendar.'))
  )
}
export function threadAnswer(thread: MailThread, question: string, ru: boolean) {
  const last = latestIncoming(thread)
  if (!last)
    return ru ? 'В этой цепочке пока нет входящих сообщений.' : 'No incoming messages in this thread.'
  if (/draft|write a reply|черновик|напиши ответ/i.test(question)) return suggestion(thread, ru)
  if (/who sent|sender|отправител|кто прислал|от кого/i.test(question))
    return last.fromName + ' <' + last.from + '>'
  if (/deadline|due date|when|срок|когда|дедлайн/i.test(question)) {
    const dates = last.body
      .split(/[.!?\n]+/)
      .filter((s) =>
        /\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|by|before|until)\b|сегодня|завтра|понедельник|вторник|сред[уы]|четверг|пятниц|суббот|воскресень|\d{1,2}[:/.]\d{2}/i.test(
          s,
        ),
      )
      .slice(0, 3)
    return dates.length
      ? dates.join('\n').replace(addresses, '…').slice(0, 700)
      : ru
        ? 'Не нашёл явного срока в последнем письме.'
        : 'I could not find a clear deadline in the latest message.'
  }
  const items = last.body
    .split(/\n/)
    .map((x) => x.trim())
    .filter((x) => x && (/^[•*-] |^\d+\. /.test(x) || request.test(x)))
    .slice(0, 6)
  const summary = items.length
    ? items.join('\n').replace(addresses, '…').slice(0, 920)
    : excerpt(last.body)
  return (ru ? 'Из письма от ' : 'From ') + last.fromName + '\n' + summary
}
