export type ProviderLink = {
  provider:
    | 'Google Meet'
    | 'Zoom'
    | 'Microsoft Teams'
    | 'МТС Линк'
    | 'Яндекс Телемост'
    | 'СалютДжаз'
    | 'Webex'
    | 'Jitsi Meet'
    | 'LiveDigital'
  url: string
  host: string
}

function webexRoom(path: string, search: string) {
  const personal = /^\/meet\/([a-zA-Z0-9._-]{1,64})$/.exec(path)
  if (personal) return !search && /[a-zA-Z]/.test(personal[1])
  // The site name in a scheduled invitation need not match its DNS label.
  return /^\/[a-zA-Z0-9_-]{1,63}\/j\.php$/.test(path) && /^\?MTID=m?[0-9a-f]{32}$/i.test(search)
}

function jitsiRoom(path: string) {
  // Public Jitsi has no /join prefix. Recognize compound names and room
  // codes, leaving plain words, service endpoints and static assets alone.
  return (
    /^\/[a-zA-Z0-9][a-zA-Z0-9_-]{4,126}[a-zA-Z0-9]$/.test(path) &&
    /[a-zA-Z]/.test(path) &&
    /[0-9_-]|[a-z][A-Z]/.test(path) &&
    !/^\/(?:http-bind|xmpp-websocket|colibri-ws|conference-request)$/i.test(path)
  )
}

// Keep this narrow, in step with src-tauri/src/meeting.rs. Inspect the literal
// authority too: URL parsers normalize userinfo, explicit ports and dot segments.
export function meetingLink(raw: string): ProviderLink | undefined {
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
    if (
      host === 'my.mts-link.ru' &&
      /^\/j\/(?:\d{7,11}|[a-zA-Z][a-zA-Z0-9_-]{0,62})\/\d{7,11}(?:\/session\/\d{7,11}|\/[a-fA-F0-9]{33})?$/.test(
        path,
      )
    )
      return { ...link, provider: 'МТС Линк' }
    if (/^telemost\.yandex\.(?:ru|com|by|kz)$/.test(host) && /^\/j\/\d{10}(?:\d{4})?$/.test(path))
      return { ...link, provider: 'Яндекс Телемост' }
    if (
      (((host === 'salutejazz.ru' || host === 'jazz.sber.ru') &&
        /^\/(?:calls\/)?[a-zA-Z0-9]{6}$/.test(path)) ||
        (host === 'jazz.sberbank.ru' && /^\/tool-[a-zA-Z0-9]{6}$/.test(path))) &&
      /^\?psw=[a-zA-Z0-9_-]{1,256}={0,2}$/.test(url.search)
    )
      return { ...link, provider: 'СалютДжаз' }
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.webex\.com$/.test(host) && webexRoom(path, url.search))
      return { ...link, provider: 'Webex' }
    if (host === 'edu.livedigital.space' && !url.search && /^\/room\/[a-zA-Z0-9_-]{10}$/.test(path))
      return { ...link, provider: 'LiveDigital' }
    if (host === 'meet.jit.si' && !url.search && jitsiRoom(path))
      return { ...link, provider: 'Jitsi Meet' }
  } catch {
    // Pasted text may still be incomplete.
  }
}
