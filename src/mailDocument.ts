import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { messageStyles } from './mailPresentation'
import type { MailPresentation } from './mail'

// Build a new document using a small HTML vocabulary. Never feed untrusted
// markup to innerHTML, srcdoc or DOMParser (including during preparation).
const keep = new Set(
  'a abbr address article b bdi bdo big blockquote br caption center cite code col colgroup dd del div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nobr ol p picture pre q s samp section small span strike strong sub sup table tbody td tfoot th thead tr tt u ul var wbr'.split(
    ' ',
  ),
)
const drop = new Set(
  'applet audio base button canvas embed frame frameset iframe input link math meta noscript object option script select source svg template textarea title track video xml'.split(
    ' ',
  ),
)
const attrNames = new Set(
  'align bgcolor border cellpadding cellspacing color colspan dir face height lang nowrap rowspan size start valign width'.split(
    ' ',
  ),
)
const raster = /^data:image\/(?:gif|png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i
export function mailUrl(s: string) {
  if (!s || s.length > 8192 || !/^(?:https:)?\/\//i.test(s) || /[\s\\\u0000-\u001f]/.test(s)) return
  try {
    const url = new URL(s.startsWith('//') ? 'https:' + s : s)
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      !url.hostname.includes('.') ||
      /^[\d.]+$|\.(?:internal|localhost|local|home|lan|arpa|onion)\.?$/i.test(url.hostname)
    )
      return
    return url.href
  } catch {
    return
  }
}
const commonCSS =
  'html{color-scheme:light;overflow:hidden}body{display:flow-root;margin:0;padding:0;background:#fff;color:#202124;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;word-break:normal;overflow-wrap:anywhere;-webkit-text-size-adjust:100%;-webkit-user-select:text}table,img,pre{max-width:100%}img{height:auto;vertical-align:middle}img:not([src]){font-size:13px;line-height:1.35}pre{white-space:pre-wrap}:where(a[data-letter-link]){color:#245ec0;text-decoration:underline;cursor:pointer}blockquote{margin-inline:0;padding-left:1em;border-left:2px solid #dadce0}'

export type MailAssets = Map<string, ((src: string) => void)[]>
export function buildMailDocument(doc: Document, mail: MailPresentation) {
  if (!mail.html || mail.html.length > 524288) throw Error('mail-format')
  const tree = parse(mail.html)
  doc.head.replaceChildren()
  doc.body.replaceChildren()
  for (const element of [doc.documentElement, doc.body])
    for (const a of element.getAttributeNames()) element.removeAttribute(a)
  const policy = doc.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content =
    "default-src 'none'; script-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'"
  const style = doc.createElement('style')
  style.textContent = commonCSS
  doc.head.append(policy, style)
  const styles = messageStyles(doc)
  const embedded = new Map(
    (mail.inlineImages ?? []).slice(0, 32).map(({ cid, src }) => [cid.toLowerCase(), src]),
  )
  const remote: MailAssets = new Map()
  const links = new Map<HTMLElement, string>()
  let count = 0,
    images = 0
  function asset(input: string, set: (src: string) => void) {
    if (!input || ++images > 140) return
    let value = input.trim()
    if (/^cid:/i.test(value)) {
      let key = value.slice(4)
      try {
        key = decodeURIComponent(key)
      } catch {
        return
      }
      value = embedded.get(key.replace(/^<|>$/g, '').toLowerCase()) ?? ''
    }
    if (value.length <= 1126400 && raster.test(value)) {
      set(value)
      return
    }
    const url = mailUrl(value)
    if (!url) return
    const list = remote.get(url)
    if (list) list.push(set)
    else if (remote.size < 48) remote.set(url, [set])
  }
  function visitNode(node: Tree.ChildNode, parent: HTMLElement, depth: number) {
    if (++count > 18000 || depth > 90) throw Error('mail-complex')
    if ('value' in node) {
      parent.append(node.value)
      return
    }
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return
    const tag = node.tagName
    if (drop.has(tag)) return
    if (tag === 'style') {
      styles.css(node.childNodes.map((n) => ('value' in n ? n.value : '')).join(''))
      return
    }
    if (tag === 'head') {
      for (const child of node.childNodes)
        if ('tagName' in child && child.tagName === 'style') visitNode(child, parent, depth + 1)
      return
    }
    if (tag === 'html' || (!keep.has(tag) && tag !== 'body')) {
      for (const child of node.childNodes) visitNode(child, parent, depth + 1)
      return
    }
    const el = tag === 'body' ? doc.body : doc.createElement(tag)
    const attrs = new Map(node.attrs.slice(0, 60).map((a) => [a.name, a.value.trim()]))
    for (const [name, value] of attrs) {
      if (name === 'height' && value.includes('%')) continue
      if (attrNames.has(name) && value.length <= 180 && /^[\w\s+,%#()."'_-]*$/.test(value))
        el.setAttribute(name, value)
    }
    el.className = (attrs.get('class') ?? '').slice(0, 600)
    if (attrs.has('hidden')) el.hidden = true
    const bg = (v: string) =>
      asset(v, (src) => {
        el.style.backgroundImage = 'url("' + src + '")'
      })
    if (attrs.has('style')) styles.inline(el, attrs.get('style')!, bg)
    if (tag === 'body') {
      // Inline !important on a newsletter must not tie its content to the
      // parent's frame size. Contain floats and collapsing margins as well.
      for (const [name, value] of Object.entries({
        height: 'auto',
        'min-height': '0',
        'max-height': 'none',
        display: 'flow-root',
        margin: '0',
        'box-sizing': 'border-box',
        'max-width': '100%',
      }))
        el.style.setProperty(name, value, 'important')
    }
    // A numeric width attribute also acts as a minimum intrinsic width
    // for some WebKit table layouts. Clamp that hint before measuring, so
    // mobile media rules can apply without zooming a desktop layout.
    const widthHint = attrs.get('width')
    if (
      (tag === 'img' || tag === 'table') &&
      widthHint &&
      /^\d{1,4}(?:px)?$/i.test(widthHint) &&
      !el.style.width
    ) {
      el.style.width = 'min(' + parseInt(widthHint, 10) + 'px, 100vw)'
    }
    if (tag === 'img') {
      const small = (v: string | undefined) => !!v && /^(?:0|1|2)(?:px)?$/i.test(v)
      if (
        small(attrs.get('width')) ||
        small(attrs.get('height')) ||
        small(el.style.width) ||
        small(el.style.height) ||
        el.hidden ||
        el.style.display === 'none'
      )
        return
      const img = el as HTMLImageElement
      img.alt = (attrs.get('alt') || '').slice(0, 512)
      img.referrerPolicy = 'no-referrer'
      img.draggable = false
      const source =
        attrs.get('src') || attrs.get('data-src') || attrs.get('srcset')?.split(/[\s,]/)[0] || ''
      asset(source, (src) => {
        img.src = src
      })
    }
    if (tag === 'a') {
      const url = mailUrl(attrs.get('href') || '')
      if (url && links.size < 240) {
        el.setAttribute('data-letter-link', '')
        links.set(el, url)
      }
    }
    if (attrs.has('background')) bg(attrs.get('background')!)
    if (el !== doc.body) parent.append(el)
    for (const child of node.childNodes) visitNode(child, el, depth + 1)
  }
  for (const node of tree.childNodes) visitNode(node, doc.body, 0)
  const limits = doc.createElement('style')
  limits.textContent =
    'html,body{height:auto!important;min-height:0!important;max-height:none!important}body{overflow:visible!important}img{max-width:min(100%,100vw)!important}a[data-letter-link]{cursor:pointer!important}@media(max-width:640px){table{max-width:min(100%,100vw)!important;min-width:0!important}img{height:auto!important}td,th{overflow-wrap:anywhere}}@media(prefers-reduced-motion:reduce){*{animation:none!important}}'
  doc.head.append(limits)
  if (!doc.body.textContent?.trim() && !doc.body.querySelector('img') && !remote.size)
    throw Error('mail-empty')
  // The body of a compatibility-mode about:blank frame may be at least
  // as tall as the previous viewport. Measure an ordinary flow box instead.
  const content = doc.createElement('mail-surface')
  content.style.cssText =
    'display:flow-root!important;box-sizing:border-box!important;margin:0!important;padding:0!important;border:none!important;height:auto!important;min-height:0!important;max-height:none!important;width:auto!important;overflow:visible!important'
  content.append(...Array.from(doc.body.childNodes))
  doc.body.append(content)
  return { remote, links, content }
}
