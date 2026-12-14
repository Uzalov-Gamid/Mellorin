import { clamp } from './model'

// Only move the date columns. The ruler, toolbar and scroll position stay put.
// The preview follows the input directly. An incoming period never waits for
// the previous transition to finish.
export function periodMotion(grid: HTMLElement, reduceMotion: boolean) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const columns = () =>
    grid.matches('.month')
      ? [grid]
      : Array.from(grid.querySelectorAll<HTMLElement>('.day-label,.all-cell,.day-cell'))
  let playing: Animation[] = []
  let preview = 0
  let timer = 0
  function stop() {
    clearTimeout(timer)
    for (const animation of playing) animation.cancel()
    playing = []
    preview = 0
    grid.style.removeProperty('--period-offset')
  }
  function settle(from = preview) {
    stop()
    if (!from || reduceMotion || reduced.matches) return
    playing = columns().map((column) =>
      column.animate([{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(0)' }], {
        duration: 155,
        easing: 'cubic-bezier(.18,.75,.22,1)',
      }),
    )
  }
  function follow(distance: number, wheel = false) {
    if (reduceMotion || reduced.matches) return
    if (playing.length) stop()
    preview = clamp(distance * 0.52, -28, 28)
    grid.style.setProperty('--period-offset', preview + 'px')
    clearTimeout(timer)
    if (wheel) timer = window.setTimeout(settle, 110)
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
