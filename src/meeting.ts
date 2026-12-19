import type { Fields } from './model'

export type MeetingLink = {
  provider: 'Google Meet' | 'Zoom' | 'Microsoft Teams'
  url: string
  host: string
}

// Keep this narrow, in step with src-tauri/src/meeting.rs. Inspect the literal
// authority too: URL parsers normalize userinfo, explicit ports and dot segments.
export function meetingLink(raw: string): MeetingLink | undefined {
  if (
    raw.length > 4096 ||
    raw.endsWith('?') ||
    !/^https:\/\/[a-z0-9.-]+\/[a-z0-9._~:@%/?&=+,-]+$/i.test(raw)
  )
    return
  try {
    const url = new URL(raw)
    if (url.pathname + url.search !== raw.slice(raw.indexOf('/', 8))) return
    const host = url.hostname
    const path = url.pathname.replace(/\/$/, '')
    const decoded = decodeURIComponent(path + url.search)
    if (/[^\x20-\x7e]|\\/.test(decoded) || decoded.includes('//') || /%2f/i.test(path)) return
    const link = { url: url.href, host }
    if (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(path))
      return { ...link, provider: 'Google Meet' }
    if (
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?zoom\.us$/.test(host) &&
      /^\/(?:[jw]\/\d{9,11}|my\/[a-zA-Z][a-zA-Z0-9.]{4,39})$/.test(path)
    )
      return { ...link, provider: 'Zoom' }
    if (
      ((host === 'teams.microsoft.com' || host === 'teams.live.com') &&
        /^\/meet\/\d{8,20}$/.test(path)) ||
      (host === 'teams.microsoft.com' &&
        /^\/l\/meetup-join\/19:[a-zA-Z0-9_=-]+@thread\.(?:v2|tacv2)\/\d{1,20}$/.test(
          decodeURIComponent(path),
        ))
    )
      return { ...link, provider: 'Microsoft Teams' }
  } catch {
    // Pasted text may still be incomplete.
  }
}

// Recognition and display use the same validated ranges. Never hide an
// unrelated URL or an address embedded in another site's query.
function scan(text: string, links: Map<string, MeetingLink>, preview: boolean) {
  let caption = ''
  let cursor = 0
  for (const match of text.matchAll(/(?:^|[\s(<["'«“])(https:\/\/[^\s<>"'«»“”()[\]]+)/gi)) {
    if (match[1].length > 4096) continue
    const link = meetingLink(match[1].replace(/[.,;:!?]+$/, ''))
    if (!link) continue
    links.set(link.url, link)
    if (preview) {
      const end = match.index + match[0].length
      caption += text.slice(cursor, end - match[1].length)
      cursor = end
    }
  }
  if (!cursor) return text
  return (caption + text.slice(cursor))
    .replace(/\[([^\[\]\r\n]+)\]\(\)/g, '$1')
    .replace(/(?:\(\)|<>|\[\]|«»|“”|""|'')/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *[\r\n]+ */g, '\n')
    .trim()
}

export function meetingLinks(text: string) {
  const links = new Map<string, MeetingLink>()
  scan(text, links, false)
  return links
}

export function meetingFor(fields: Pick<Fields, 'title' | 'notes' | 'kind'>, previewNotes = false) {
  if (fields.kind === 'note' || (!/https:\/\//i.test(fields.title) && !/https:\/\//i.test(fields.notes)))
    return
  const found = new Map<string, MeetingLink>()
  const title = scan(fields.title, found, true)
  const notes = scan(fields.notes, found, previewNotes)
  if (!found.size) return
  const links = [...found.values()]
  return { title: title || links[0].provider, links, preview: previewNotes ? notes : undefined }
}

export function demoMeeting(link: MeetingLink) {
  const url = new URL(link.url)
  return url.hostname === 'meet.google.com' && /^\/aaa-aaaa-aaa\/?$/i.test(url.pathname)
}
