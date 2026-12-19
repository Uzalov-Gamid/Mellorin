export async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // Some webviews only offer the document-level clipboard for trusted gestures.
    const host = document.querySelector('dialog[open]') || document.body
    const box = document.createElement('textarea')
    const focused = document.activeElement
    try {
      box.value = value
      box.className = 'tools-clipboard'
      box.readOnly = true
      host.appendChild(box)
      box.select()
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      box.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}
