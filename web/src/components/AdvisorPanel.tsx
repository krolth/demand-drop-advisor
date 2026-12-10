import { useEffect, useState } from 'react'
import { decisionAt, incidentAt } from '../data'
import { ACTION_LABEL, CAUSE_LABEL, TOOL_LABEL, int, pct, docIds, docKind } from '../format'
import type { ApproachCode, IndexData, RunData, ScenarioData } from '../types'
import { decisionAt as decAt } from '../data'
import ApproachGuide from './ApproachGuide'

export default function AdvisorPanel(props: { index: IndexData; scenario: ScenarioData; run: RunData; runs: Partial<Record<ApproachCode, RunData>>; focus: ApproachCode; compare: boolean; onFocus: (c: ApproachCode) => void; t: number; onSeek: (t: number) => void; label: string }) {
  const { scenario, run, focus, t, onSeek } = props
  const [reveal, setReveal] = useState(false)
  const [pane, setPane] = useState<'decision' | 'guide'>('decision')
  useEffect(() => setReveal(false), [scenario.id])
  const dec = decisionAt(run, t)
  const inc = incidentAt(run, t)
  const d = dec?.rec
  const fakeRationale = run.fake && d?.decision.rationale.includes('FAKE')
  // with no decision yet there is nothing to show but the guide; once there is one, the tab decides
  const showGuide = !d || pane === 'guide'
  // a new drop starting brings the decision back to the front
  const incT0 = inc?.t0 ?? null
  useEffect(() => { if (incT0 != null) setPane('decision') }, [incT0])

  return (
    <>
      <div className="panel-head">
        <span className="title">Advisor</span>
        {d ? (
          <div className="seg panel-tabs" role="tablist" aria-label="Advisor view">
            <button role="tab" aria-selected={!showGuide} className={!showGuide ? 'on' : ''} onClick={() => setPane('decision')}>Decision</button>
            <button role="tab" aria-selected={showGuide} className={showGuide ? 'on' : ''} onClick={() => setPane('guide')}>How it works</button>
          </div>
        ) : null}
        {!d && <span className="sub">· {props.compare ? 'all approaches' : props.label}</span>}
        <span className="spacer" />
        {inc ? <span className="chip live">drop detected {inc.clock0} · {t - inc.t0} min</span> : <span className="chip">no drop in progress</span>}
      </div>
      <div className="adv">
        {props.compare && d && !showGuide ? (
          <CompareDecisions index={props.index} runs={props.runs} t={t} onFocus={props.onFocus} />
        ) : showGuide || !d ? (
          <ApproachGuide index={props.index} focus={focus} compare={props.compare} onFocus={props.onFocus} firstCall={run.decisions.length ? run.decisions[0].clock : null} />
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
              {fakeRationale ? 'Rationale withheld: this decision came from the scripted fake model (plumbing check, not evaluation data).' : docIds(d.decision.rationale)}
            </div>
            {(d.decision.evidence_ids.length > 0 || focus === 'C') && (
              <div>
                <div className="sub-h">Evidence cited</div>
                <div className="ev-list">
                  {d.decision.evidence_ids.length === 0 && <span className="faint">none</span>}
                  {d.decision.evidence_ids.map((id) => (
                    <span key={id} className={`ev ${d.meta.cited_unseen?.includes(id) ? 'bad' : ''}`} title={`${docKind(id)}${d.meta.cited_unseen?.includes(id) ? ': cited but never returned by a tool' : ': returned by a tool'}`}>
                      {docIds(id)}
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
                  <span className="tool final">decision</span>
                </div>
              </div>
            )}
          </>
        )}
        {!props.compare && run.decisions.length > 0 && (
          <div>
            <div className="sub-h">Decisions in this run</div>
            <div className="history">
              {run.decisions.map((x) => (
                <button key={x.t} className={`${d && x.t === d.t ? 'cur' : ''} ${x.t > t ? 'future' : ''}`} onClick={() => onSeek(x.t)} title="Jump to this decision">
                  {x.clock}
                  <span className={x.decision.action === 'hold' ? 'act-hold' : x.decision.action === 'scale_down_full' ? 'act-full' : 'act-partial'}>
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

const AP_COLOR: Record<ApproachCode, string> = { A: 'var(--ap-A)', B: 'var(--ap-B)', C: 'var(--ap-C)', H: 'var(--ap-H)' }

/** Compare mode during a drop: each approach's latest decision, one row each. Clicking a row selects that approach. */
function CompareDecisions(props: { index: IndexData; runs: Partial<Record<ApproachCode, RunData>>; t: number; onFocus: (c: ApproachCode) => void }) {
  return (
    <div className="cmp-dec">
      <div className="muted" style={{ fontSize: 12.5 }}>Latest decision of each approach. Click one to see its reasoning.</div>
      {props.index.approaches.map((a) => {
        const r = props.runs[a.code]
        const dd = r ? decAt(r, props.t) : null
        const rec = dd?.rec
        return (
          <button key={a.code} className="cmp-row" style={{ borderLeftColor: AP_COLOR[a.code] }} onClick={() => props.onFocus(a.code)} disabled={!r}>
            <span className="cmp-name"><span className="swatch" style={{ background: AP_COLOR[a.code] }} />{a.code} · {a.label}</span>
            {rec ? (
              <>
                <span className={`action-pill sm ${dd!.active ? rec.decision.action : 'idle'}`}>
                  {ACTION_LABEL[rec.decision.action]}
                  {rec.decision.action === 'scale_down_partial' && ` to ${pct(rec.decision.target_fleet_fraction)}`}
                </span>
                <span className="mono faint">{rec.clock}</span>
                {a.code === 'C' && <span className="chip">cause <b>{CAUSE_LABEL[rec.decision.suspected_cause] ?? rec.decision.suspected_cause}</b></span>}
              </>
            ) : (
              <span className="faint">no decision yet</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
