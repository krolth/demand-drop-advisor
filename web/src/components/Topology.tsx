import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type HTMLAttributes, type MouseEvent, type MutableRefObject, type ReactNode } from 'react'
import { at, decisionAt, incidentAt } from '../data'
import { ACTION_LABEL, CAUSE_LABEL, compact, int, pct } from '../format'
import { PLATFORMS, PLATFORM_LABEL, type ApproachCode, type Platform, type RunData } from '../types'
import { rgb, usePalette, type Palette } from '../theme'
import FleetTiles from './FleetTiles'
import StatusBadge, { type StatusKind } from './StatusBadge'
import { ADVISOR_BY_APPROACH, TIPS, TopoTip } from './TopoTip'

type Hover = HTMLAttributes<HTMLDivElement>

const W = 1100
const H = 560

type Pt = [number, number]
interface Flow { rate: number; okShare: number; dead: boolean }
interface EdgeDef { id: string; a: Pt; b: Pt; vertical?: boolean; label: string; lp: Pt; flow: (i: number) => Flow; advisor?: boolean; text?: (i: number) => string }

const PCARD = { x: 36, w: 200, h: 118 }
const PY: Record<Platform, number> = { console_a: 58, console_b: 221, pc: 384 }
const SCARD = { x: 352, w: 240, h: 118 }
const SY = { gw: 58, auth: 221, alloc: 384 }
const FLEET = { x: 722, y: 58, w: 350, h: 300 }
const ADV = { x: 722, y: 384, w: 350, h: 136 }

function bezier(a: Pt, b: Pt, vertical: boolean | undefined, u: number): Pt {
  const [x1, y1] = a
  const [x2, y2] = b
  const c1: Pt = vertical ? [x1, y1 + (y2 - y1) * 0.5] : [x1 + (x2 - x1) * 0.5, y1]
  const c2: Pt = vertical ? [x2, y2 - (y2 - y1) * 0.5] : [x2 - (x2 - x1) * 0.5, y2]
  const m = 1 - u
  return [
    m * m * m * x1 + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * x2,
    m * m * m * y1 + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * y2,
  ]
}
function pathD(e: EdgeDef) {
  const [x1, y1] = e.a
  const [x2, y2] = e.b
  if (e.vertical) return `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`
  return `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`
}

/** Particles per real second for a flow of `rate` sign-ons per sim-minute: log-scaled so 1k and 1M both read. */
const density = (rate: number) => (rate < 1 ? 0 : Math.min(30, 2.2 * Math.log2(1 + rate / 15)))
const strokeW = (rate: number) => (rate < 1 ? 1.2 : Math.min(5, 1.2 + 0.45 * Math.log2(1 + rate / 40)))

interface Particle { e: number; u: number; ok: boolean; seed: number }

export default function Topology(props: {
  run: RunData
  focus: ApproachCode
  t: number
  tRef: MutableRefObject<number>
  playingRef: MutableRefObject<boolean>
  speedRef: MutableRefObject<number>
  pps: number
}) {
  const { run, t, pps } = props
  const s = run.series
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [scale, setScale] = useState(1)
  const [tip, setTip] = useState<{ key: string; x: number; y: number } | null>(null)
  const hover = (key: string): Hover => ({
    onMouseEnter: (e: MouseEvent) => setTip({ key, x: e.clientX, y: e.clientY }),
    onMouseMove: (e: MouseEvent) => setTip({ key, x: e.clientX, y: e.clientY }),
    onMouseLeave: () => setTip(null),
    onFocus: (e: FocusEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ key, x: r.right - 8, y: r.top }) },
    onBlur: () => setTip(null),
    tabIndex: 0,
  })
  const P = usePalette()
  const palRef = useRef<Palette>(P)
  palRef.current = P

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      setScale(Math.min(r.width / W, r.height / H))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const gwHealth = (i: number) => at(run.health.signon_gateway, i)
  const authHealth = (i: number) => at(run.health.auth_service, i)

  const edges: EdgeDef[] = useMemo(() => {
    const share = (ok: number, att: number) => (att > 0 ? Math.min(1, ok / att) : 1)
    const pe: EdgeDef[] = PLATFORMS.map((p, k) => {
      const y = PY[p] + PCARD.h / 2
      const gy = SY.gw + 36 + k * 22
      return {
        id: `p-${p}`, a: [PCARD.x + PCARD.w, y], b: [SCARD.x, gy], label: 'sign-on', lp: [299, (y + gy) / 2 + (k - 1) * 6], text: (i) => `${compact(s[`att_${p}`][i])}/min`,
        flow: (i) => ({ rate: s[`att_${p}`][i], okShare: share(s[`ok_${p}`][i], s[`att_${p}`][i]), dead: s[`att_${p}`][i] < 1 && s[`blocked_${p}`][i] > 0 }),
      }
    })
    const cx = SCARD.x + SCARD.w / 2
    const total = (i: number): Flow => ({ rate: s.attempts[i], okShare: share(s.ok[i], s.attempts[i]), dead: s.attempts[i] < 1 && s.failed_up[i] > 0 })
    return [
      ...pe,
      { id: 'gw-auth', a: [cx, SY.gw + SCARD.h], b: [cx, SY.auth], vertical: true, label: 'session', lp: [cx + 44, (SY.gw + SCARD.h + SY.auth) / 2], flow: total },
      { id: 'auth-alloc', a: [cx, SY.auth + SCARD.h], b: [cx, SY.alloc], vertical: true, label: 'allocate', lp: [cx + 46, (SY.auth + SCARD.h + SY.alloc) / 2], flow: total },
      {
        id: 'alloc-fleet', a: [SCARD.x + SCARD.w, SY.alloc + SCARD.h / 2], b: [FLEET.x, FLEET.y + FLEET.h * 0.62], label: 'place',
        lp: [652, (SY.alloc + SCARD.h / 2 + FLEET.y + FLEET.h * 0.62) / 2], flow: total, text: (i) => `placed ${compact(s.ok[i])}/min`,
      },
      {
        id: 'adv-fleet', a: [ADV.x + ADV.w / 2, ADV.y], b: [FLEET.x + FLEET.w / 2, FLEET.y + FLEET.h], vertical: true, label: 'scale policy',
        lp: [FLEET.x + FLEET.w / 2 + 56, (ADV.y + FLEET.y + FLEET.h) / 2], flow: () => ({ rate: 0, okShare: 1, dead: false }), advisor: true,
      },
    ]
  }, [s])

  // ---- particle canvas ---------------------------------------------------------------------------
  const edgesRef = useRef(edges)
  edgesRef.current = edges
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = W * scale * dpr
    cv.height = H * scale * dpr
    const ctx = cv.getContext('2d')!
    let particles: Particle[] = []
    const acc = new Map<number, number>()
    let raf = 0
    let last = performance.now()
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const es = edgesRef.current
      const i = Math.max(0, Math.min(run.series.attempts.length - 1, Math.floor(props.tRef.current)))
      const playing = props.playingRef.current
      const sp = props.speedRef.current
      const travel = sp >= 60 ? 1.0 : sp >= 10 ? 1.4 : 2.0 // seconds to cross an edge
      if (playing && !reduce) {
        es.forEach((e, k) => {
          if (e.advisor) return
          const f = e.flow(i)
          if (f.dead) return
          const a = (acc.get(k) ?? 0) + dt * density(f.rate) * (sp >= 10 ? 1.25 : 1)
          let n = Math.floor(a)
          acc.set(k, a - n)
          while (n-- > 0 && particles.length < 320) particles.push({ e: k, u: 0, ok: Math.random() < f.okShare, seed: Math.random() })
        })
        particles.forEach((p) => (p.u += dt / travel))
        particles = particles.filter((p) => p.u < 1)
      }
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0)
      ctx.clearRect(0, 0, W, H)
      for (const p of particles) {
        const e = es[p.e]
        if (!e) continue
        // rejected requests die at the end of the 'place' edge with a small burst
        const isLast = e.id === 'alloc-fleet'
        const uEnd = isLast && !p.ok ? 0.82 : 1
        const u = Math.min(p.u, uEnd)
        const [x, y] = bezier(e.a, e.b, e.vertical, u)
        const jitter = (p.seed - 0.5) * 3
        const pal = palRef.current
        const color = rgb(p.ok ? pal.good : pal.bad)
        if (isLast && !p.ok && p.u >= uEnd) {
          const k = (p.u - uEnd) / (1 - uEnd)
          ctx.strokeStyle = `rgba(${color},${1 - k})`
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.arc(x, y + jitter, 2 + k * 9, 0, Math.PI * 2)
          ctx.stroke()
          continue
        }
        ctx.fillStyle = `rgba(${color},0.95)`
        ctx.shadowColor = `rgba(${color},0.8)`
        ctx.shadowBlur = pal.particleGlow
        ctx.beginPath()
        ctx.arc(x, y + (e.vertical ? 0 : jitter), 2.3, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, run])  // palette is read through palRef

  // ---- values at the current minute -------------------------------------------------------------
  const i = Math.min(t, s.attempts.length - 1)
  const dec = decisionAt(run, i)
  const inc = incidentAt(run, i)
  const pulse = dec != null && i - dec.rec.t <= 2 && i >= dec.rec.t
  const gw = gwHealth(i)
  const auth = authHealth(i)
  const allocStatus: StatusKind = s.failed_cap[i] > 0.5 ? 'degraded' : 'ok'
  const totalPop = PLATFORMS.reduce((a, p) => a + s[`pop_${p}`][i], 0)
  const cap = s.active[i] * pps
  const paidNow = s.active[i] + s.starting[i] + s.draining[i]

  /** One sentence on what this element is doing at the current minute. */
  const nowText = (key: string): string | undefined => {
    const okShare = (ok: number, att: number) => (att > 0 ? pct(ok / att) : '100%')
    if ((PLATFORMS as readonly string[]).includes(key) || key.startsWith('edge-signon-')) {
      const p = (key.startsWith('edge-signon-') ? key.slice(12) : key) as Platform
      const up = at(run.upstream[p], i)
      if (up === 'outage') return `The provider is down. ${int(s[`pop_${p}`][i])} players still online; new sign-ins cannot reach us.`
      if (s[`blocked_${p}`][i] > 0) return `Provider is up, but our side is failing: about ${compact(s[`blocked_${p}`][i])} players/min trying to sign in are blocked before they reach us, so sign-ons/min shows 0.`
      return `${int(s[`pop_${p}`][i])} online, ${compact(s[`att_${p}`][i])} sign-ons/min, ${okShare(s[`ok_${p}`][i], s[`att_${p}`][i])} admitted.`
    }
    switch (key) {
      case 'gateway':
        return gw !== 'ok' ? `Failing: ${gw.replace('error: ', '')}.` : `${compact(s.attempts[i])} requests/min; ${s.attempts[i] > 0 ? pct(s.failed_cap[i] / s.attempts[i], 1) : '0%'} rejected for lack of capacity.`
      case 'auth':
        return auth !== 'ok' ? `Failing: ${auth.replace('error: ', '')}.` : `${int(totalPop)} sessions open; certificates valid.`
      case 'allocator':
        if (s.failed_cap[i] > 0.5) return `Full: ${compact(s.failed_cap[i])} players/min turned away, ${compact(s.queued[i])} retrying.`
        return s.ok[i] > 0.5 ? `${compact(s.ok[i])} placed/min; every request found a server.` : 'Idle: no players arriving.'
      case 'fleet':
        return `${int(s.active[i])} running, ${int(s.starting[i])} starting, ${int(s.draining[i])} draining, for ${compact(totalPop)} players (${cap > 0 ? pct(totalPop / cap) : '0%'} full).`
      case 'advisor':
      case 'edge-policy':
        if (dec && dec.active) return `${sentence(ACTION_LABEL[dec.rec.decision.action])}${dec.rec.decision.action === 'scale_down_partial' ? ` to ${pct(dec.rec.decision.target_fleet_fraction)}` : ''}, decided ${dec.rec.clock}; suspected cause: ${(CAUSE_LABEL[dec.rec.decision.suspected_cause] ?? dec.rec.decision.suspected_cause).toLowerCase()}.`
        return inc ? `Drop detected ${inc.clock0}; waiting for the first decision.` : 'No drop in progress; the shared autoscaler follows demand.'
      case 'edge-session':
      case 'edge-allocate':
      case 'edge-place':
        return s.attempts[i] < 1 ? 'No traffic.' : `${compact(s.ok[i])} of ${compact(s.attempts[i])} sign-ons/min get through (${okShare(s.ok[i], s.attempts[i])}).`
    }
    return undefined
  }
  const sentence = (x: string) => x.charAt(0) + x.slice(1).toLowerCase()
  const edgeTip = (id: string) => (id.startsWith('p-') ? `edge-signon-${id.slice(2)}` : id === 'gw-auth' ? 'edge-session' : id === 'auth-alloc' ? 'edge-allocate' : id === 'alloc-fleet' ? 'edge-place' : 'edge-policy')

  return (
    <div className="topo-wrap" ref={wrapRef}>
      <div className="topo-stage" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <Lane x={16} y={20} w={240} h={524} color="var(--lane-players)" tag="P" name="Players" hover={hover('lane-players')} />
        <Lane x={342} y={20} w={260} h={524} color="var(--lane-services)" tag="S" name="Our services" hover={hover('lane-services')} />
        <Lane x={702} y={20} w={390} h={524} color="var(--lane-fleet)" tag="F" name="Fleet" hover={hover('lane-fleet')} />

        <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
          <defs>
            <style>{`@keyframes march { to { stroke-dashoffset: -20; } } .marching { animation: march 1.1s linear infinite; }
            @media (prefers-reduced-motion: reduce) { .marching { animation: none; } }`}</style>
          </defs>
          {edges.map((e) => {
            const f = e.flow(i)
            if (e.advisor) {
              return (
                <path key={e.id} d={pathD(e)} fill="none" stroke={pulse ? P.accent : `rgba(${P.idleRGB},0.4)`} strokeWidth={pulse ? 3 : 1.5}
                  strokeDasharray="4 6" className={pulse ? 'marching' : ''} />
              )
            }
            const bad = f.okShare < 0.98 && f.rate > 1
            return (
              <g key={e.id}>
                <path d={pathD(e)} fill="none" stroke={f.dead ? `rgba(${rgb(P.ink3)},0.3)` : bad ? `rgba(${rgb(P.bad)},${P.mode === 'light' ? 0.16 : 0.28})` : `rgba(${P.idleRGB},${P.mode === 'light' ? 0.12 : 0.22})`}
                  strokeWidth={f.dead ? 1.2 : strokeW(f.rate) + 3} strokeLinecap="round" />
                <path d={pathD(e)} fill="none" stroke={f.dead ? `rgba(${rgb(P.ink3)},0.6)` : bad ? `rgba(${rgb(P.bad)},0.7)` : `rgba(${P.idleRGB},0.6)`}
                  strokeWidth={f.dead ? 1.2 : 1.3} strokeDasharray={f.dead ? '3 5' : '6 4'} className={f.dead ? '' : 'marching'} />
              </g>
            )
          })}
        </svg>
        {edges.map((e) => {
          const f = e.flow(i)
          if (e.advisor) return <div key={e.id} className="edge-label tippable" style={{ left: e.lp[0], top: e.lp[1] }} {...hover(edgeTip(e.id))}>{e.label}</div>
          const bad = f.okShare < 0.98 && f.rate > 1
          return (
            <div key={e.id} className={`edge-label tippable ${f.dead ? 'dead' : bad ? 'bad' : ''}`} style={{ left: e.lp[0], top: e.lp[1] }} {...hover(edgeTip(e.id))}>
              {f.dead ? 'no traffic' : e.text ? e.text(i) : `${e.label} · ${compact(f.rate)}/min`}
            </div>
          )
        })}
        <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: W, height: H, pointerEvents: 'none' }} />

        {/* Players */}
        {PLATFORMS.map((p) => {
          const up = at(run.upstream[p], i)
          const blocked = s[`blocked_${p}`][i] > 0
          const kind: StatusKind = up === 'outage' ? 'outage' : blocked ? 'error' : 'ok'
          return (
            <Node key={p} hover={hover(p)} x={PCARD.x} y={PY[p]} w={PCARD.w} h={PCARD.h} cls={kind !== 'ok' ? 'bad' : ''}
              icon={p === 'pc' ? 'PC' : p === 'console_a' ? 'A' : 'B'} iconBg={`var(--p-${p})`} name={PLATFORM_LABEL[p]}
              status={<StatusBadge kind={kind} label={up === 'outage' ? 'PROVIDER DOWN' : blocked ? 'BLOCKED' : 'OK'} />}>
              <div className="metric-line"><span>{int(s[`pop_${p}`][i])}</span><span className="k">online</span></div>
              <div className="metric-line"><span>{compact(s[`att_${p}`][i])}</span><span className="k">sign-ons/min</span></div>
              <div className="metric-line" style={{ fontSize: 11 }}>
                <span className="k">status page:</span>
                <span style={{ color: up === 'outage' ? 'var(--t-bad)' : 'var(--ink-2)' }}>{up}</span>
              </div>
            </Node>
          )
        })}

        {/* Our services */}
        <Node hover={hover('gateway')} x={SCARD.x} y={SY.gw} w={SCARD.w} h={SCARD.h} cls={gw !== 'ok' ? 'bad' : ''} icon="GW" iconBg="var(--lane-services)" name="Sign-on gateway"
          status={<StatusBadge kind={gw !== 'ok' ? 'error' : 'ok'} label={gw !== 'ok' ? 'ERROR' : 'OK'} />}>
          <div className="metric-line"><span>{compact(s.attempts[i])}</span><span className="k">req/min</span><span style={{ marginLeft: 'auto' }}>{compact(s.ok[i])}</span><span className="k">ok</span></div>
          {gw !== 'ok' ? <div className="metric-line t-bad" style={{ fontSize: 11 }}>{gw.replace('error: ', '')}</div>
            : <div className="metric-line"><span>{s.attempts[i] > 0 ? pct(s.failed_cap[i] / s.attempts[i], 1) : '0.0%'}</span><span className="k">rejected</span></div>}
          <Util v={s.attempts[i] > 0 ? s.ok[i] / s.attempts[i] : 0} color="var(--lane-services)" />
        </Node>
        <Node hover={hover('auth')} x={SCARD.x} y={SY.auth} w={SCARD.w} h={SCARD.h} cls={auth !== 'ok' ? 'bad' : ''} icon="AU" iconBg="var(--lane-services)" name="Auth / session"
          status={<StatusBadge kind={auth !== 'ok' ? 'error' : 'ok'} label={auth !== 'ok' ? 'ERROR' : 'OK'} />}>
          <div className="metric-line"><span>{int(totalPop)}</span><span className="k">sessions</span></div>
          {auth !== 'ok' ? <div className="metric-line t-bad" style={{ fontSize: 11 }}>{auth.replace('error: ', '')}</div>
            : <div className="metric-line"><span className="k">certificates valid</span></div>}
        </Node>
        <Node hover={hover('allocator')} x={SCARD.x} y={SY.alloc} w={SCARD.w} h={SCARD.h} cls={allocStatus !== 'ok' ? 'warn' : ''} icon="AL" iconBg="var(--lane-services)" name="Allocator"
          status={<StatusBadge kind={allocStatus} label={allocStatus === 'ok' ? 'OK' : 'NO CAPACITY'} />}>
          <div className="metric-line"><span>{compact(s.ok[i])}</span><span className="k">placed/min</span></div>
          <div className="metric-line">
            <span className={s.failed_cap[i] > 0.5 ? 't-bad' : undefined}>{compact(s.failed_cap[i])}</span><span className="k">rejected/min</span>
            <span className={s.queued[i] > 0.5 ? 't-warn' : undefined} style={{ marginLeft: 'auto' }}>{compact(s.queued[i])}</span><span className="k">retrying</span>
          </div>
        </Node>

        {/* Fleet */}
        <Node hover={hover('fleet')} x={FLEET.x} y={FLEET.y} w={FLEET.w} h={FLEET.h} cls={pulse ? 'pulse' : s.failed_cap[i] > 0.5 ? 'warn' : ''} icon="GS" iconBg="var(--lane-fleet)" name="Game servers"
          status={<span className="mono" style={{ fontSize: 11, color: 'var(--ink-2)' }}>{int(paidNow)} paid/min</span>}>
          <div className="metric-line">
            <span>{int(s.active[i])}</span><span className="k">active</span>
            <span className="t-warn" style={{ marginLeft: 8 }}>{int(s.starting[i])}</span><span className="k">starting</span>
            <span style={{ marginLeft: 8, color: 'var(--ink-2)' }}>{int(s.draining[i])}</span><span className="k">draining</span>
          </div>
          <FleetTiles run={run} t={i} tRef={props.tRef} pps={pps} />
          <div className="metric-line" style={{ justifyContent: 'space-between' }}>
            <span><span>{compact(totalPop)}</span> <span className="k">players /</span> <span>{compact(cap)}</span> <span className="k">capacity</span></span>
            <span>{cap > 0 ? pct(totalPop / cap) : '0%'} <span className="k">util</span></span>
          </div>
          <Util v={cap > 0 ? totalPop / cap : 0} color="var(--lane-fleet)" />
        </Node>

        {/* Advisor */}
        <Node hover={hover('advisor')} x={ADV.x} y={ADV.y} w={ADV.w} h={ADV.h} cls={pulse ? 'pulse' : ''} icon="AI" iconBg={`var(--ap-${props.focus})`} name={`Advisor · ${props.focus}`}
          status={inc ? <span className="chip live" style={{ padding: '1px 7px' }}>drop · {i - inc.t0} min</span> : <span className="faint" style={{ fontSize: 11 }}>watching</span>}>
          {dec && dec.active ? (
            <>
              <div>
                <span className={`action-pill ${dec.rec.decision.action}`} style={{ fontSize: 13, padding: '4px 10px' }}>
                  {ACTION_LABEL[dec.rec.decision.action]}
                  {dec.rec.decision.action === 'scale_down_partial' ? ` → ${pct(dec.rec.decision.target_fleet_fraction)}` : ''}
                </span>
              </div>
              <div className="metric-line" style={{ fontFamily: 'var(--sans)', fontSize: 12 }}>
                <span className="k">cause:</span><span>{CAUSE_LABEL[dec.rec.decision.suspected_cause] ?? dec.rec.decision.suspected_cause}</span>
                <span className="k" style={{ marginLeft: 'auto' }}>{dec.rec.clock}</span>
              </div>
            </>
          ) : (
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>
              No drop in progress. The shared autoscaler follows demand
              {dec ? <> · last call {dec.rec.clock}: {ACTION_LABEL[dec.rec.decision.action].toLowerCase()}</> : null}.
            </div>
          )}
        </Node>
      </div>
      {tip && TIPS[tip.key.startsWith('edge-signon-') ? 'edge-signon' : tip.key] && (
        <TopoTip
          info={TIPS[tip.key.startsWith('edge-signon-') ? 'edge-signon' : tip.key]}
          extra={tip.key === 'advisor' ? ADVISOR_BY_APPROACH[props.focus] : undefined}
          now={nowText(tip.key)}
          x={tip.x}
          y={tip.y}
        />
      )}
    </div>
  )
}

function Lane(p: { x: number; y: number; w: number; h: number; color: string; tag: string; name: string; hover?: Hover }) {
  return (
    <div className="lane" style={{ left: p.x, top: p.y, width: p.w, height: p.h, borderColor: `color-mix(in srgb, ${p.color} 45%, transparent)`, background: `color-mix(in srgb, ${p.color} 3%, transparent)` }}>
      <div className="lane-tag tippable" {...p.hover} style={{ borderColor: `color-mix(in srgb, ${p.color} 60%, transparent)`, color: p.color }}>
        <i style={{ background: p.color }}>{p.tag}</i>
        {p.name}
      </div>
    </div>
  )
}

function Node(p: { x: number; y: number; w: number; h: number; cls?: string; icon: string; iconBg: string; name: string; status: ReactNode; children: ReactNode; hover?: Hover }) {
  return (
    <div className={`node tippable ${p.cls ?? ''}`} style={{ left: p.x, top: p.y, width: p.w, height: p.h }} {...p.hover}>
      <div className="node-head">
        <span className="node-icon" style={{ background: p.iconBg }}>{p.icon}</span>
        <span className="grow">{p.name}</span>
        {p.status}
      </div>
      {p.children}
    </div>
  )
}

function Util({ v, color }: { v: number; color: string }) {
  return (
    <div className="util" style={{ marginTop: 'auto' }}>
      <div style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} />
    </div>
  )
}
