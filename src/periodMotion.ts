import { clamp, type Mode } from './model'

function edge(position: string) {
  const node = document.createElement('div')
  node.className = 'period-edge ' + position
  node.inert = true
  node.setAttribute('aria-hidden', 'true')
  return node
}

export function createEdges() {
  return Array.from({ length: 3 }, () => ({ before: edge('before'), after: edge('after') }))
}
export type PeriodEdges = ReturnType<typeof createEdges> | null

// Track widths are not necessarily equal: overlapping tasks can widen a day.
// Measure the actual number of pixels crossing the left or right edge.
export function spanWidth(widths: number[], steps: number) {
  const size = widths.reduce((a, b) => a + b, 0)
  const count = Math.abs(steps)
  const part = steps < 0 ? widths.slice().reverse() : widths
  return (
    Math.sign(steps) *
    (Math.floor(count / widths.length) * size +
      part.slice(0, count % widths.length).reduce((a, b) => a + b, 0))
  )
}

export function panStep(widths: number[], delta: number) {
  if (Math.abs(delta) < Math.min(32, Math.abs(spanWidth(widths, Math.sign(delta))) / 2)) return 0
  const sign = Math.sign(delta)
  let count = 1
  let end = Math.abs(spanWidth(widths, sign))
  while (count < widths.length) {
    const next = widths[sign > 0 ? count : widths.length - 1 - count]
    if (Math.abs(delta) < end + next / 2) break
    end += next
    count++
  }
  return count * sign
}

const tracks = (widths: number[]) => widths.map((w) => 'minmax(0,' + w + 'fr)').join(' ')

// Translate the date, all-day and timed strips as one surface. A frame never
// needs a React update just to move the viewport by a few more pixels.
export function periodMotion(grid: HTMLElement, reduceMotion: boolean, edges: PeriodEdges) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const strips = grid.matches('.month')
    ? [grid]
    : Array.from(grid.querySelectorAll<HTMLElement>('.period-strip'))
  const enabled = () => !document.hidden && !reduceMotion && !reduced.matches
  let playing: Animation[] = []
  let origin = 0
  let offset = 0
  let timer = 0
  let attached = 0
  let pending = 0
  let amount = 0

  function attach(x: number) {
    // Only the incoming page needs layout. On reversal swap the visible
    // neighbour at the origin, without remounting any cards.
    const side = Math.sign(x)
    if (!edges || !side || attached === side) return
    strips.forEach((row, i) => {
      const { before, after } = edges[i]
      before.hidden = side < 0
      after.hidden = side > 0
      if (!attached) row.append(before, after)
    })
    attached = side
  }
  function detach() {
    if (!edges || !attached) return
    for (const { before, after } of edges) {
      before.remove()
      after.remove()
      before.style.gridTemplateColumns = after.style.gridTemplateColumns = ''
    }
    attached = 0
  }
  function interrupt() {
    clearTimeout(timer)
    if (!playing.length) return
    const progress = playing[0].effect?.getComputedTiming().progress ?? 0
    offset = origin * (1 - progress)
    for (const animation of playing) animation.cancel()
    playing = []
  }
  function stop() {
    interrupt()
    detach()
    offset = amount = pending = 0
    for (const strip of strips) strip.style.translate = ''
  }
  function show(x: number) {
    attach(x)
    offset = x
    for (const strip of strips) strip.style.translate = x + 'px'
  }

  function settle(from = offset, widths?: number[], previous?: number[]) {
    interrupt()
    offset = amount = 0
    for (const strip of strips) strip.style.translate = ''
    if (!enabled() || (Math.abs(from) < 0.5 && !previous)) {
      detach()
      return
    }
    origin = from
    const start: Keyframe = { transform: 'translate3d(' + from + 'px,0,0)' }
    const end: Keyframe = { transform: 'translate3d(0,0,0)' }
    if (widths && previous) {
      start.gridTemplateColumns = tracks(previous)
      end.gridTemplateColumns = tracks(widths)
    }
    const duration = clamp(95 + Math.sqrt(Math.abs(from)) * 4, 105, 235)
    playing = strips.map((strip) =>
      strip.animate([start, end], {
        duration,
        easing: 'cubic-bezier(.22,.68,.26,1)',
      }),
    )
    const first = playing[0]
    if (first)
      first.onfinish = () => {
        if (playing[0] !== first) return
        playing = []
        detach()
      }
  }

  function follow(distance: number, wheel = false) {
    if (!enabled()) return
    interrupt()
    show(edges ? distance : clamp(distance, -36, 36))
    if (wheel) timer = window.setTimeout(() => settle(), 85)
  }

  function turn(step: number, navigate: (step: number) => void) {
    clearTimeout(timer)
    pending += step
    navigate(step)
  }

  // Commit the distance in visible columns. Reduced motion suppresses
  // the preview, but a two-day Week gesture must still move two days.
  function pan(
    dx: number,
    widths: number[],
    navigate: (step: number) => void,
    quiet: number,
    measureWithoutMotion = false,
  ) {
    const preview = edges && enabled()
    if ((!preview && !measureWithoutMotion) || !Number.isFinite(dx)) return false
    const page = spanWidth(widths, widths.length)
    if (page <= widths.length) return false
    interrupt()
    amount += dx
    if (preview) show(clamp(offset - dx, -page, page))
    if (pending) return true
    if (Math.abs(offset) >= page && Math.abs(amount) >= 32 && Math.sign(offset) !== Math.sign(dx)) {
      turn(-Math.sign(offset) * widths.length, navigate)
      return true
    }
    timer = window.setTimeout(() => {
      // Interrupting an animation leaves some of the previous page visible.
      // That visual offset isn't input and must never trigger a reverse turn.
      const step = panStep(widths, amount)
      if (step) turn(step, navigate)
      else settle()
    }, quiet)
    return true
  }

  function arrive(mode: Mode, oldWidths: number[], widths: number[]) {
    const step = pending
    pending = 0
    if (!step || !enabled() || !edges || oldWidths.length !== widths.length) {
      stop()
      return
    }
    interrupt()
    const n = widths.length
    const count = mode === 'month' ? step * n : step
    const page = spanWidth(oldWidths, n)
    const from = clamp(offset + spanWidth(oldWidths, count), -page, page)
    const previous = oldWidths.map((_, i) => oldWidths[(((i + count) % n) + n) % n])
    attach(from)
    for (const { before, after } of edges)
      (step > 0 ? before : after).style.gridTemplateColumns = tracks(previous)
    const changed = previous.some((width, i) => Math.abs(width - widths[i]) > 0.1)
    settle(from, widths, changed ? previous : undefined)
  }
  // A hidden WKWebView may stop animation callbacks while the user
  // switches applications. Never leave the neighbouring rows attached.
  function visibility() {
    if (document.hidden) stop()
  }
  document.addEventListener('visibilitychange', visibility)
  reduced.addEventListener('change', stop)
  return {
    follow,
    settle,
    stop,
    turn,
    arrive,
    pan,
    dispose() {
      stop()
      document.removeEventListener('visibilitychange', visibility)
      reduced.removeEventListener('change', stop)
    },
  }
}
