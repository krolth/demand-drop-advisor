export const PLATFORMS = ['console_a', 'console_b', 'pc'] as const
export type Platform = (typeof PLATFORMS)[number]

export const PLATFORM_LABEL: Record<Platform, string> = { console_a: 'Console A', console_b: 'Console B', pc: 'PC' }

export type Change<T = string> = [number, T]

export interface DecisionBody {
  action: 'hold' | 'scale_down_partial' | 'scale_down_full'
  target_fleet_fraction: number
  suspected_cause: string
  evidence_ids: string[]
  confidence: 'low' | 'medium' | 'high'
  rationale: string
}

export interface DecisionRec {
  t: number
  clock: string
  decision: DecisionBody
  snapshot: {
    drop_pct: number
    observed_players: number
    reference_players: number
    change_30m_pct: Record<string, number | null>
    minutes_since_trigger: number
    fleet_at_trigger: number
  }
  meta: {
    usage?: { input_tokens: number; output_tokens: number; llm_calls: number }
    steps?: number
    tools_called?: string[]
    cited_unseen?: string[]
    wall_s?: number
  }
}

export interface Incident {
  t0: number
  t_end: number
  clock0: string
  clock_end: string
  ref_level: number
  fleet_at_trigger: number
}

export interface Score {
  server_minutes: number
  unserved_player_minutes: number
  regret: Record<string, number>
  regret_default: number
  oracle_default: { policy: string; J: number }
  cause_correct: boolean | null
  n_decisions: number
}

export type SeriesKey =
  | `pop_${Platform}` | `att_${Platform}` | `ok_${Platform}` | `blocked_${Platform}`
  | 'attempts' | 'ok' | 'failed_cap' | 'failed_up' | 'queued'
  | 'active' | 'starting' | 'draining' | 'cost_cum' | 'unserved_cum' | 'incident'

export interface RunData {
  scenario_id: string
  approach: string
  run: number
  fake: boolean
  banner: string | null
  series: Record<SeriesKey, number[]>
  upstream: Record<Platform, Change[]>
  health: Record<string, Change[]>
  decisions: DecisionRec[]
  incidents: Incident[]
  totals: { server_minutes: number; unserved_player_minutes: number; n_decisions: number; n_incidents: number; peak_fleet: number }
  score: Score | null
  model?: { key: string; label: string; llm?: Record<string, string> }
}

/** One model behind approach C, with every run's full-day regret (from the logged score). */
export interface CModel {
  key: string
  label: string
  fake: boolean
  runs: { run: number; regret: number | null }[]
  median_run: number
  mean_regret: number | null
}

export interface ScenarioData {
  id: string
  title: string
  caption: string
  viz: boolean
  duration: number
  fingerprint: string
  hidden_cause: string
  forecast_total: number[]
  calendar: { t: number; clock: string; end: number | null; kind: string; text: string }[]
  events: { t: number; type: 'drop_start' | 'drop_end'; platform: string }[]
  oracle: {
    policies: Record<string, { server_minutes: number; unserved_player_minutes: number }>
    best: Record<string, { policy: string; J: number }>
  } | null
}

export type ApproachCode = 'A' | 'B' | 'C' | 'H'

export interface IndexData {
  config: {
    players_per_server: number
    spin_up_min: number
    max_starts_per_min: number
    default_w: number
    sensitivity_w: number[]
    config_fingerprint: string
  }
  approaches: { code: ApproachCode; name: string; label: string }[]
  scenarios: {
    id: string
    title: string
    caption: string
    viz: boolean
    approaches: { code: ApproachCode; runs: number[]; fake: boolean; models?: CModel[] }[]
  }[]
}
