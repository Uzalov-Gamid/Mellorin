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
  const enabled = () => !reduceMotion && !reduced.matches
  let playing: Animation[] = []
  let origin = 0
  let offset = 0
  let timer = 0
  let attached = false
  let pending = 0
  let amount = 0

  function attach() {
    if (!edges || attached) return
    strips.forEach((row, i) => row.append(edges[i].before, edges[i].after))
    attached = true
  }
  function detach() {
    if (!edges || !attached) return
    for (const { before, after } of edges) {
      before.remove()
      after.remove()
      before.style.gridTemplateColumns = after.style.gridTemplateColumns = ''
    }
    attached = false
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
    attach()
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

  // Multi-day is a continuous strip. Consume the OS momentum as real pixel
  // movement, then snap once, after input quiets. Rebase long pans one screen
  // at a time so there is always a rendered page just beyond the viewport.
  function pan(dx: number, widths: number[], navigate: (step: number) => void) {
    if (!edges || !enabled() || !Number.isFinite(dx)) return false
    const page = spanWidth(widths, widths.length)
    if (page <= widths.length) return false
    interrupt()
    amount += dx
    show(clamp(offset - dx, -page, page))
    if (pending) return true
    if (Math.abs(offset) >= page - 1) {
      turn(-Math.sign(offset) * widths.length, navigate)
      return true
    }
    timer = window.setTimeout(() => {
      const step = panStep(widths, -offset) || panStep(widths, amount)
      if (step) turn(step, navigate)
      else settle()
    }, 66)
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
    const count = mode === 'multi' ? step : step * n
    const page = spanWidth(oldWidths, n)
    const from = clamp(offset + spanWidth(oldWidths, count), -page, page)
    const previous = oldWidths.map((_, i) => oldWidths[(((i + count) % n) + n) % n])
    attach()
    for (const { before, after } of edges)
      (step > 0 ? before : after).style.gridTemplateColumns = tracks(previous)
    const changed = previous.some((width, i) => Math.abs(width - widths[i]) > 0.1)
    settle(from, widths, changed ? previous : undefined)
  }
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
      reduced.removeEventListener('change', stop)
    },
  }
}
