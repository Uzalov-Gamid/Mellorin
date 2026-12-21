import { memo, useRef, useEffect } from 'react'

// Keep the mark in the same coordinate system as the macOS application icon.
export function MellorinMark() {
  return (
    <svg className="welcome-mark" viewBox="280 352 464 320" aria-hidden="true">
      <path
        d="M672 512V424H352V600H728V368H296V656H728"
        fill="none"
        stroke="currentColor"
        strokeWidth="26"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path fill="currentColor" d="M392 464h240v96h-48v-48h-48v48h-48v-48h-48v48h-48Z" />
    </svg>
  )
}

// The first pose is the still artwork. Varying the curve and the spread of
// the lines separately makes the ribbon twist while its corner stays pinned.
type Side = 'left' | 'right'
function contour(side: Side, t: number, turn = 0, drift = 0) {
  const edge = t - 0.5
  const curl = edge * turn
  const fold = edge * drift
  const points =
    side === 'left'
      ? [
          -4,
          346 + 300 * t + 62 * turn - 95 * fold,
          109 - 34 * turn,
          625 - 193 * t - 72 * drift - 166 * curl,
          153 + 24 * drift,
          528 - 230 * t + 59 * turn + 105 * fold,
          256 + 40 * turn,
          490 + 6 * t - 39 * drift + 126 * curl,
          436 - 34 * drift,
          635 + 91 * t + 55 * turn - 138 * curl,
          472,
          828,
        ]
      : [
          0,
          0,
          120 + 43 * turn,
          255 + 25 * t + 33 * drift - 128 * curl,
          184 - 25 * drift,
          464 - 219 * t - 54 * turn + 135 * fold,
          282 - 43 * turn,
          346 - 100 * t + 46 * drift - 152 * curl,
          410 - 30 * drift,
          178 + 203 * t + 51 * turn - 96 * fold,
          480,
          124 + 296 * t + 60 * turn - 95 * fold,
        ]
  const p = points.map((n) => Math.round(n * 10) / 10)
  return `M${p.slice(0, 2).join(' ')} C${p.slice(2, 8).join(' ')} S${p.slice(8).join(' ')}`
}

const contours = Array.from({ length: 38 }, (_, i) => i / 37)

function Ribbon({ side }: { side: Side }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const paths = ref.current!.querySelectorAll('path')
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)')
    const period = side === 'left' ? 17000 : 21000
    let frame: number
    let start: number
    function draw(phase: number) {
      const turn = Math.sin(phase)
      const drift = 1 - Math.cos(phase)
      paths.forEach((path, i) => path.setAttribute('d', contour(side, contours[i], turn, drift)))
    }
    function animate(now: number) {
      draw(((now - start) / period) * Math.PI * 2)
      frame = requestAnimationFrame(animate)
    }
    function update() {
      cancelAnimationFrame(frame)
      if (motion.matches) {
        start = performance.now()
        frame = requestAnimationFrame(animate)
      } else {
        draw(0)
      }
    }
    update()
    motion.addEventListener('change', update)
    return () => {
      motion.removeEventListener('change', update)
      cancelAnimationFrame(frame)
    }
  }, [side])
  return (
    <svg ref={ref} viewBox="0 0 472 828" preserveAspectRatio="none" fill="none">
      {contours.map((t, i) => (
        <path
          key={i}
          d={contour(side, t)}
          stroke={i < 26 ? '#999de2' : '#ceabc8'}
          strokeWidth=".8"
          vectorEffect="non-scaling-stroke"
          opacity={0.12 + 0.46 * Math.sin(t * Math.PI)}
        />
      ))}
    </svg>
  )
}

export const WelcomeArt = memo(function WelcomeArt() {
  return (
    <div className="welcome-art" aria-hidden="true">
      <Ribbon side="left" />
      <Ribbon side="right" />
    </div>
  )
})
