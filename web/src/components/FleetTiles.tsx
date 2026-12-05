import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { rgb, usePalette, type Palette } from '../theme'
import { PLATFORMS, type RunData } from '../types'

const CW = 326
const CH = 160
const CELL = 11
const GAP = 2
const COLS = Math.floor((CW + GAP) / CELL)
const ROWS = Math.floor((CH + GAP) / CELL)
const MAX_TILES = COLS * ROWS

/**
 * One tile per server (or per N servers when the fleet is large, stated in the legend).
 * busy = filled, idle = dim, starting = pulsing amber outline, draining = striped. Shape/pattern differ, not only color.
 */
export default function FleetTiles({ run, t, tRef, pps }: { run: RunData; t: number; tRef: MutableRefObject<number>; pps: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const P = usePalette()
  const palRef = useRef<Palette>(P)
  palRef.current = P
  const s = run.series
  const perTile = useMemo(() => {
    let peak = 0
    for (let k = 0; k < s.active.length; k++) peak = Math.max(peak, s.active[k] + s.starting[k] + s.draining[k])
    return Math.max(1, Math.ceil(peak / MAX_TILES))
  }, [s])

  const stateRef = useRef({ busy: 0, idle: 0, starting: 0, draining: 0 })
  const i = Math.min(t, s.active.length - 1)
  const pop = PLATFORMS.reduce((a, p) => a + s[`pop_${p}`][i], 0)
  const activeT = Math.ceil(s.active[i] / perTile)
  const busyT = Math.min(activeT, Math.ceil(pop / pps / perTile))
  stateRef.current = { busy: busyT, idle: activeT - busyT, starting: Math.ceil(s.starting[i] / perTile), draining: Math.ceil(s.draining[i] / perTile) }

  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1) * 1.6 // the stage is scaled; render crisp
    cv.width = CW * dpr
    cv.height = CH * dpr
    const ctx = cv.getContext('2d')!
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const draw = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, CW, CH)
      const st = stateRef.current
      const pal = palRef.current
      const F = pal.fleetRGB
      const pulse = reduce ? 1 : 0.55 + 0.45 * Math.sin(now / 220)
      let k = 0
      const cell = (fn: (x: number, y: number) => void) => {
        if (k >= MAX_TILES) return
        const x = (k % COLS) * CELL
        const y = Math.floor(k / COLS) * CELL
        fn(x, y)
        k++
      }
      const sz = CELL - GAP
      for (let n = 0; n < st.busy; n++)
        cell((x, y) => {
          ctx.fillStyle = pal.fleet
          ctx.beginPath(); ctx.roundRect(x, y, sz, sz, 2); ctx.fill()
        })
      for (let n = 0; n < st.idle; n++)
        cell((x, y) => {
          ctx.fillStyle = `rgba(${F},0.14)`
          ctx.strokeStyle = `rgba(${F},0.5)`
          ctx.lineWidth = 1
          ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, sz - 1, sz - 1, 2); ctx.fill(); ctx.stroke()
        })
      for (let n = 0; n < st.starting; n++)
        cell((x, y) => {
          ctx.strokeStyle = `rgba(${rgb(pal.warn)},${pulse})`
          ctx.lineWidth = 1.4
          ctx.setLineDash([2, 1.5])
          ctx.beginPath(); ctx.roundRect(x + 0.7, y + 0.7, sz - 1.4, sz - 1.4, 2); ctx.stroke()
          ctx.setLineDash([])
        })
      for (let n = 0; n < st.draining; n++)
        cell((x, y) => {
          ctx.strokeStyle = pal.ink3
          ctx.lineWidth = 1
          ctx.beginPath(); ctx.moveTo(x, y + sz); ctx.lineTo(x + sz, y); ctx.moveTo(x, y + sz / 2); ctx.lineTo(x + sz / 2, y); ctx.moveTo(x + sz / 2, y + sz); ctx.lineTo(x + sz, y + sz / 2); ctx.stroke()
        })
      // empty slots as ghost outlines
      while (k < MAX_TILES)
        cell((x, y) => {
          ctx.strokeStyle = pal.ghost
          ctx.lineWidth = 1
          ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, sz - 1, sz - 1, 2); ctx.stroke()
        })
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [tRef])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <canvas ref={ref} style={{ width: CW, height: CH }} aria-label="Fleet tiles" />
      <div className="legend" style={{ fontSize: 10, gap: 10 }}>
        <span><i className="swatch" style={{ background: P.fleet }} />busy</span>
        <span><i className="swatch" style={{ background: `rgba(${P.fleetRGB},0.14)`, boxShadow: `inset 0 0 0 1px rgba(${P.fleetRGB},0.5)` }} />idle</span>
        <span><i className="swatch" style={{ boxShadow: `inset 0 0 0 1.4px ${P.warn}` }} />starting</span>
        <span><i className="swatch" style={{ background: `repeating-linear-gradient(135deg, ${P.ink3} 0 1px, transparent 1px 3px)` }} />draining</span>
        <span className="faint" style={{ marginLeft: 'auto' }}>1 tile = {perTile} server{perTile > 1 ? 's' : ''}</span>
      </div>
    </div>
  )
}
