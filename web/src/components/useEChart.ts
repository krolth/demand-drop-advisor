import * as echarts from 'echarts'
import { useEffect, useRef } from 'react'

/** Mount an ECharts instance in a div and keep it sized. Returns refs to the element and instance. */
export function useEChart() {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  useEffect(() => {
    if (!el.current) return
    const c = echarts.init(el.current, undefined, { renderer: 'canvas' })
    chart.current = c
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [])
  return { el, chart }
}

export const AXIS = {
  ink2: '#a3a8c7',
  ink3: '#6d7296',
  grid: 'rgba(255,255,255,0.06)',
  base: 'rgba(255,255,255,0.18)',
}

export const tooltipBase = {
  backgroundColor: 'rgba(16,19,42,0.96)',
  borderColor: 'rgba(255,255,255,0.14)',
  borderWidth: 1,
  padding: [8, 10],
  textStyle: { color: '#e9ebf8', fontSize: 12 },
  extraCssText: 'border-radius:10px; box-shadow: 0 8px 30px rgba(0,0,0,0.45);',
}
