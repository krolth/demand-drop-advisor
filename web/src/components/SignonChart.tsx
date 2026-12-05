import { useEffect } from 'react'
import { clock, compact, int } from '../format'
import type { RunData } from '../types'
import { AXIS, tooltipBase, useEChart } from './useEChart'

const WINDOW = 60

const SERIES = [
  { key: 'ok', name: 'Admitted', color: '#22b844' },
  { key: 'failed_cap', name: 'Rejected, no capacity', color: '#e5484d' },
  { key: 'failed_up', name: "Can't reach us (outage)", color: '#8a90ab' },
] as const

export default function SignonChart({ run, t }: { run: RunData; t: number }) {
  const { el, chart } = useEChart()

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
          ...tooltipBase, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } },
          formatter: (ps: { seriesName: string; value: number; color: string; dataIndex: number }[]) => {
            if (!ps.length) return ''
            const k = xs[ps[0].dataIndex]
            return `<div style="font-family:var(--mono);color:#a3a8c7;margin-bottom:4px">${clock(k)}</div>` +
              ps.map((p) => `<div style="display:flex;gap:10px;justify-content:space-between"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${p.color};margin-right:6px"></i>${p.seriesName}</span><b style="font-family:var(--mono)">${int(p.value)}</b></div>`).join('')
          },
        },
        xAxis: {
          type: 'category', data: xs.map(clock), boundaryGap: true,
          axisLabel: { color: AXIS.ink3, fontSize: 10, interval: 9 }, axisLine: { lineStyle: { color: AXIS.base } }, axisTick: { show: false },
        },
        yAxis: { type: 'value', min: 0, axisLabel: { color: AXIS.ink3, fontSize: 10, formatter: (v: number) => compact(v) }, splitLine: { lineStyle: { color: AXIS.grid } } },
        series: [
          ...SERIES.map((d) => ({
            name: d.name, type: 'bar', stack: 'att', barCategoryGap: '18%', data: xs.map((k) => s[d.key][k]),
            itemStyle: { color: d.color, borderRadius: d.key === 'failed_up' ? [2, 2, 0, 0] : 0 },
          })),
          {
            name: 'Retrying (queued)', type: 'line', symbol: 'none', data: xs.map((k) => s.queued[k]),
            lineStyle: { color: '#fbb315', width: 2 }, itemStyle: { color: '#fbb315' }, z: 5,
          },
        ],
      },
      { notMerge: true },
    )
  }, [t, run, chart])

  return (
    <>
      <div className="panel-head">
        <span className="title">Sign-ons per minute</span>
        <span>· last {WINDOW} min</span>
        <span className="spacer" />
        <span className="legend">
          {SERIES.map((d) => (
            <span key={d.key}><i className="swatch" style={{ background: d.color }} />{d.name}</span>
          ))}
          <span><i className="line" style={{ borderColor: '#fbb315' }} />retrying</span>
        </span>
      </div>
      <div className="panel-body">
        <div className="chart" ref={el} />
      </div>
    </>
  )
}
