export const clock = (t: number) => {
  const m = Math.max(0, Math.floor(t))
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

const nf = new Intl.NumberFormat('en-US')
export const int = (v: number) => nf.format(Math.round(v))

/** Compact number: 950,123 -> 950k, 12,499,351 -> 12.5M */
export function compact(v: number) {
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`
  if (a >= 1e4) return `${Math.round(v / 1e3)}k`
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`
  return `${Math.round(v)}`
}

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`

export const ACTION_LABEL: Record<string, string> = {
  hold: 'HOLD',
  scale_down_partial: 'SCALE DOWN PARTLY',
  scale_down_full: 'SCALE DOWN FULLY',
}

export const CAUSE_LABEL: Record<string, string> = {
  expected_decline: 'Expected decline',
  provider_outage: 'Platform-provider outage',
  platform_fault: 'Our platform-specific fault',
  global_fault: 'Our global service fault',
  demand_shift: 'Sustained demand shift',
  unknown: 'Unknown',
}

export const TOOL_LABEL: Record<string, string> = {
  get_upstream_status: 'upstream status',
  get_service_health: 'service health',
  get_calendar: 'event calendar',
  get_forecast: 'forecast',
  get_signon_breakdown: 'sign-on breakdown',
  get_recent_population: 'recent population',
  find_similar_windows: 'similar postmortems',
  search_knowledge: 'search runbooks + postmortems',
}

/** Display names for knowledge ids: past drops H:nnn are postmortems (PM:nnn), ops notes N:nn are runbooks (RB:nn).
 *  The logged data keeps the original ids; this only changes what the page shows. */
export const docIds = (s: string) => s.replace(/\bH:(\d{3})\b/g, 'PM:$1').replace(/\bN:?(\d{2})\b/g, 'RB:$1')
export const docKind = (id: string) => (id.startsWith('H:') ? 'Postmortem (past drop)' : id.startsWith('N:') ? 'Runbook (ops note)' : '')
