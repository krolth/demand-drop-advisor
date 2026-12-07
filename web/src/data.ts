import type { ApproachCode, CModel, Change, IndexData, RunData, ScenarioData } from './types'

const BASE = `${import.meta.env.BASE_URL}data`

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}/${path}`, { cache: "no-cache" }) // revalidate: data changes after every export
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return (await res.json()) as T
}

export const loadIndex = () => getJson<IndexData>('index.json')

export interface CPick { model: CModel; run: number }

/** Which model and run to show for C: the requested one when it exists, else the first model on its median run. */
export function pickC(index: IndexData, id: string, model?: string | null, run?: number | null): CPick | null {
  const c = index.scenarios.find((s) => s.id === id)?.approaches.find((a) => a.code === 'C')
  if (!c?.models?.length) return null
  const m = c.models.find((x) => x.key === model) ?? c.models[0]
  const r = run != null && m.runs.some((x) => x.run === run) ? run : m.median_run
  return { model: m, run: r }
}

export const loadC = (id: string, pick: CPick) => getJson<RunData>(`${id}/C_${pick.model.key}_${pick.run}.json`)

export async function loadScenario(index: IndexData, id: string, pick: CPick | null) {
  const meta = index.scenarios.find((s) => s.id === id)
  if (!meta) throw new Error(`unknown scenario ${id}`)
  const scenario = await getJson<ScenarioData>(`${id}/scenario.json`)
  const runs: Partial<Record<ApproachCode, RunData>> = {}
  await Promise.all(
    meta.approaches.map(async (a) => {
      if (a.code === 'C') {
        if (pick) runs.C = await loadC(id, pick)
      } else runs[a.code] = await getJson<RunData>(`${id}/${a.code}_${a.runs[0]}.json`)
    }),
  )
  return { scenario, runs }
}

/** Value of a run-length-encoded series at minute t. */
export function at<T>(changes: Change<T>[], t: number): T {
  let v = changes[0][1]
  for (const [ct, cv] of changes) {
    if (ct > t) break
    v = cv
  }
  return v
}

/** The decision in force at minute t (the latest one at or before t, inside the same incident). */
export function decisionAt(run: RunData, t: number) {
  let cur = null
  for (const d of run.decisions) {
    if (d.t > t) break
    cur = d
  }
  if (!cur) return null
  const inc = run.incidents.find((i) => i.t0 <= cur!.t && cur!.t < i.t_end)
  const active = inc ? t < inc.t_end : false
  return { rec: cur, incident: inc ?? null, active }
}

export function incidentAt(run: RunData, t: number) {
  return run.incidents.find((i) => i.t0 <= t && t < i.t_end) ?? null
}
