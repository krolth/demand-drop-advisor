import type { ApproachCode, IndexData } from '../types'

const AP_COL: Record<ApproachCode, string> = { A: 'var(--ap-A)', B: 'var(--ap-B)', C: 'var(--ap-C)', H: 'var(--ap-H)' }

/**
 * Plain-language description of what each approach does during a drop.
 * Behaviour is transcribed from advisors/rules.py, advisors/agent.py and sim/engine.py (frozen at eval-freeze-1);
 * the policy constants below are design parameters from sim/config.py and advisors/rules.py, not results.
 */
function guide(code: ApproachCode, spinUp: number) {
  switch (code) {
    case 'A':
      return {
        does: 'Scales down right away to what the players still online need. No model.',
        good: 'Players really left: an event ended, a patch, maintenance.',
        risk: `After an outage players come back, and new servers take ${spinUp} min to start, so some players are lost.`,
      }
    case 'B':
      return {
        does: 'Compares players with a typical day. Near typical (85% of the forecast or more): scales down fully. Well below: holds 30 min, then keeps 80% of the fleet.',
        good: 'The drop follows the normal daily pattern.',
        risk: "It can't see why players left: a long outage looks like a real exodus.",
      }
    case 'C':
      return {
        does: 'An LLM checks provider status, our service health, the event calendar, the forecast, player counts, sign-on errors, similar past drops (postmortems, PM) and runbooks (RB). Then it holds or scales down, and names the cause.',
        good: 'The evidence points to a clear cause.',
        risk: 'Costs tokens and seconds per call, and can misread evidence.',
      }
    case 'H':
      return {
        does: 'Keeps every server it had when the drop started, until players recover (back above 90% of the pre-drop level) or for at most 120 minutes. A reference, not a real policy.',
        good: 'Players come back: provider outages, our own faults.',
        risk: 'Pays for idle servers when players really left.',
      }
  }
}

export default function ApproachGuide(props: { index: IndexData; focus: ApproachCode; compare: boolean; onFocus: (c: ApproachCode) => void; firstCall: string | null }) {
  const { index, focus, compare } = props
  const spinUp = index.config.spin_up_min
  const codes = compare ? index.approaches.map((a) => a.code) : [focus]
  return (
    <div className="guide">
      <p className="guide-lead">
        All four approaches add servers the same way. They differ only <b>during a drop</b>: when players fall below 85% of their 30-minute peak,
        the advisor is asked what to do, then again every 10 minutes until players recover.
        {props.firstCall ? <> In this run the first call is at <b className="mono">{props.firstCall}</b>.</> : ' No drop is detected in this run.'}
      </p>
      <div className={`guide-cards ${compare ? 'grid' : ''}`}>
        {codes.map((code) => {
          const a = index.approaches.find((x) => x.code === code)
          const g = guide(code, spinUp)
          return (
            <div key={code} className={`guide-card ${code === focus && !compare ? 'focus' : ''} ${compare ? 'clickable' : ''}`} style={{ borderLeftColor: AP_COL[code] }}
              onClick={compare ? () => props.onFocus(code) : undefined} title={compare ? 'Highlight this approach on the chart' : undefined}>
              <div className="guide-name">
                <span className="swatch" style={{ background: AP_COL[code] }} />
                {code} · {a?.label ?? code}
              </div>
              <div className="guide-rows">
                <span className="guide-k">In a drop</span><span className="guide-does">{g.does}</span>
                <span className="guide-k ok">Works when</span><span>{g.good}</span>
                <span className="guide-k bad">Risk</span><span>{g.risk}</span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="faint guide-hint">{compare ? 'Click a card to highlight that approach on the chart.' : <>Press <b>Compare</b> to see all four side by side.</>}</div>
    </div>
  )
}
