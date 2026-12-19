import type { Fields } from './model'
import { meetingLink, type ProviderLink } from './meetingProviders'
import { customMeeting, explicitMeeting } from './customMeeting'

export { meetingLink } from './meetingProviders'
export type MeetingLink = ProviderLink | NonNullable<ReturnType<typeof customMeeting>>
type Entry = Pick<Fields, 'title' | 'notes' | 'kind' | 'meetingUrl'>

export function meetingName(link: MeetingLink, ru: boolean) {
  if (link.provider === 'Custom') return link.host
  if (!ru) {
    if (link.provider === 'МТС Линк') return 'MTS Link'
    if (link.provider === 'Яндекс Телемост') return 'Yandex Telemost'
    if (link.provider === 'СалютДжаз') return 'SaluteJazz'
  }
  return link.provider
}

// Recognition and preview share boundaries. A link buried in the query of
// another site must not become an action or disappear from the description.
const addresses =
  /(?:^|[\s(<["'«“])(?:(?:[\p{Script=Cyrillic}]{2,40}|link|meeting|invite|join|url)[:：])?(https:\/\/[^\s<>"'«»“”()[\]]+)/giu

function* candidates(text: string) {
  for (const match of text.matchAll(addresses)) {
    const literal = match[1]
    if (literal.length > 4096) continue
    const end = match.index + match[0].length
    yield { raw: literal.replace(/[.,;:!?]+$/, ''), literal, start: end - literal.length, end }
  }
}

// Paths and access codes can differ only by case. Match a parsed invitation
// instead of selecting the first substring that looks like it.
export function meetingRange(text: string, url: string) {
  for (const { raw, start } of candidates(text)) {
    if (meetingLink(raw)?.url === url) return [start, start + raw.length] as const
  }
}

function scan(text: string, links: Map<string, MeetingLink>, preview: boolean, explicit?: MeetingLink) {
  let caption = ''
  let cursor = 0
  for (const { raw, literal, start, end } of candidates(text)) {
    let link: MeetingLink | undefined = meetingLink(raw)
    if (!link && explicit?.provider === 'Custom') {
      // Preview only the exact address that was explicitly attached.
      if (customMeeting(literal)?.url === explicit.url || customMeeting(raw)?.url === explicit.url)
        link = explicit
    }
    if (!link) continue
    links.set(link.url, link)
    if (preview) {
      caption += text.slice(cursor, start)
      cursor = end
    }
  }
  if (!cursor) return text
  return (caption + text.slice(cursor))
    .replace(/\[([^\[\]\r\n]+)\]\(\)/g, '$1')
    .replace(/(?:\(\)|<>|\[\]|«»|“”|""|'')/g, '')
    .replace(
      /^[ \t]*(?:ссылка(?: на встречу)?|подключиться|войти|meeting link|link|join|url)[:：][ \t]*$/gim,
      '',
    )
    .replace(/[ \t]+/g, ' ')
    .replace(/ *[\r\n]+ */g, '\n')
    .trim()
}

export function meetingLinks(text: string) {
  const links = new Map<string, MeetingLink>()
  scan(text, links, false)
  return links
}

export function meetingFor(fields: Entry, previewNotes = false, ru = true) {
  if (
    fields.kind === 'note' ||
    (!fields.meetingUrl && !/https:\/\//i.test(fields.title) && !/https:\/\//i.test(fields.notes))
  )
    return
  const found = new Map<string, MeetingLink>()
  const explicit = fields.meetingUrl ? explicitMeeting(fields.meetingUrl.trim()) : undefined
  if (explicit) found.set(explicit.url, explicit)
  const title = scan(fields.title, found, true, explicit)
  const notes = scan(fields.notes, found, previewNotes, explicit)
  if (!found.size) return
  const links = [...found.values()]
  return {
    title: title || meetingName(links[0], ru),
    links,
    preview: previewNotes ? notes : undefined,
  }
}

// Suggestions are opt-in. The editor offers one unambiguous HTTPS address
// only after the user asks to add a meeting. It never follows the address.
export function suggestedMeeting(fields: Entry) {
  if (fields.kind === 'note' || fields.meetingUrl) return
  const options = new Set<string>()
  for (const text of [fields.notes, fields.title]) {
    for (const { raw: value } of candidates(text)) {
      if (!meetingLink(value) && customMeeting(value)) options.add(value)
      if (options.size > 1) return
    }
  }
  return options.values().next().value
}

export function demoMeeting(link: MeetingLink) {
  const url = new URL(link.url)
  return (
    (url.hostname === 'meet.google.com' && /^\/aaa-aaaa-aaa\/?$/i.test(url.pathname)) ||
    (url.hostname === 'my.mts-link.ru' && /^\/j\/MellorinExample\/00000000000\/?$/i.test(url.pathname))
  )
}

export function displayTitle(fields: Entry) {
  return meetingFor(fields)?.title ?? fields.title
}
