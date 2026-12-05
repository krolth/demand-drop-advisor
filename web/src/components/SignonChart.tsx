import { useEffect } from 'react'
import { clock, compact, int } from '../format'
import type { RunData } from '../types'
import { usePalette } from '../theme'
import { swatchHtml, tooltipBase, useEChart } from './useEChart'

const WINDOW = 60

const SERIES = [
  { key: 'ok', name: 'Admitted', color: 'good' },
  { key: 'failed_cap', name: 'Rejected, no capacity', color: 'bad' },
  { key: 'failed_up', name: "Can't reach us (outage)", color: 'ink3' },
] as const

export default function SignonChart({ run, t }: { run: RunData; t: number }) {
  const { el, chart } = useEChart()
  const P = usePalette()

  useEffect(() => {
    const c = chart.current
    if (!c) return
    const lo = Math.max(0, t - WINDOW + 1)
    const xs: number[] = []
    for (let k = lo; k <= t && k < run.series.ok.length; k++) xs.push(k)
    const s = run.series
    c.setOption(
      {
        animation: false,
        grid: { left: 52, right: 18, top: 12, bottom: 24 },
        tooltip: {
          ...tooltipBase(P), trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: P.grid } },
          formatter: (ps: { seriesName: string; value: number; color: string; dataIndex: number }[]) => {
            if (!ps.length) return ''
            const k = xs[ps[0].dataIndex]
            return `<div style="font-family:var(--mono);color:${P.ink2};margin-bottom:4px">${clock(k)}</div>` +
              ps.map((p) => `<div style="display:flex;gap:10px;justify-content:space-between"><span>${swatchHtml(p.color)}${p.seriesName}</span><b style="font-family:var(--mono)">${int(p.value)}</b></div>`).join('')
          },
        },
        xAxis: {
          type: 'category', data: xs.map(clock), boundaryGap: true,
          axisLabel: { color: P.ink3, fontSize: 10, interval: 9 }, axisLine: { lineStyle: { color: P.axis } }, axisTick: { show: false },
        },
        yAxis: { type: 'value', min: 0, axisLabel: { color: P.ink3, fontSize: 10, formatter: (v: number) => compact(v) }, splitLine: { lineStyle: { color: P.grid } } },
        series: [
          ...SERIES.map((d) => ({
            name: d.name, type: 'bar', stack: 'att', barCategoryGap: '18%', data: xs.map((k) => s[d.key][k]),
            itemStyle: { color: P[d.color], borderRadius: d.key === 'failed_up' ? [2, 2, 0, 0] : 0 },
          })),
          {
            name: 'Retrying (queued)', type: 'line', symbol: 'none', data: xs.map((k) => s.queued[k]),
            lineStyle: { color: P.warn, width: 2 }, itemStyle: { color: P.warn }, z: 5,
          },
        ],
      },
      { notMerge: true },
    )
  }, [t, run, chart, P])

  return (
    <>
      <div className="panel-head">
        <span className="title">Sign-ons per minute</span>
        <span>· last {WINDOW} min</span>
        <span className="spacer" />
        <span className="legend">
          {SERIES.map((d) => (
            <span key={d.key}><i className="swatch" style={{ background: P[d.color] }} />{d.name}</span>
          ))}
          <span><i className="line" style={{ borderColor: P.warn }} />retrying</span>
        </span>
      </div>
      <div className="panel-body">
        <div className="chart" ref={el} />
      </div>
    </>
  )
}
