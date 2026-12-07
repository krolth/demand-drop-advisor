import { useEffect, useMemo, useRef } from 'react'
import { clock, compact, int } from '../format'
import { PLATFORMS, PLATFORM_LABEL, type ApproachCode, type RunData, type ScenarioData } from '../types'
import { rgb, usePalette } from '../theme'
import { swatchHtml, tooltipBase, useEChart } from './useEChart'
const AP_NAME: Record<ApproachCode, string> = { A: 'A rules', B: 'B forecast', C: 'C agent', H: 'H hold' }

export default function PopulationChart(props: {
  scenario: ScenarioData
  runs: Partial<Record<ApproachCode, RunData>>
  focus: ApproachCode
  /** true: stacked players per platform with the focused approach's capacity; false: players plus every approach's capacity */
  breakdown: boolean
  /** all four approaches at equal weight, none highlighted */
  compare?: boolean
  onFocus?: (c: ApproachCode) => void
  t: number
  pps: number
}) {
  const { scenario, runs, focus, breakdown, compare = false, t, pps } = props
  const { el, chart } = useEChart()
  const P = usePalette()
  const PCOL = P.platform
  const APCOL = P.approach
  const run = runs[focus]!
  const lastDraw = useRef(0)
  const pending = useRef<number | null>(null)
  const codes = (['A', 'B', 'C', 'H'] as ApproachCode[]).filter((c) => runs[c])

  const static_ = useMemo(() => {
    const forecast = scenario.forecast_total.map((v, k) => [k, v] as [number, number])
    return { forecast }
  }, [scenario])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    const draw = () => {
      lastDraw.current = performance.now()
      pending.current = null
      const n = Math.min(t + 1, run.series.active.length)
      // rolling window: 4 hours back and 1 hour ahead (the timeline above shows the whole day)
      const x0 = Math.max(0, Math.min(t - 240, scenario.duration - 300))
      const x1 = Math.min(scenario.duration, x0 + 300)
      const xs = (arr: number[], f = (v: number) => v) => {
        const out: [number, number][] = []
        for (let k = x0; k < n; k++) out.push([k, f(arr[k])])
        return out
      }
      const incidents = run.incidents.filter((inc) => inc.t0 <= t && inc.t_end >= x0).map((inc) => [{ xAxis: Math.max(inc.t0, x0), name: 'drop' }, { xAxis: Math.min(inc.t_end, t) }])
      const marks = [
        ...calendarMarks(scenario.calendar).filter((e) => e.t > x0 && e.t < x1).map((e) => ({
          xAxis: e.t, name: e.label,
          lineStyle: { color: P.ink, opacity: 0.7, width: 1.2, type: 'dashed' as const },
          // horizontal tag hanging right from the top of the line, so it reads at a glance
          label: {
            position: 'end' as const, align: 'left' as const, verticalAlign: 'top' as const, distance: [0, -4],
            color: P.ink, backgroundColor: P.surface, borderColor: P.ink, borderWidth: 1.2, borderRadius: 4, padding: [3, 7], fontSize: 11, fontWeight: 600 as const,
          },
        })),
      ]
      const series: object[] = []
      if (breakdown) {
        PLATFORMS.forEach((p, k) =>
          series.push({
            name: PLATFORM_LABEL[p], type: 'line', stack: 'pop', symbol: 'none', smooth: false, data: xs(run.series[`pop_${p}`]),
            lineStyle: { width: 1.2, color: PCOL[p] }, itemStyle: { color: PCOL[p] },
            areaStyle: { color: PCOL[p], opacity: (P.mode === 'light' ? 0.3 : 0.42) - k * 0.04 }, emphasis: { disabled: true }, z: 2,
          }),
        )
        series.push({
          name: 'Capacity', type: 'line', step: 'end', symbol: 'none', data: xs(run.series.active, (v) => v * pps),
          lineStyle: { width: 2, color: P.ink }, itemStyle: { color: P.ink }, z: 4,
        })
      } else {
        series.push({
          name: `Players (${AP_NAME[focus]})`, type: 'line', symbol: 'none',
          data: xs(run.series.pop_console_a.map((_, k) => PLATFORMS.reduce((a, p) => a + run.series[`pop_${p}`][k], 0))),
          lineStyle: { width: 1, color: P.ink3 }, itemStyle: { color: P.ink3 }, areaStyle: { color: P.ink3, opacity: 0.14 }, z: 2,
        })
        // the selected approach pops; the others stay visible but faded, like a Grafana series highlight
        codes.forEach((code) => {
          const on = !compare && code === focus
          series.push({
            name: `Capacity ${AP_NAME[code]}`, type: 'line', step: 'end', symbol: 'none', data: xs(runs[code]!.series.active, (v) => v * pps),
            lineStyle: { width: on ? 3 : compare ? 2 : 1.5, opacity: on || compare ? 1 : 0.35, color: APCOL[code], type: code === 'H' ? 'dashed' : 'solid' },
            itemStyle: { color: APCOL[code] }, z: on ? 6 : 4,
          })
        })
      }
      series.push({
        name: 'Typical day (forecast)', type: 'line', symbol: 'none', data: static_.forecast.filter(([k]) => k >= x0 && k <= x1),
        lineStyle: { width: 1.2, color: P.ink3, type: [4, 4] }, itemStyle: { color: P.ink3 }, z: 3, silent: true,
        markArea: { silent: true, itemStyle: { color: `rgba(${rgb(P.bad)},${P.mode === 'light' ? 0.07 : 0.1})` }, label: { color: P.badText, fontSize: 10, position: 'insideTop' }, data: incidents },
        markLine: {
          silent: true, symbol: 'none', animation: false,
          label: { color: P.ink2, fontSize: 10, formatter: '{b}', position: 'insideEndTop' },
          data: [{ xAxis: t, name: clock(t), lineStyle: { color: P.accent, width: 1.5, type: 'solid' as const }, label: { color: P.accent, position: 'end' as const } }],
        },
      })
      // calendar tags on their own top layer so drop shading and the now-line never cover the text
      series.push({ name: 'calendar', type: 'line', data: [], silent: true, z: 10, zlevel: 1, markLine: { silent: true, symbol: 'none', animation: false, label: { formatter: '{b}' }, data: marks } })
      c.setOption(
        {
          animation: false,
          grid: { left: 52, right: 18, top: 14, bottom: 26 },
          tooltip: {
            ...tooltipBase(P), trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: P.axis } },
            formatter: (ps: { seriesName: string; value: [number, number]; color: string }[]) => {
              if (!ps.length) return ''
              const x = ps[0].value[0]
              const rows = ps
                .filter((p) => p.value[1] != null)
                .map((p) => `<div style="display:flex;gap:10px;justify-content:space-between"><span>${swatchHtml(p.color)}${p.seriesName}</span><b style="font-family:var(--mono)">${int(p.value[1])}</b></div>`)
              return `<div style="font-family:var(--mono);color:${P.ink2};margin-bottom:4px">${clock(x)}</div>${rows.join('')}`
            },
          },
          xAxis: {
            type: 'value', min: x0, max: x1, interval: 60,
            axisLabel: { color: P.ink3, fontSize: 10, formatter: (v: number) => clock(v) },
            axisLine: { lineStyle: { color: P.axis } }, splitLine: { show: false }, axisTick: { show: false },
          },
          yAxis: {
            type: 'value', min: 0,
            axisLabel: { color: P.ink3, fontSize: 10, formatter: (v: number) => compact(v) },
            splitLine: { lineStyle: { color: P.grid } },
          },
          series,
        },
        { notMerge: true },
      )
    }
    // throttle to ~12 redraws per second
    const since = performance.now() - lastDraw.current
    if (since > 80) draw()
    else if (pending.current == null) pending.current = window.setTimeout(draw, 80 - since)
    return () => {
      if (pending.current != null) {
        clearTimeout(pending.current)
        pending.current = null
      }
    }
  }, [t, run, runs, breakdown, compare, focus, scenario, static_, chart, pps, codes, P, PCOL, APCOL])

  return (
    <>
      <div className="panel-head">
        <span className="title">{breakdown ? 'Players by platform' : 'Players and servers'}</span>
        <span className="spacer" />
        <span className="legend">
          {breakdown ? (
            <>
              {PLATFORMS.map((p) => (
                <span key={p}><i className="swatch" style={{ background: PCOL[p] }} />{PLATFORM_LABEL[p]}</span>
              ))}
              <span><i className="line" style={{ borderColor: 'var(--ink)' }} />capacity · {AP_NAME[focus]}</span>
            </>
          ) : (
            <>
              <span title={`Players online under ${AP_NAME[focus]}`}><i className="swatch" style={{ background: 'var(--ink-3)', opacity: 0.4 }} />players{compare && <span className="faint">&nbsp;({focus})</span>}</span>
              <span className="faint">servers:</span>
              {codes.map((c) => (
                <button key={c} className={`legend-btn ${c === focus && !compare ? 'on' : compare ? 'all' : ''}`} onClick={() => props.onFocus?.(c)} title={`Highlight ${AP_NAME[c]}: server capacity, players and decisions`}>
                  <i className={`line ${c === 'H' ? 'dashed' : ''}`} style={{ borderColor: APCOL[c] }} />{c}<span className="ap-long">{AP_NAME[c].slice(1)}</span>
                </button>
              ))}
            </>
          )}
          <span><i className="line dashed" style={{ borderColor: 'var(--ink-3)' }} />typical day</span>
          <span><i className="swatch" style={{ background: 'var(--critical)', opacity: 0.3 }} />drop</span>
        </span>
      </div>
      <div className="panel-body">
        <div className="chart" ref={el} />
      </div>
    </>
  )
}

/** Display labels for calendar markers. The raw calendar text is what the agent reads (frozen), so only the chart wording changes here. */
function calendarMarks(cal: { t: number; clock: string; end: number | null; text: string }[]) {
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const out: { t: number; label: string }[] = []
  for (const e of cal) {
    // "Weekend event: ends 22:00" -> "Weekend event"; "Planned maintenance from 22:00" -> "Planned maintenance"
    const name = e.text.replace(/ (from|at) \d\d:\d\d$/, '').replace(/:.*$/, '').trim()
    const starts = e.end != null || e.text !== name
    out.push({ t: e.t, label: starts ? `${name} starts at ${e.clock}` : `${name} at ${e.clock}` })
    if (e.end != null) out.push({ t: e.end, label: `${name} ends at ${hhmm(e.end)}` })
  }
  return out
}
