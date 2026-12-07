import type { ApproachCode, Change, IndexData, RunData, ScenarioData } from './types'

const BASE = `${import.meta.env.BASE_URL}data`

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}/${path}`, { cache: "no-cache" }) // revalidate: data changes after every export
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return (await res.json()) as T
}

export const loadIndex = () => getJson<IndexData>('index.json')

export async function loadScenario(index: IndexData, id: string) {
  const meta = index.scenarios.find((s) => s.id === id)
  if (!meta) throw new Error(`unknown scenario ${id}`)
  const scenario = await getJson<ScenarioData>(`${id}/scenario.json`)
  const runs: Partial<Record<ApproachCode, RunData>> = {}
  await Promise.all(
    meta.approaches.map(async (a) => {
      runs[a.code] = await getJson<RunData>(`${id}/${a.code}_${a.runs[0]}.json`)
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
