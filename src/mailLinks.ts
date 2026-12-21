// WebKit does not dispatch JS listeners inside a script-disabled sandbox.
// Keep interaction in the reader, with a transparent hit area for each
// rendered line. The letter itself has neither navigation nor script access.
export function letterLinks(
  frame: HTMLIFrameElement,
  links: Map<HTMLElement, string>,
  visit: (url: string) => void,
) {
  const panel = document.createElement('div')
  panel.className = 'mail-link-layer'
  frame.after(panel)
  const controls = Array.from(links, ([anchor, url]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'link')
    const host = new URL(url).hostname
    button.setAttribute('aria-description', host)
    button.setAttribute(
      'aria-label',
      anchor.textContent?.trim().slice(0, 240) || anchor.querySelector('img')?.alt || host,
    )
    button.onclick = (event) => {
      if (!event.isTrusted) return
      // Check the hit again in case of reflow, transforms, or a stale rectangle.
      if (event.detail) {
        const box = frame.getBoundingClientRect()
        const scale = box.width / frame.offsetWidth
        const hit = anchor.ownerDocument.elementFromPoint(
          (event.clientX - box.x) / scale,
          (event.clientY - box.y) / scale,
        )
        if (!hit || !anchor.contains(hit)) return
      }
      visit(url)
    }
    panel.append(button)
    return { anchor, button }
  })
  return {
    remove: () => panel.remove(),
    place(scale: number) {
      const positions = controls.map(({ anchor }) => {
        if (getComputedStyle(anchor).visibility !== 'visible') return []
        const rects = Array.from(anchor.getClientRects()).slice(0, 24)
        for (const img of Array.from(anchor.querySelectorAll('img')).slice(0, 8))
          rects.push(img.getBoundingClientRect())
        return rects.filter((r) => r.width > 0 && r.height > 0)
      })
      for (const [i, { button }] of controls.entries()) {
        const rects = positions[i]
        button.hidden = !rects.length
        while (button.children.length > Math.max(rects.length - 1, 0)) button.lastElementChild!.remove()
        rects.forEach((rect, index) => {
          const target =
            index === 0
              ? button
              : (button.children[index - 1] as HTMLElement) ||
                button.appendChild(document.createElement('span'))
          const x = index ? rect.x - rects[0].x : rect.x
          const y = index ? rect.y - rects[0].y : rect.y
          Object.assign(target.style, {
            left: x * scale + 'px',
            top: y * scale + 'px',
            width: rect.width * scale + 'px',
            height: rect.height * scale + 'px',
          })
        })
      }
    },
  }
}
