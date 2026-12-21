import type { DefaultTreeAdapterTypes } from 'parse5'
import type { Attachment } from 'postal-mime'
import type { MailMessage, MailPresentation, MailThread } from './mail'

// Keep the same bounds for desktop MIME, Graph and imported .eml. Never cut
// HTML in the middle of a tag. Oversized messages still have their text body.
const htmlLimit = 512 * 1024
const inlineLimit = 768 * 1024
const encoder = new TextEncoder()

function imageSize(src: string) {
  if (src.length > (inlineLimit / 3) * 4 + 32) return 0
  const match = /^data:image\/(gif|png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src)
  if (!match) return 0
  const [, format, base64] = match
  if (base64.length % 4) return 0
  const magic = atob(base64.slice(0, 16))
  const valid =
    (format === 'gif' && /^GIF8[79]a/.test(magic)) ||
    (format === 'jpeg' && magic.startsWith('\xff\xd8\xff')) ||
    (format === 'png' && magic.startsWith('\x89PNG\r\n\x1a\n')) ||
    (format === 'webp' && magic.startsWith('RIFF') && magic.slice(8) === 'WEBP')
  if (!valid) return 0
  return (base64.length / 4) * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
}

export function presentation(
  html?: string,
  images?: Iterable<{ cid: string; src: string }>,
): MailPresentation {
  if (typeof html !== 'string' || html.length > htmlLimit || encoder.encode(html).length > htmlLimit)
    return {}
  html = html.replaceAll('\0', '')
  if (!html.trim()) return {}
  let remaining = inlineLimit
  const inlineImages = []
  const seen = new Set<string>()
  for (const image of images ?? []) {
    if (typeof image?.cid !== 'string' || typeof image.src !== 'string') continue
    const cid = image.cid.trim().replace(/^<([^<>]+)>$/, '$1')
    if (!/^[!-~]{1,255}$/.test(cid) || /[<>]/.test(cid) || seen.has(cid)) continue
    const size = imageSize(image.src)
    if (!size || size > remaining) continue
    inlineImages.push({ cid, src: image.src })
    seen.add(cid)
    remaining -= size
    if (!remaining || inlineImages.length === 32) break
  }
  return inlineImages.length ? { html, inlineImages } : { html }
}

export function* emlImages(attachments: Attachment[]) {
  for (const part of attachments) {
    if (
      !part.contentId ||
      part.disposition === 'attachment' ||
      !/^image\/(gif|a?png|jpe?g|webp)$/.test(part.mimeType) ||
      typeof part.content !== 'string' ||
      part.encoding !== 'base64'
    )
      continue
    const mime = part.mimeType.replace('/apng', '/png').replace('/jpg', '/jpeg')
    yield { cid: part.contentId, src: 'data:' + mime + ';base64,' + part.content }
  }
}

// An HTML-only file needs a plain alternative even when formatted display
// is unavailable. Parse as data (no DOM, script, downloads or link targets).
export async function plainEmlText(html: string) {
  const { parse } = await import('parse5')
  const nodes: (DefaultTreeAdapterTypes.Node | '\n')[] = [parse(html.slice(0, htmlLimit))]
  const chunks: string[] = []
  while (nodes.length) {
    const node = nodes.pop()!
    if (node === '\n') {
      chunks.push(node)
      continue
    }
    if ('value' in node) {
      chunks.push(node.value.replace(/\s+/gu, ' '))
      continue
    }
    if (!('childNodes' in node)) continue
    if ('tagName' in node) {
      if (
        /^(head|script|style|template|noscript|svg|math|iframe|object)$/.test(node.tagName) ||
        node.attrs.some(
          (a) =>
            a.name === 'hidden' ||
            (a.name === 'aria-hidden' && a.value === 'true') ||
            (a.name === 'style' &&
              /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(a.value)),
        )
      )
        continue
      if (/^(br|p|div|li|tr|h[1-6]|blockquote|section|article)$/.test(node.tagName)) {
        chunks.push('\n')
        nodes.push('\n')
      } else if (node.tagName === 'td' || node.tagName === 'th') chunks.push(' ')
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) nodes.push(node.childNodes[i])
  }
  return chunks
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

// Mail threads are already sorted by recent activity. Keep text, links,
// drafts and local flags for every message, even when display data ages out.
function imageBytes(item: MailPresentation) {
  return item.inlineImages?.reduce((n, image) => n + image.cid.length + image.src.length, 0) ?? 0
}

export function limitPresentations(
  threads: MailThread[],
  budget = 16 * 1024 * 1024,
  opened?: MailMessage,
): MailThread[] {
  // An old letter explicitly opened by the reader takes precedence over newer mail.
  if (opened?.html) budget -= encoder.encode(opened.html).length + imageBytes(opened)
  return threads.map((thread) => {
    let changed = false
    const messages = [...thread.messages]
    for (let i = messages.length - 1; i >= 0; i--) {
      const item = messages[i]
      if (!item.html || item === opened) continue
      const htmlBytes = encoder.encode(item.html).length
      const total = htmlBytes + imageBytes(item)
      if (total <= budget) {
        budget -= total
        continue
      }
      changed = true
      const { html, inlineImages: _, ...plain } = item
      if (item.remoteFolder) plain.previewOnly = true
      if (htmlBytes <= budget) {
        messages[i] = { ...plain, html }
        budget -= htmlBytes
      } else {
        messages[i] = plain
      }
    }
    return changed ? { ...thread, messages } : thread
  })
}
