import { useEffect, useMemo, useRef } from 'react'
import { clock } from '../format'
import { PLATFORMS, type RunData, type ScenarioData } from '../types'

const ACTION_COL: Record<string, string> = { hold: '#a99cff', scale_down_partial: '#fbb315', scale_down_full: '#f18a59' }

/** Whole-day scrubber: population sparkline, detected drops, calendar events, decisions, and the playhead. */
export default function Timeline({ scenario, run, t, onSeek }: { scenario: ScenarioData; run: RunData; t: number; onSeek: (t: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const dragging = useRef(false)
  const total = useMemo(() => run.series.active.map((_, k) => PLATFORMS.reduce((a, p) => a + run.series[`pop_${p}`][k], 0)), [run])
  const D = scenario.duration

  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const r = cv.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = r.width * dpr
    cv.height = r.height * dpr
    const ctx = cv.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const W = r.width
    const H = r.height
    const padL = 14
    const padR = 14
    const top = 6
    const bot = 14
    const x = (m: number) => padL + (m / D) * (W - padL - padR)
    ctx.clearRect(0, 0, W, H)
    // hour grid
    ctx.font = '10px ui-monospace, Menlo, monospace'
    ctx.textAlign = 'center'
    for (let h = 0; h <= 24; h += 2) {
      const xx = x(h * 60)
      ctx.fillStyle = 'rgba(255,255,255,0.05)'
      ctx.fillRect(xx, top, 1, H - top - bot)
      ctx.fillStyle = '#6d7296'
      if (h < 24) ctx.fillText(clock(h * 60), xx, H - 3)
    }
    // incidents
    for (const inc of run.incidents) {
      ctx.fillStyle = 'rgba(229,72,77,0.16)'
      ctx.fillRect(x(inc.t0), top, Math.max(2, x(inc.t_end) - x(inc.t0)), H - top - bot)
    }
    // population sparkline
    const max = Math.max(1, ...total)
    const yb = H - bot
    const ys = (v: number) => yb - (v / max) * (H - top - bot - 4)
    ctx.beginPath()
    ctx.moveTo(x(0), yb)
    total.forEach((v, k) => ctx.lineTo(x(k), ys(v)))
    ctx.lineTo(x(total.length - 1), yb)
    ctx.closePath()
    const g = ctx.createLinearGradient(0, top, 0, yb)
    g.addColorStop(0, 'rgba(139,124,246,0.35)')
    g.addColorStop(1, 'rgba(139,124,246,0.03)')
    ctx.fillStyle = g
    ctx.fill()
    ctx.beginPath()
    total.forEach((v, k) => (k ? ctx.lineTo(x(k), ys(v)) : ctx.moveTo(x(k), ys(v))))
    ctx.strokeStyle = 'rgba(169,156,255,0.8)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    // calendar markers
    for (const e of scenario.calendar) {
      if (e.t <= 0) continue
      ctx.fillStyle = '#8b7cf6'
      ctx.beginPath()
      ctx.moveTo(x(e.t), top)
      ctx.lineTo(x(e.t) + 4, top - 5 + 5)
      ctx.lineTo(x(e.t) - 4, top)
      ctx.fill()
      ctx.fillRect(x(e.t), top, 1, H - top - bot)
    }
    // decisions
    for (const d of run.decisions) {
      const xx = x(d.t)
      ctx.fillStyle = ACTION_COL[d.decision.action] ?? '#fff'
      ctx.beginPath()
      ctx.moveTo(xx, yb - 9)
      ctx.lineTo(xx + 3.5, yb - 5.5)
      ctx.lineTo(xx, yb - 2)
      ctx.lineTo(xx - 3.5, yb - 5.5)
      ctx.fill()
    }
    // played region + playhead
    ctx.fillStyle = 'rgba(10,12,24,0.45)'
    ctx.fillRect(x(t), top, W - padR - x(t), H - top - bot)
    ctx.fillStyle = '#c3bbff'
    ctx.fillRect(x(t) - 1, 1, 2, H - bot)
    ctx.beginPath()
    ctx.arc(x(t), 4, 4, 0, Math.PI * 2)
    ctx.fill()
  }, [t, run, total, scenario, D])

  const seekFrom = (ev: React.PointerEvent) => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect()
    const u = (ev.clientX - r.left - 14) / (r.width - 28)
    onSeek(Math.round(Math.max(0, Math.min(1, u)) * (D - 1)))
  }

  return (
    <div
      className="timeline"
      onPointerDown={(e) => {
        dragging.current = true
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        seekFrom(e)
      }}
      onPointerMove={(e) => dragging.current && seekFrom(e)}
      onPointerUp={() => (dragging.current = false)}
      title="Drag to scrub. Red = drop detected, diamonds = advisor decisions, violet = calendar events."
    >
      <canvas ref={ref} />
    </div>
  )
}
