import { useEffect, useMemo, useRef } from 'react'
import { clock, compact, int } from '../format'
import { PLATFORMS, PLATFORM_LABEL, type ApproachCode, type RunData, type ScenarioData } from '../types'
import { AXIS, tooltipBase, useEChart } from './useEChart'

const PCOL: Record<string, string> = { console_a: '#338ced', console_b: '#e76624', pc: '#00a888' }
const APCOL: Record<ApproachCode, string> = { A: '#9887ef', B: '#d28e05', C: '#e24d8b', H: '#8a90ab' }
const AP_NAME: Record<ApproachCode, string> = { A: 'A rules', B: 'B forecast', C: 'C agent', H: 'H hold' }

export default function PopulationChart(props: {
  scenario: ScenarioData
  runs: Partial<Record<ApproachCode, RunData>>
  focus: ApproachCode
  compare: boolean
  t: number
  pps: number
}) {
  const { scenario, runs, focus, compare, t, pps } = props
  const { el, chart } = useEChart()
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
        ...scenario.calendar.filter((e) => e.t > x0 && e.t < x1).map((e) => ({ xAxis: e.t, name: e.text, lineStyle: { color: 'rgba(139,124,246,0.55)', type: 'dashed' as const } })),
      ]
      const series: object[] = []
      if (!compare) {
        PLATFORMS.forEach((p, k) =>
          series.push({
            name: PLATFORM_LABEL[p], type: 'line', stack: 'pop', symbol: 'none', smooth: false, data: xs(run.series[`pop_${p}`]),
            lineStyle: { width: 1.2, color: PCOL[p] }, itemStyle: { color: PCOL[p] },
            areaStyle: { color: PCOL[p], opacity: 0.42 - k * 0.04 }, emphasis: { disabled: true }, z: 2,
          }),
        )
        series.push({
          name: 'Capacity', type: 'line', step: 'end', symbol: 'none', data: xs(run.series.active, (v) => v * pps),
          lineStyle: { width: 2, color: '#e9ebf8' }, itemStyle: { color: '#e9ebf8' }, z: 4,
        })
      } else {
        series.push({
          name: `Players (${AP_NAME[focus]})`, type: 'line', symbol: 'none',
          data: xs(run.series.pop_console_a.map((_, k) => PLATFORMS.reduce((a, p) => a + run.series[`pop_${p}`][k], 0))),
          lineStyle: { width: 1, color: '#6d7296' }, itemStyle: { color: '#6d7296' }, areaStyle: { color: 'rgba(163,168,199,0.12)' }, z: 2,
        })
        codes.forEach((code) =>
          series.push({
            name: `Capacity ${AP_NAME[code]}`, type: 'line', step: 'end', symbol: 'none', data: xs(runs[code]!.series.active, (v) => v * pps),
            lineStyle: { width: 2, color: APCOL[code], type: code === 'H' ? 'dashed' : 'solid' }, itemStyle: { color: APCOL[code] }, z: 4,
          }),
        )
      }
      series.push({
        name: 'Typical day (forecast)', type: 'line', symbol: 'none', data: static_.forecast.filter(([k]) => k >= x0 && k <= x1),
        lineStyle: { width: 1.2, color: '#8a90ab', type: [4, 4] }, itemStyle: { color: '#8a90ab' }, z: 3, silent: true,
        markArea: { silent: true, itemStyle: { color: 'rgba(229,72,77,0.10)' }, label: { color: '#ff9a9d', fontSize: 10, position: 'insideTop' }, data: incidents },
        markLine: {
          silent: true, symbol: 'none', animation: false,
          label: { color: AXIS.ink2, fontSize: 10, formatter: '{b}', position: 'insideEndTop' },
          data: [...marks, { xAxis: t, name: clock(t), lineStyle: { color: '#a99cff', width: 1.5, type: 'solid' as const }, label: { color: '#c3bbff', position: 'end' as const } }],
        },
      })
      c.setOption(
        {
          animation: false,
          grid: { left: 52, right: 18, top: 14, bottom: 26 },
          tooltip: {
            ...tooltipBase, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: 'rgba(255,255,255,0.3)' } },
            formatter: (ps: { seriesName: string; value: [number, number]; color: string }[]) => {
              if (!ps.length) return ''
              const x = ps[0].value[0]
              const rows = ps
                .filter((p) => p.value[1] != null)
                .map((p) => `<div style="display:flex;gap:10px;justify-content:space-between"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${p.color};margin-right:6px"></i>${p.seriesName}</span><b style="font-family:var(--mono)">${int(p.value[1])}</b></div>`)
              return `<div style="font-family:var(--mono);color:#a3a8c7;margin-bottom:4px">${clock(x)}</div>${rows.join('')}`
            },
          },
          xAxis: {
            type: 'value', min: x0, max: x1, interval: 60,
            axisLabel: { color: AXIS.ink3, fontSize: 10, formatter: (v: number) => clock(v) },
            axisLine: { lineStyle: { color: AXIS.base } }, splitLine: { show: false }, axisTick: { show: false },
          },
          yAxis: {
            type: 'value', min: 0,
            axisLabel: { color: AXIS.ink3, fontSize: 10, formatter: (v: number) => compact(v) },
            splitLine: { lineStyle: { color: AXIS.grid } },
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
  }, [t, run, runs, compare, focus, scenario, static_, chart, pps, codes])

  return (
    <>
      <div className="panel-head">
        <span className="title">Concurrent players</span>
        <span className="spacer" />
        <span className="legend">
          {!compare ? (
            <>
              {PLATFORMS.map((p) => (
                <span key={p}><i className="swatch" style={{ background: PCOL[p] }} />{PLATFORM_LABEL[p]}</span>
              ))}
              <span><i className="line" style={{ borderColor: '#e9ebf8' }} />capacity</span>
            </>
          ) : (
            <>
              <span><i className="swatch" style={{ background: 'rgba(163,168,199,0.35)' }} />players ({AP_NAME[focus]})</span>
              {codes.map((c) => (
                <span key={c}><i className={`line ${c === 'H' ? 'dashed' : ''}`} style={{ borderColor: APCOL[c] }} />{AP_NAME[c]} capacity</span>
              ))}
            </>
          )}
          <span><i className="line dashed" style={{ borderColor: '#8a90ab' }} />typical day</span>
          <span><i className="swatch" style={{ background: 'rgba(229,72,77,0.35)' }} />drop detected</span>
        </span>
      </div>
      <div className="panel-body">
        <div className="chart" ref={el} />
      </div>
    </>
  )
}
