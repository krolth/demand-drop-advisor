import { useEffect, useState } from 'react'
import { decisionAt, incidentAt } from '../data'
import { ACTION_LABEL, CAUSE_LABEL, TOOL_LABEL, int, pct } from '../format'
import type { ApproachCode, RunData, ScenarioData } from '../types'

export default function AdvisorPanel(props: { scenario: ScenarioData; run: RunData; focus: ApproachCode; t: number; onSeek: (t: number) => void; label: string }) {
  const { scenario, run, focus, t, onSeek } = props
  const [reveal, setReveal] = useState(false)
  useEffect(() => setReveal(false), [scenario.id])
  const dec = decisionAt(run, t)
  const inc = incidentAt(run, t)
  const d = dec?.rec
  const fakeRationale = run.fake && d?.decision.rationale.includes('FAKE')

  return (
    <>
      <div className="panel-head">
        <span className="title">Advisor</span>
        <span>· {props.label}</span>
        <span className="spacer" />
        {inc ? <span className="chip live">drop detected {inc.clock0} · {t - inc.t0} min</span> : <span className="chip">no drop in progress</span>}
      </div>
      <div className="adv">
        {!d ? (
          <div className="muted" style={{ lineHeight: 1.55 }}>
            The advisor is asked only when concurrent players fall below 85% of their 30-minute peak, then every 10 minutes until the drop ends.
            {run.decisions.length ? <> First call at <b className="mono" style={{ color: 'var(--ink)' }}>{run.decisions[0].clock}</b>.</> : ' No drop is detected in this run.'}
          </div>
        ) : (
          <>
            <div className="adv-top">
              <span className={`action-pill ${dec!.active ? d.decision.action : 'idle'}`}>
                {ACTION_LABEL[d.decision.action]}
                {d.decision.action === 'scale_down_partial' && ` to ${pct(d.decision.target_fleet_fraction)}`}
              </span>
              <span className="chip">confidence <b>{d.decision.confidence}</b></span>
              <span className="chip">cause <b>{CAUSE_LABEL[d.decision.suspected_cause] ?? d.decision.suspected_cause}</b></span>
              <span className="chip mono">{d.clock}</span>
              {!dec!.active && <span className="chip">drop ended</span>}
            </div>
            <div className="mono faint" style={{ fontSize: 11 }}>
              seen: {int(d.snapshot.observed_players)} players vs {int(d.snapshot.reference_players)} before ({d.snapshot.drop_pct}% lower) · fleet at trigger {int(d.snapshot.fleet_at_trigger)}
            </div>
            <div className={`rationale ${fakeRationale ? 'fake' : ''}`}>
              {fakeRationale ? 'Rationale withheld: this decision came from the scripted fake model (plumbing check, not evaluation data).' : d.decision.rationale}
            </div>
            {(d.decision.evidence_ids.length > 0 || focus === 'C') && (
              <div>
                <div className="sub-h">Evidence cited</div>
                <div className="ev-list">
                  {d.decision.evidence_ids.length === 0 && <span className="faint">none</span>}
                  {d.decision.evidence_ids.map((id) => (
                    <span key={id} className={`ev ${d.meta.cited_unseen?.includes(id) ? 'bad' : ''}`} title={d.meta.cited_unseen?.includes(id) ? 'Cited but never returned by a tool' : 'Returned by a tool'}>
                      {id}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {d.meta.tools_called && d.meta.tools_called.length > 0 && (
              <div>
                <div className="sub-h">
                  Tool calls · {d.meta.steps ?? '?'} steps
                  {d.meta.usage && <> · {int(d.meta.usage.input_tokens + d.meta.usage.output_tokens)} tokens</>}
                  {d.meta.wall_s != null && <> · {d.meta.wall_s}s</>}
                </div>
                <div className="tools">
                  {d.meta.tools_called.map((tool, k) => (
                    <span key={k} style={{ display: 'contents' }}>
                      <span className="tool">{TOOL_LABEL[tool] ?? tool}</span>
                      <span className="arrow">→</span>
                    </span>
                  ))}
                  <span className="tool" style={{ background: 'rgba(139,124,246,0.12)', borderColor: 'rgba(139,124,246,0.45)', color: '#c3bbff' }}>decision</span>
                </div>
              </div>
            )}
            {focus !== 'C' && (
              <div className="faint" style={{ fontSize: 11 }}>{focus === 'A' ? 'Rule: players fell, so release servers. No model, no retrieval.' : focus === 'B' ? 'Seasonal forecast with a threshold and a 30-minute grace window. No model.' : 'Reference policy: never scale down during a drop.'}</div>
            )}
          </>
        )}
        {run.decisions.length > 0 && (
          <div>
            <div className="sub-h">Decisions in this run</div>
            <div className="history">
              {run.decisions.map((x) => (
                <button key={x.t} className={`${d && x.t === d.t ? 'cur' : ''} ${x.t > t ? 'future' : ''}`} onClick={() => onSeek(x.t)} title="Jump to this decision">
                  {x.clock}
                  <span style={{ color: x.decision.action === 'hold' ? '#c3bbff' : x.decision.action === 'scale_down_full' ? '#ffb48f' : '#ffd277' }}>
                    {x.decision.action === 'hold' ? 'hold' : x.decision.action === 'scale_down_full' ? 'full' : `${pct(x.decision.target_fleet_fraction)}`}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="reveal">
          <span>Hidden ground truth</span>
          {reveal ? (
            <b style={{ color: 'var(--ink)' }}>{CAUSE_LABEL[scenario.hidden_cause] ?? scenario.hidden_cause}</b>
          ) : (
            <button onClick={() => setReveal(true)}>reveal</button>
          )}
          <span className="faint" style={{ marginLeft: 'auto', fontSize: 11 }}>never shown to the advisor</span>
        </div>
      </div>
    </>
  )
}
