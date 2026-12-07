import { useEffect, useMemo, useRef, useState } from 'react'
import { loadC, loadIndex, loadScenario, pickC, type CPick } from './data'
import { clock } from './format'
import type { ApproachCode, IndexData, RunData, ScenarioData } from './types'
import { SPEEDS, usePlayback } from './usePlayback'
import { PALETTES, ThemeContext, type Mode } from './theme'
import Topology from './components/Topology'
import PopulationChart from './components/PopulationChart'
import SignonChart from './components/SignonChart'
import Timeline from './components/Timeline'
import Scoreboard from './components/Scoreboard'
import AdvisorPanel from './components/AdvisorPanel'

type Loaded = { scenario: ScenarioData; runs: Partial<Record<ApproachCode, RunData>> }

const AP_SHORT: Record<ApproachCode, string> = { A: 'Rules', B: 'Forecast', C: 'Agent', H: 'Hold' }

function interestingStart(s: ScenarioData, runs: Loaded['runs']) {
  const cands: number[] = []
  for (const r of Object.values(runs)) if (r?.incidents[0]) cands.push(r.incidents[0].t0)
  for (const e of s.events) cands.push(e.t)
  for (const c of s.calendar) if (c.t >= 360) cands.push(c.t)
  return cands.length ? Math.max(0, Math.min(...cands) - 50) : 17 * 60
}

export default function App() {
  const [index, setIndex] = useState<IndexData | null>(null)
  const [scenarioId, setScenarioId] = useState(() => new URLSearchParams(location.search).get('s') ?? 'S13')
  const params = useMemo(() => new URLSearchParams(location.search), [])
  const [focus, setFocus] = useState<ApproachCode>(() => (params.get('a') as ApproachCode) ?? 'C')
  const [compare, setCompare] = useState(() => params.get('cmp') === '1')
  type View = 'charts' | 'plat' | 'topo'
  const VIEWS: View[] = ['charts', 'plat', 'topo']
  const [view, setView] = useState<View>(() => (VIEWS.includes(params.get('view') as View) ? (params.get('view') as View) : 'charts'))
  const [mode, setMode] = useState<Mode>(() => (params.get('theme') === 'dark' ? 'dark' : (localStorage.getItem('dda-theme') as Mode) || 'light'))
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // approach C: which model and run (null run = that model's median run by full-day regret)
  const [cModel, setCModel] = useState<string | null>(() => params.get('m'))
  const [cRun, setCRun] = useState<number | null>(() => (params.get('r') != null ? Number(params.get('r')) : null))
  const [cPick, setCPick] = useState<CPick | null>(null)
  const [error, setError] = useState<string | null>(null)
  const firstLoad = useRef(true)
  const pb = usePlayback(loaded?.scenario.duration ?? 1440)

  useEffect(() => {
    loadIndex().then(setIndex).catch((e) => setError(String(e)))
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = mode
    localStorage.setItem('dda-theme', mode)
  }, [mode])

  useEffect(() => {
    if (!index) return
    let cancelled = false
    const first = firstLoad.current
    pb.setPlaying(false)
    const pick = pickC(index, scenarioId, cModel, first ? cRun : null)
    if (!first) setCRun(null) // a new scenario opens on the median run
    loadScenario(index, scenarioId, pick)
      .then((l) => {
        if (cancelled) return
        setCPick(pick)
        setLoaded(l)
        if (!l.runs[focus]) setFocus((Object.keys(l.runs)[0] as ApproachCode) ?? 'A')
        const tq = params.get('t')
        pb.seek(tq != null && first ? Number(tq) : interestingStart(l.scenario, l.runs))
        pb.setPlaying(!(first && params.get('play') === '0'))
        firstLoad.current = false
      })
      .catch((e) => setError(String(e)))
    const url = new URL(location.href)
    url.searchParams.set('s', scenarioId)
    history.replaceState(null, '', url)
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, scenarioId])

  // switching model or run swaps only C's data and keeps the playback position
  useEffect(() => {
    if (!index || !loaded) return
    const pick = pickC(index, scenarioId, cModel, cRun)
    if (!pick || (cPick && pick.model.key === cPick.model.key && pick.run === cPick.run)) return
    let cancelled = false
    loadC(scenarioId, pick)
      .then((run) => {
        if (cancelled) return
        setCPick(pick)
        setLoaded((l) => (l ? { ...l, runs: { ...l.runs, C: run } } : l))
      })
      .catch((e) => setError(String(e)))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cModel, cRun])

  useEffect(() => {
    const url = new URL(location.href)
    if (cPick) url.searchParams.set('m', cPick.model.key)
    if (cRun != null) url.searchParams.set('r', String(cRun))
    else url.searchParams.delete('r')
    history.replaceState(null, '', url)
  }, [cPick, cRun])

  useEffect(() => {
    const url = new URL(location.href)
    if (view !== 'charts') url.searchParams.set('view', view)
    else url.searchParams.delete('view')
    history.replaceState(null, '', url)
  }, [view])

  // keyboard: space play/pause, arrows step, 1/2 speed, c compare, t tab
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return
      if (e.key === ' ') {
        e.preventDefault()
        pb.setPlaying((p) => !p)
      } else if (e.key === 'ArrowRight') pb.seek(pb.tRef.current + (e.shiftKey ? 10 : 1))
      else if (e.key === 'ArrowLeft') pb.seek(pb.tRef.current - (e.shiftKey ? 10 : 1))
      else if (['1', '2'].includes(e.key)) pb.setSpeed(SPEEDS[Number(e.key) - 1])
      else if (e.key.toLowerCase() === 'c') setCompare((c) => !c)
      else if (e.key.toLowerCase() === 't') setView((v) => VIEWS[(VIEWS.indexOf(v) + 1) % VIEWS.length])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pb])

  const scenMeta = index?.scenarios.find((s) => s.id === scenarioId)
  const run = loaded?.runs[focus] ?? null
  const fakeCodes = useMemo(() => (scenMeta?.approaches ?? []).filter((a) => a.fake).map((a) => a.code), [scenMeta])
  const showFakeBanner = run?.fake || (compare && fakeCodes.length > 0)
  const cModels = scenMeta?.approaches.find((a) => a.code === 'C')?.models ?? []
  // picking an approach anywhere (top bar, legend, card, scoreboard row) selects it and leaves compare
  const choose = (code: ApproachCode) => {
    setFocus(code)
    setCompare(false)
  }
  const apLabel = (code: ApproachCode) => (index?.approaches.find((a) => a.code === code)?.label ?? code) + (code === 'C' && cPick ? ` · ${cPick.model.label}` : '')

  if (error) return <div className="loading">Could not load replay data: {error}. Run <code>python -m server.export_web</code>.</div>
  if (!index || !loaded || !run || !scenMeta) return <div className="loading">Loading replay…</div>
  const { scenario, runs } = loaded
  const firstIncident = run.incidents[0]

  return (
    <ThemeContext.Provider value={PALETTES[mode]}>
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <svg width="20" height="20" viewBox="0 0 32 32">
              <path d="M3 11h5l3 9 5-15 3 11h4l2-5h4" fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div>
            <div className="brand-name">Demand-Drop Advisor</div>
            <div className="brand-sub">Game-server fleet replay</div>
          </div>
        </div>

        <div className="ctrl-group">
          <span className="ctrl-label">Scenario</span>
          <select className="select" value={scenarioId} onChange={(e) => setScenarioId(e.target.value)} aria-label="Scenario">
            {index.scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · {s.title}
                {s.viz ? '  ★' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="ctrl-group">
          <span className="ctrl-label">Approach</span>
          <div className="seg" role="tablist">
            {index.approaches.map((a) => {
              const avail = scenMeta.approaches.find((x) => x.code === a.code)
              return (
                <button
                  key={a.code}
                  className={focus === a.code && !compare ? 'on' : ''}
                  disabled={!avail}
                  title={a.label + (avail?.fake ? ' (fake model, dev data)' : '')}
                  onClick={() => choose(a.code)}
                >
                  <span className="swatch" style={{ background: `var(--ap-${a.code})` }} />
                  {a.code} {AP_SHORT[a.code]}
                </button>
              )
            })}
            <button className={compare ? 'on' : ''} onClick={() => setCompare((c) => !c)} title="All four approaches side by side, none selected (c)">
              ⇆ Compare
            </button>
          </div>
        </div>

        <div className="ctrl-group">
          <button className="icon-btn" onClick={() => pb.setPlaying((p) => !p)} aria-label={pb.playing ? 'Pause' : 'Play'} title="Play / pause (space)">
            {pb.playing ? (
              <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="1" width="3.5" height="12" rx="1" fill="#fff" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" fill="#fff" /></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 1.5v11l9.5-5.5z" fill="#fff" /></svg>
            )}
          </button>
          <div className="seg">
            {SPEEDS.map((s, i) => (
              <button key={s} className={pb.speed === s ? 'on' : ''} onClick={() => pb.setSpeed(s)} title={`${s} sim-min per second (${i + 1})`}>
                {s}×
              </button>
            ))}
          </div>
          {firstIncident && (
            <button className="ghost-btn" onClick={() => pb.seek(firstIncident.t0 - 20)} title="Jump to 20 minutes before the first detected drop">
              ↦ Drop
            </button>
          )}
        </div>

        <div className="clock-box">
          <button className="theme-btn" onClick={() => setMode((m) => (m === 'light' ? 'dark' : 'light'))} title={`Switch to ${mode === 'light' ? 'dark' : 'light'} theme`} aria-label="Toggle theme">
            {mode === 'light' ? (
              <svg width="15" height="15" viewBox="0 0 16 16"><path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z" fill="currentColor" /></svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="3.2" fill="currentColor" /><g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="8" y1="1.6" x2="8" y2="3" transform={`rotate(${a} 8 8)`} />)}</g></svg>
            )}
          </button>
          <span className="faint mono">sim time</span>
          <span className="clock-big">{clock(pb.t)}</span>
        </div>
      </header>

      <div className="caption-row">
        <span className="caption-id">{scenario.id}</span>
        <span style={{ fontWeight: 600 }}>{scenario.title}</span>
        <span className="caption-text">— {scenario.caption}</span>
        {cPick && cModels.length > 0 && (
          <div className="cpick" title="Which model drives approach C, and which of its runs is replayed. Each model opens on its median run (by full-day regret), so nothing is cherry-picked.">
            <span className="cpick-label">Agent C</span>
            <div className="seg">
              {cModels.map((m) => (
                <button key={m.key} className={m.key === cPick.model.key ? 'on' : ''} onClick={() => { setCModel(m.key); setCRun(null) }}>
                  {m.label}{m.fake ? ' (fake)' : ''}
                </button>
              ))}
            </div>
            {cPick.model.runs.length > 1 && (
              <>
                <span className="cpick-label">run</span>
                <div className="seg">
                  {cPick.model.runs.map((r) => (
                    <button key={r.run} className={r.run === cPick.run ? 'on' : ''} onClick={() => setCRun(r.run)}
                      title={`Run ${r.run + 1}: full-day regret ${r.regret == null ? 'n/a' : Math.round(r.regret).toLocaleString()}${r.run === cPick.model.median_run ? ' (median run)' : ''}`}>
                      {r.run + 1}
                      {r.run === cPick.model.median_run && <span className="med">median</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {showFakeBanner && (
          <span className="banner" title={run.banner ?? ''}>
            ⚠ DEV DATA, NOT EVALUATION RESULTS · approach C uses a scripted fake model
          </span>
        )}
      </div>

      <div className="panel">
        <Timeline scenario={scenario} run={run} t={pb.t} onSeek={pb.seek} />
      </div>

      <div className="main">
        <section className="panel stage">
          <div className="tabbar">
            <div className="seg" role="tablist" aria-label="Main view">
              <button role="tab" aria-selected={view === 'charts'} className={view === 'charts' ? 'on' : ''} onClick={() => setView('charts')} title="Players and every approach's servers (t)">
                Players &amp; servers
              </button>
              <button role="tab" aria-selected={view === 'plat'} className={view === 'plat' ? 'on' : ''} onClick={() => setView('plat')} title="Players split by platform (t)">
                By platform
              </button>
              <button role="tab" aria-selected={view === 'topo'} className={view === 'topo' ? 'on' : ''} onClick={() => setView('topo')} title="Service topology (t)">
                Service topology
              </button>
            </div>
            {view !== 'topo' && <span className="tab-sub">{view === 'charts' ? (compare ? 'all approaches · click one to highlight it' : 'click an approach to highlight it') : apLabel(focus)}</span>}
            <span className="spacer" />
            {view === 'topo' && (
              <span className="legend">
                <span><i className="swatch" style={{ background: 'var(--good)', borderRadius: 99 }} />admitted</span>
                <span><i className="swatch" style={{ background: 'var(--critical)', borderRadius: 99 }} />rejected, no capacity</span>
                <span><i className="line dashed" style={{ borderColor: 'var(--ink-3)' }} />no traffic</span>
                <span className="faint">hover any card for details</span>
              </span>
            )}
          </div>
          {view === 'topo' ? (
            <div className="panel-body">
              <Topology run={run} focus={focus} t={pb.t} tRef={pb.tRef} playingRef={pb.playingRef} speedRef={pb.speedRef} pps={index.config.players_per_server} />
            </div>
          ) : (
            <div className="chart-stack">
              <div className="sub">
                <PopulationChart scenario={scenario} runs={runs} focus={focus} breakdown={view === 'plat'} compare={compare} onFocus={choose} t={pb.t} pps={index.config.players_per_server} />
              </div>
              <div className="sub">
                <SignonChart run={run} t={pb.t} />
              </div>
            </div>
          )}
        </section>
        <section className="panel">
          <AdvisorPanel index={index} scenario={scenario} run={run} runs={runs} focus={focus} compare={compare} onFocus={choose} t={pb.t} onSeek={pb.seek} label={apLabel(focus)} />
        </section>
      </div>

      <section className="panel scoreboard-strip">
        <Scoreboard
          index={index}
          scenario={scenario}
          runs={runs}
          focus={focus}
          compare={compare}
          cPick={cPick}
          t={pb.t}
          onFocus={choose}
        />
      </section>
    </div>
    </ThemeContext.Provider>
  )
}
