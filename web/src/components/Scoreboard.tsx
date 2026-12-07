import { useState } from 'react'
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
  const [tab, setTab] = useState<'results' | 'evals'>('results')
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

  const nameCell = (r: (typeof rows)[number]) => (
    <td>
      <span className="ap-name">
        <span className="swatch" style={{ background: AP_COL[r.code] }} />
        {r.code} · {r.label}
        {r.code === 'C' && props.cPick && <span className="faint" style={{ fontWeight: 400 }}>· {props.cPick.model.label} · run {props.cPick.run + 1}</span>}
        {r.fake && <span className="tag fake">FAKE</span>}
      </span>
    </td>
  )
  const regretCell = (r: (typeof rows)[number], withAvg: boolean) => (
    <td className="mono" title={r.fake ? 'Fake-model runs are plumbing checks; no score is shown' : undefined}>
      {r.fake || r.regret == null ? <span className="faint">—</span> : int(r.regret)}
      {!r.fake && r.regret != null && r.regret === bestRegret && <span className="tag best" style={{ marginLeft: 6 }}>BEST</span>}
      {withAvg && r.code === 'C' && !r.fake && props.cPick && props.cPick.model.runs.length > 1 && props.cPick.model.mean_regret != null && (
        <span className="faint" style={{ marginLeft: 6, fontSize: 11 }} title="Mean full-day regret over all of this model's runs">avg of {props.cPick.model.runs.length}: {int(props.cPick.model.mean_regret)}</span>
      )}
    </td>
  )
  const clockNow = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`

  return (
    <>
      <div className="panel-head">
        <span className="title">Scoreboard</span>
        <div className="seg score-tabs" role="tablist" aria-label="Scoreboard view">
          <button role="tab" aria-selected={tab === 'results'} className={tab === 'results' ? 'on' : ''} onClick={() => setTab('results')}>Results</button>
          <button role="tab" aria-selected={tab === 'evals'} className={tab === 'evals' ? 'on' : ''} onClick={() => setTab('evals')}>Agent evals</button>
        </div>
        <span className="sub">{tab === 'results' ? `· running totals to ${clockNow} · lower is better in every column` : '· for graders: scoring detail and agent cost'}</span>
        <span className="spacer" />
        {tab === 'evals' && <span className="legend">J = server-minutes + {W} × unserved player-minutes</span>}
      </div>
      <div className="panel-body" style={{ overflow: 'auto' }}>
        {tab === 'results' ? (
          <table className="score-table">
            <thead>
              <tr>
                <th>Approach</th>
                <th title="Server-minutes paid for so far. The data has no price per server, so this is not in dollars.">Cost <span className="th-unit">server-min ↓</span></th>
                <th title="Player-minutes lost: players who wanted to play but could not get onto a server">Players lost <span className="th-unit">player-min ↓</span></th>
                <th title="Full-day extra cost compared with the best fixed policy in hindsight. 0 is best; it can be negative when an advisor beats that fixed policy.">Extra cost vs best <span className="th-unit">full day ↓</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code} className={r.code === focus && !props.compare ? 'focus' : ''} onClick={() => props.onFocus(r.code)}>
                  {nameCell(r)}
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
                  {regretCell(r, false)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <>
            <table className="score-table">
              <thead>
                <tr>
                  <th>Approach</th>
                  <th title="Full-day regret vs the best constant policy in hindsight, from the logged run">Regret · full day</th>
                  <th>Cause right?</th>
                  <th>Decisions</th>
                  <th>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.code} className={r.code === focus && !props.compare ? 'focus' : ''} onClick={() => props.onFocus(r.code)}>
                    {nameCell(r)}
                    {regretCell(r, true)}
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
          </>
        )}
      </div>
    </>
  )
}
