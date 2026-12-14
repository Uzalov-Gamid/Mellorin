import { useLayoutEffect, useRef, type RefObject } from 'react'

export function useAnchoredPopup(
  box: RefObject<HTMLDivElement | null>,
  target: HTMLElement,
  close: () => void,
  position: (el: HTMLDivElement, target: HTMLElement) => void,
  focus = false,
) {
  const dismiss = useRef(close)
  dismiss.current = close
  useLayoutEffect(() => {
    const el = box.current!
    // The top layer escapes scrolling panes and the modal host keeps the menu interactive.
    el.showPopover?.()
    const place = () => position(el, target)
    place()
    if (focus) el.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node) && !target.contains(e.target as Node)) dismiss.current()
    }
    const hide = () => dismiss.current()
    // Focusing a control may scroll its form. Follow the control until it leaves the pane.
    const scroll = (e: Event) => {
      if (e.target instanceof Element && !e.target.contains(target)) return
      place()
    }
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) hide()
    })
    visibility.observe(target)
    const observe = new ResizeObserver(place)
    observe.observe(target)
    observe.observe(el)
    window.addEventListener('resize', place)
    window.addEventListener('blur', hide)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', scroll, true)
    return () => {
      observe.disconnect()
      visibility.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('blur', hide)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', scroll, true)
      if (el.isConnected && el.hidePopover) el.hidePopover()
    }
  }, [box, target, position, focus])
}
