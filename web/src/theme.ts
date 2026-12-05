import { createContext, useContext } from 'react'
import type { ApproachCode, Platform } from './types'

export type Mode = 'light' | 'dark'

/** Colors that canvas and ECharts need as literal values (CSS custom properties cover the DOM). */
export interface Palette {
  mode: Mode
  ink: string
  ink2: string
  ink3: string
  grid: string
  axis: string
  surface: string
  accent: string
  accentSoft: string
  platform: Record<Platform, string>
  approach: Record<ApproachCode, string>
  good: string
  bad: string
  warn: string
  serious: string
  idleRGB: string // rgb triplet for idle edges
  fleet: string
  fleetRGB: string
  tooltipBg: string
  tooltipBorder: string
  tooltipShadow: string
  shadeFuture: string
  badText: string
  ghost: string
  particleGlow: number
}

// Categorical sets validated with the dataviz palette checker on each surface (light #ffffff, dark #12152a).
export const PALETTES: Record<Mode, Palette> = {
  light: {
    mode: 'light',
    ink: '#171a2e', ink2: '#5b6083', ink3: '#8a8fae', grid: 'rgba(23,26,46,0.07)', axis: 'rgba(23,26,46,0.22)', surface: '#ffffff',
    accent: '#6a4ce2', accentSoft: 'rgba(106,76,226,0.14)',
    platform: { console_a: '#257de0', console_b: '#f47230', pc: '#00b894' },
    approach: { A: '#6a4ce2', B: '#d28e05', C: '#e24d8b', H: '#8a8fae' },
    good: '#0aac23', bad: '#dc3c3d', warn: '#e09a00', serious: '#f18a59',
    idleRGB: '106,76,226', fleet: '#d4870f', fleetRGB: '212,135,15',
    tooltipBg: 'rgba(255,255,255,0.98)', tooltipBorder: 'rgba(23,26,46,0.12)', tooltipShadow: '0 8px 30px rgba(23,26,46,0.14)',
    shadeFuture: 'rgba(244,245,250,0.65)', badText: '#b42324', ghost: 'rgba(23,26,46,0.07)', particleGlow: 0,
  },
  dark: {
    mode: 'dark',
    ink: '#e9ebf8', ink2: '#a3a8c7', ink3: '#6d7296', grid: 'rgba(255,255,255,0.06)', axis: 'rgba(255,255,255,0.18)', surface: '#12152a',
    accent: '#a99cff', accentSoft: 'rgba(139,124,246,0.18)',
    platform: { console_a: '#338ced', console_b: '#e76624', pc: '#00a888' },
    approach: { A: '#9887ef', B: '#d28e05', C: '#e24d8b', H: '#8a90ab' },
    good: '#22b844', bad: '#e5484d', warn: '#fbb315', serious: '#f18a59',
    idleRGB: '139,124,246', fleet: '#e8a23b', fleetRGB: '232,162,59',
    tooltipBg: 'rgba(16,19,42,0.96)', tooltipBorder: 'rgba(255,255,255,0.14)', tooltipShadow: '0 8px 30px rgba(0,0,0,0.45)',
    shadeFuture: 'rgba(10,12,24,0.45)', badText: '#ff9a9d', ghost: 'rgba(255,255,255,0.045)', particleGlow: 6,
  },
}

export const ThemeContext = createContext<Palette>(PALETTES.light)
export const usePalette = () => useContext(ThemeContext)

/** "#rrggbb" -> "r,g,b" for rgba() strings in canvas code. */
export function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`
}
