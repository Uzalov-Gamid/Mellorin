import { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, Image as Photo, Text } from 'lucide-react'
import type { MailMessage } from './mail'
import { buildMailDocument, mailUrl, type MailAssets } from './mailDocument'
import { letterLinks } from './mailLinks'
import { native } from './storage'
import { useText } from './ui'
import './mailContent.css'

type LinkAction = (url: string) => void
function PlainText({ body, visit }: { body: string; visit: LinkAction }) {
  const { t } = useText()
  if (!body) return <>{t('No text in this message.', 'Письмо без текста.')}</>
  let count = 0
  return (
    <>
      {body
        .replace(/\r\n/g, '\n')
        .replace(/\n{4,}/g, '\n\n')
        .split(/(https:\/\/[^\s<>"]+)/gi)
        .map((part, i) => {
          if (i % 2 === 0 || count >= 160) return part
          const text = part.replace(/[.,!?;)\]]+$/, '')
          const url = mailUrl(text)
          if (!url) return part
          count++
          const host = new URL(url).hostname
          return (
            <span key={i}>
              <button
                type="button"
                className="mail-text-link"
                aria-description={host}
                onClick={() => visit(url)}
              >
                {text.length > 76 ? host : text}
                <ArrowUpRight size={12} />
              </button>
              {part.slice(text.length)}
            </span>
          )
        })}
    </>
  )
}

// Never fetch during parsing, preloading or when a conversation is collapsed.
// Share a single request for repeated logos / desktop and mobile alternatives.
async function showPictures(assets: MailAssets, live: () => boolean) {
  const queue = Array.from(assets)
  let size = 0
  async function next() {
    while (live() && queue.length && size < 28 * 1024 * 1024) {
      const [url, setters] = queue.shift()!
      try {
        const data = await invoke<string>('mail_fetch_image', { url })
        if (!live() || !/^data:image\/(?:gif|png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data))
          continue
        size += data.length
        if (size > 28 * 1024 * 1024) break
        for (const commit of setters) commit(data)
      } catch {
        /* Keep alt text if a remote asset cannot be decoded. */
      }
    }
  }
  await Promise.all([next(), next(), next()])
}

// Measure the content, never the frame viewport, so that a responsive
// newsletter can shrink again on resize and the reader has one scrollbar.
function fitFrame(
  frame: HTMLIFrameElement,
  content: HTMLElement,
  links: Map<HTMLElement, string>,
  visit: LinkAction,
) {
  frame.style.width = '100%'
  frame.style.height = '1px'
  frame.style.transform = ''
  const controls = letterLinks(frame, links, visit)
  const holder = frame.parentElement!
  const doc = content.ownerDocument
  const body = doc.body
  let raf = 0
  const resize = () => {
    const available = holder.clientWidth
    if (!available) return
    // WebKit can report the previous viewport width for one paint on
    // resize. Only scale a document for actual overflow within that viewport.
    const overflow =
      body.scrollWidth > doc.documentElement.clientWidth + 1 ||
      (frame.style.width !== '100%' && frame.clientWidth > available)
    const width = overflow ? Math.max(available, Math.min(1600, body.scrollWidth)) : available
    const scale = available / width
    // In a blank WebKit frame, body.scrollHeight can report the viewport.
    // Feeding it back into the frame made the message grow on every paint.
    const height = Math.max(
      24,
      Math.ceil(
        content.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(body).paddingBottom) || 0),
      ),
    )
    const bounded = Math.min(height, 55000)
    frame.style.height = bounded + 'px'
    frame.style.transform = scale === 1 ? '' : 'scale(' + scale + ')'
    frame.style.width = width > available ? width + 'px' : '100%'
    holder.style.height = Math.ceil(bounded * scale) + 'px'
    doc.documentElement.style.overflowY = height > bounded ? 'auto' : 'hidden'
    controls.place(scale)
  }
  const schedule = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(resize)
  }
  let last = holder.clientWidth
  const watch = new ResizeObserver((entries) => {
    if (last !== holder.clientWidth) {
      last = holder.clientWidth
      frame.style.width = '100%'
    } else if (!entries.some((entry) => entry.target === content)) return
    schedule()
  })
  watch.observe(holder)
  watch.observe(content)

  resize()
  return () => {
    watch.disconnect()
    cancelAnimationFrame(raf)
    controls.remove()
  }
}

export function MailContent({ message, demo }: { message: MailMessage; demo: boolean }) {
  const { ru, t } = useText()
  const ref = useRef<HTMLIFrameElement>(null)
  const [textOnly, setText] = useState(false)
  const [failed, setFailure] = useState<Pick<MailMessage, 'html' | 'inlineImages'>>()
  const failure =
    !!failed && failed.html === message.html && failed.inlineImages === message.inlineImages
  const [linkError, setLinkError] = useState(false)
  const pending = useRef(false)
  const formatted = !!message.html && !failure
  const rich = formatted && !textOnly
  const { html, inlineImages } = message
  const visit = async (url: string) => {
    if (pending.current || demo || !mailUrl(url)) return
    pending.current = true
    setLinkError(false)
    try {
      if (native) await invoke('mail_open_link', { url, ru })
      else if (
        window.confirm(
          new URL(url).hostname +
            '\n\n' +
            t('Open this link in a new tab?', 'Открыть ссылку в новой вкладке?'),
        )
      )
        window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      setLinkError(true)
    } finally {
      pending.current = false
    }
  }
  const link = useRef(visit)
  link.current = visit
  useLayoutEffect(() => {
    const frame = ref.current
    if (!frame || !formatted) return
    try {
      const doc = frame.contentDocument
      if (!doc?.body) throw Error('mail-format')
      const { remote: resources, links, content } = buildMailDocument(doc, { html, inlineImages })
      const disconnect = fitFrame(frame, content, links, (url) => void link.current(url))
      let active = true
      // Only a mounted, expanded desktop letter can request remote pictures.
      // Defer a turn so double mounts and immediate switches do not ping the sender.
      const load = requestAnimationFrame(() => {
        if (native && !demo && resources.size && frame.isConnected && frame.getClientRects().length)
          void showPictures(resources, () => active)
      })
      return () => {
        active = false
        cancelAnimationFrame(load)
        disconnect()
      }
    } catch {
      setFailure({ html, inlineImages })
    }
  }, [html, inlineImages, formatted, demo])
  return (
    <div className="mail-content">
      {formatted && message.body && (
        <div className="mail-format">
          <button type="button" onClick={() => setText((v) => !v)}>
            {rich ? <Text /> : <Photo />}
            {rich ? t('Plain text', 'Только текст') : t('Original layout', 'Оформление письма')}
          </button>
        </div>
      )}
      {linkError && (
        <span role="alert" className="mail-local-status">
          {t('Could not open this link.', 'Не удалось открыть ссылку.')}
        </span>
      )}
      {formatted && (
        <div className="mail-frame" hidden={textOnly}>
          <iframe
            ref={ref}
            aria-label={t('Formatted email', 'Письмо с оформлением')}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
          />
        </div>
      )}
      {!rich && (
        <div className="mail-body" dir="auto">
          <PlainText body={message.body} visit={visit} />
        </div>
      )}
    </div>
  )
}
