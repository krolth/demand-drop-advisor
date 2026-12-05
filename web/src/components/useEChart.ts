import * as echarts from 'echarts'
import { useEffect, useRef } from 'react'
import type { Palette } from '../theme'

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


export const tooltipBase = (P: Palette) => ({
  backgroundColor: P.tooltipBg,
  borderColor: P.tooltipBorder,
  borderWidth: 1,
  padding: [8, 10],
  textStyle: { color: P.ink, fontSize: 12 },
  extraCssText: `border-radius:10px; box-shadow: ${P.tooltipShadow};`,
})

export const swatchHtml = (color: string) =>
  `<i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${color};margin-right:6px"></i>`
