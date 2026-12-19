import { meetingLink } from './meetingProviders'

// An ordinary URL in a title, description or ICS URL is not permission to
// join it. Only an explicit meeting field can opt into this second path.
// Keep validation in sync with src-tauri/src/custom_meeting.rs.
export function customMeeting(raw: string) {
  if (
    !raw ||
    raw.length > 4096 ||
    !/^https:\/\/[a-z0-9.-]+\/[a-z0-9._~:@%/?&=+,;#!$*-]+$/i.test(raw) ||
    /[\r\n]/.test(raw)
  )
    return
  try {
    const url = new URL(raw)
    const host = url.hostname
    const rest = raw.slice(raw.indexOf('/', 8))
    // Reject parser repairs (e.g. decimal/short IPs and collapsed dot segments).
    if (
      host.length > 253 ||
      raw.slice(8, raw.indexOf('/', 8)).toLowerCase() !== host ||
      url.href !== 'https://' + host + rest ||
      !host.includes('.') ||
      !host.split('.').every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
      !/\.[a-z]{2,63}$/.test(host) ||
      /\.(?:local|localhost|internal|onion|invalid|lan|home|arpa)$/.test(host) ||
      host === 'meet.google.com' ||
      /%2f/i.test(url.pathname)
    )
      return
    const decoded = decodeURIComponent(rest)
    if (
      decoded.includes('//') ||
      /[\p{Cc}\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\\]/u.test(decoded) ||
      (url.pathname === '/' && url.search.length < 2 && url.hash.length < 2)
    )
      return
    return { provider: 'Custom' as const, host, url: url.href }
  } catch {
    return
  }
}

export function explicitMeeting(raw: string) {
  return meetingLink(raw) ?? customMeeting(raw)
}

export function validMeetingUrl(raw: string) {
  return !!explicitMeeting(raw)
}
