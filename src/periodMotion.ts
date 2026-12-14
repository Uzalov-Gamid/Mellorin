import { clamp } from './model'

// Only the three rows move. Writing a custom property on the entire calendar
// forces WebKit to reconsider the styles of every card on each wheel event.
export function periodMotion(grid: HTMLElement, reduceMotion: boolean) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const strips = grid.matches('.month')
    ? [grid]
    : Array.from(grid.querySelectorAll<HTMLElement>('.period-strip'))
  let playing: Animation[] = []
  let preview = 0
  let timer = 0
  function stop() {
    clearTimeout(timer)
    for (const animation of playing) animation.cancel()
    playing = []
    if (preview) for (const strip of strips) strip.style.translate = ''
    preview = 0
  }
  function settle(from = preview) {
    stop()
    if (!from || reduceMotion || reduced.matches) return
    playing = strips.map((strip) =>
      strip.animate([{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(0)' }], {
        duration: 96,
        easing: 'cubic-bezier(.16,.76,.25,1)',
      }),
    )
  }
  function follow(distance: number, wheel = false) {
    if (reduceMotion || reduced.matches) return
    if (playing.length) stop()
    preview = clamp(distance, -36, 36)
    for (const strip of strips) strip.style.translate = preview + 'px'
    clearTimeout(timer)
    if (wheel) timer = window.setTimeout(settle, 85)
  }
  reduced.addEventListener('change', stop)
  return {
    follow,
    settle,
    stop,
    dispose() {
      stop()
      reduced.removeEventListener('change', stop)
    },
  }
}
