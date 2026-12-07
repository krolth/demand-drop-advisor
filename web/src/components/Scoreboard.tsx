import { compact, int } from '../format'
import type { ApproachCode, IndexData, RunData, ScenarioData } from '../types'
import type { CPick } from '../data'

const AP_COL: Record<ApproachCode, string> = { A: 'var(--ap-A)', B: 'var(--ap-B)', C: 'var(--ap-C)', H: 'var(--ap-H)' }

/** Running cost and unserved players come from each run's own cumulative series; regret is the logged full-day score. */
export default function Scoreboard(props: {
  index: IndexData
  scenario: ScenarioData
  runs: Partial<Record<ApproachCode, RunData>>
  focus: ApproachCode
  compare: boolean
  cPick: CPick | null
  t: number
  onFocus: (c: ApproachCode) => void
}) {
  const { index, scenario, runs, focus, t } = props
  const W = String(index.config.default_w)
  const rows = index.approaches.filter((a) => runs[a.code]).map((a) => {
    const r = runs[a.code]!
    const i = Math.min(t, r.series.cost_cum.length - 1)
    const tokens = r.decisions.reduce((acc, d) => acc + (d.meta.usage ? d.meta.usage.input_tokens + d.meta.usage.output_tokens : 0), 0)
    const meta = index.scenarios.find((s) => s.id === scenario.id)?.approaches.find((x) => x.code === a.code)
    return {
      code: a.code, label: a.label, fake: !!meta?.fake, cost: r.series.cost_cum[i], unserved: r.series.unserved_cum[i],
      regret: r.score?.regret[W] ?? null, cause: r.score?.cause_correct ?? null, tokens, nd: r.decisions.length,
    }
  })
  const maxCost = Math.max(1, ...rows.map((r) => r.cost))
  const maxUns = Math.max(1, ...rows.map((r) => r.unserved))
  const realRegrets = rows.filter((r) => !r.fake && r.regret != null).map((r) => r.regret!)
  const bestRegret = realRegrets.length ? Math.min(...realRegrets) : null
  const best = scenario.oracle?.best[W]

  return (
    <>
      <div className="panel-head">
        <span className="title">Scoreboard</span>
        <span>· running totals to {String(Math.floor(t / 60)).padStart(2, '0')}:{String(t % 60).padStart(2, '0')}</span>
        <span className="spacer" />
        <span className="legend">J = server-minutes + {W} × unserved player-minutes</span>
      </div>
      <div className="panel-body" style={{ overflow: 'auto' }}>
        <table className="score-table">
          <thead>
            <tr>
              <th>Approach</th>
              <th>Server-minutes paid</th>
              <th>Unserved player-min</th>
              <th title="Full-day regret vs the best constant policy in hindsight, from the logged run">Regret · full day</th>
              <th>Cause right?</th>
              <th>Decisions</th>
              <th>Tokens</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className={r.code === focus ? 'focus' : ''} onClick={() => props.onFocus(r.code)}>
                <td>
                  <span className="ap-name">
                    <span className="swatch" style={{ background: AP_COL[r.code] }} />
                    {r.code} · {r.label}
                    {r.code === 'C' && props.cPick && <span className="faint" style={{ fontWeight: 400 }}>· {props.cPick.model.label} · run {props.cPick.run + 1}</span>}
                    {r.fake && <span className="tag fake">FAKE</span>}
                  </span>
                </td>
                <td>
                  <span className="bar-cell mono">
                    {compact(r.cost)}
                    <span className="mini-bar"><div style={{ width: `${(r.cost / maxCost) * 100}%`, background: AP_COL[r.code] }} /></span>
                  </span>
                </td>
                <td>
                  <span className="bar-cell mono">
                    <span className={r.unserved > 0.5 ? 't-bad' : undefined}>{compact(r.unserved)}</span>
                    <span className="mini-bar"><div style={{ width: `${(r.unserved / maxUns) * 100}%`, background: 'var(--critical)' }} /></span>
                  </span>
                </td>
                <td className="mono" title={r.fake ? 'Fake-model runs are plumbing checks; no score is shown' : undefined}>
                  {r.fake || r.regret == null ? <span className="faint">—</span> : int(r.regret)}
                  {!r.fake && r.regret != null && r.regret === bestRegret && <span className="tag best" style={{ marginLeft: 6 }}>LOWEST</span>}
                  {r.code === 'C' && !r.fake && props.cPick && props.cPick.model.runs.length > 1 && props.cPick.model.mean_regret != null && (
                    <span className="faint" style={{ marginLeft: 6, fontSize: 11 }} title="Mean full-day regret over all of this model's runs">avg of {props.cPick.model.runs.length}: {int(props.cPick.model.mean_regret)}</span>
                  )}
                </td>
                <td>{r.code === 'C' ? (r.fake || r.cause == null ? <span className="faint">—</span> : r.cause ? <span className="verdict-ok">✓ yes</span> : <span className="verdict-bad">✗ no</span>) : <span className="faint">n/a</span>}</td>
                <td className="mono">{r.nd}</td>
                <td className="mono">{r.tokens ? compact(r.tokens) : <span className="faint">0</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="score-foot">
          {best && <span>Hindsight best ({W}): <b className="mono" style={{ color: 'var(--ink)' }}>{best.policy}</b> · J {compact(best.J)}</span>}
          <span>Regret at other weights is in the eval results.</span>
          <span className="mono">scenario {scenario.fingerprint}</span>
        </div>
      </div>
    </>
  )
}
