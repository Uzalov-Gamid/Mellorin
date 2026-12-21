import type { MailData, MailThread } from './mail'
import { inboxConversation, needsReview } from './briefModel'

// Suggestions use only the last received text locally, with no external model.
// Retain the actual quote. Never infer a precise deadline from words like Friday.
export function requestsFor(thread: MailThread) {
  const message = inboxConversation(thread)?.messages.at(-1)
  if (!message) return []
  const requests: { id: string; quote: string; reply: boolean; time?: string; dismissed: boolean }[] = []
  const seen = new Set<string>()
  const lines = message.body.slice(0, 4000).split(/\r?\n/)
  for (const line of lines) {
    if (/^(on .+ wrote:|from:|от:|--\s*$|-----)/iu.test(line.trim())) break
    if (/^\s*>/.test(line)) continue
    for (const text of line.replace(/([?!.])\s+/gu, '$1\n').split('\n')) {
      const quote = text.trim()
      if (
        !quote ||
        seen.has(quote) ||
        !/(\?|\b(?:confirm|please|can you|could you|would you|deadline|before|by friday|urgent)\b|пожалуйста|прошу|можешь|можете|проверь|пришли|пришлите|подтверд|срочн|дедлайн|приглашен)/iu.test(
          quote,
        )
      )
        continue
      seen.add(quote)
      const id = JSON.stringify([message.id, requests.length])
      const reply =
        /\b(?:confirm|reply|respond|let me know|acknowledge)\b|подтверд|ответь|ответьте/iu.test(quote)
      const time = quote.match(
        /\b(?:by|before|until)\s+(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|noon)\b|(?:к|до|в)\s+(?:пятниц[ыеу]|сред[ыеу]|четверг[ау]?|вторник[ау]?|понедельник[ау]?|завтра)/iu,
      )?.[0]
      requests.push({
        id,
        quote,
        reply,
        time,
        dismissed: thread.dismissedRequestIds?.includes(id) ?? false,
      })
    }
  }
  return requests.sort((a, b) => Number(b.reply) - Number(a.reply))
}

export function reviewInbox(mail: MailData, accountId: string) {
  const accounts = mail.accounts.filter(
    (a) => mail.settings.briefAccountIds.includes(a.id) && (!accountId || a.id === accountId),
  )
  const counts = new Map(accounts.map((a) => [a.id, 0]))
  for (const thread of mail.threads) {
    if (!counts.has(thread.accountId) || !inboxConversation(thread)) continue
    counts.set(thread.accountId, counts.get(thread.accountId)! + 1)
  }
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0)
  const attention = needsReview(mail)
    .filter((thread) => counts.has(thread.accountId))
    .flatMap((thread) => {
      const found = requestsFor(thread)
      const requests = found.filter((r) => !r.dismissed)
      return found.length && !requests.length && !thread.draft ? [] : [{ thread, requests }]
    })
  return { accounts, counts, total, attention }
}
