# Fleet Visualization & Simulation: Spec for Claude Code

Part of the **Demand-Drop Advisor** capstone (decide: hold / scale down partly / scale down fully when player requests drop). This file defines the visual website: a live simulation of a game-server fleet that shows scenarios running and lets us plug in the three approaches (A rule-based, B statistical forecast, C agent).

Put this file at `docs/FLEET_VIZ_SPEC.md` and add one line to `CLAUDE.md`: "Read docs/FLEET_VIZ_SPEC.md before touching the web app."

## 1. Goal

A website that makes the problem obvious in 10 seconds: players come and go, servers cost money, and an outage creates a rebound that punishes scaling down too early. Someone watching should see the fleet breathe, see sign-on requests arrive, see the advisor decide and explain, and see which approach wasted money or locked players out.

Success = the 3-minute demo video can be recorded from this site, and the public link works without any API key.

**Non-goals:** real cloud APIs, real player data, logins, a database, mobile layout.

## 2. Hard rules

1. **Synthetic only.** No employer data, names, or logos. Use generic labels: `Console A`, `Console B`, `PC`. No platform trademarks or logos.
2. **No made-up results.** Any score, cost, or regret number on the site comes from logged eval runs (JSON the eval harness wrote) or from the live simulator's own running totals. Nothing hard-coded. If a results file is a dev fixture, show a visible "DEV DATA, NOT EVALUATION RESULTS" banner.
3. **Viz scenarios must be a subset of the evaluated scenarios** (same simulator, same seeds), or be labeled "demo only" on screen.
4. **All sim constants live in one config file** (`sim/config.py`) with a comment on each saying it is an assumption. The README lists them.
5. **Deterministic:** same scenario + seed + decisions gives identical output. Tests enforce it.
6. **The public site must never depend on a live LLM call to render.** Replay mode is the default; live mode is optional and guarded (section 8).

## 3. Layout (single page, 16:9, designed to be screen-recorded at 1080p)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Scenario [Normal day ▾]  Approach [A | B | C | Compare]  ▶ ⏸  Speed [1× 10× 60×]│
├───────────────────────────────┬───────────────────────────────────────────────┤
│  TOPOLOGY (node graph)        │  POPULATION GRAPH                              │
│  Players → Our services →     │  stacked area by platform, capacity line,      │
│  Fleet, node cards with live  │  forecast band, event markers, "now" cursor    │
│  rps / p99 / health, animated ├───────────────────────────────────────────────┤
│  traffic along the edges      │  SIGN-ON RATE (mini chart)                     │
│  (click Fleet to expand tiles)│  attempts/s, failures/s, queue, last 60 min    │
├───────────────────────────────┴──────────────────────┬────────────────────────┤
│  SCOREBOARD  cost · unserved players · regret         │  ADVISOR PANEL         │
│  (one column per approach in Compare mode)            │  decision, cause,      │
│                                                       │  rationale, evidence,  │
│                                                       │  tool-call timeline    │
└───────────────────────────────────────────────────────┴────────────────────────┘
```

### Topology view (main panel)
Modeled on a service-topology diagram: node cards grouped into labeled, colored lanes, each card showing live metrics, joined by animated edges. Fixed layout (not draggable) so it records cleanly.

**Lanes, left to right**
- **Players:** `Console A`, `Console B`, `PC` cards. Each shows concurrent players, sign-on attempts/s, and an **upstream status** dot (ok / degraded / outage).
- **Our services:** `Sign-on gateway` (rps, p99 ms, error %), `Auth / session service` (health dot; shows the cert state in S5), `Allocator` (queue depth, allocations/min).
- **Fleet:** a `Game servers` card with active / starting / draining counts, a utilization bar, capacity vs demand, and a cost-per-minute ticker. Beside it, an `Advisor` card showing the current action (`HOLD`, `SCALE DOWN PARTLY`, ...) and cause; an edge from Advisor to Fleet pulses whenever a decision is applied.

**Cards:** icon + name + status dot in the header; body like `420 rps · p99 38ms`; a thin utilization bar bottom-right. Status is shown by dot color **and** shape or label, never color alone.

**Edges (the traffic):** animated particles or dashes flowing along each path. Density and thickness follow requests per second. Green = served, amber = queued or waiting on starting servers, red = rejected. A platform in outage makes its edge **dashed, grey and empty** with a "no traffic" label; the rebound later shows as a thick burst along that same edge. Edge labels such as `sign-on`, `session`, `allocate`.

**Outage story on this view (S4):** Console A's card goes red, its edge goes dead, global population drops. If the fleet was scaled down, the rebound produces a red burst at the Allocator and the Fleet card shows starting servers pulsing but not ready in time.

**Click the Fleet card** to expand the tile grid below.

**Implementation:** React Flow (`@xyflow/react`) with custom node components and a custom animated edge (SVG path with `animateMotion`, or a canvas overlay for particles). Particles are batches (1 particle = N requests, at most about 300 alive).

### Fleet detail (expands from the Fleet card)
- One tile per server (cap the drawn grid at about 400 tiles; if the fleet is larger, 1 tile = N servers and say so in a legend).
- States and colors (also differ by shape/pattern, not color alone): **starting** (pulsing outline), **active** (fill intensity = utilization), **idle** (dim), **draining** (striped), **stopped** (hidden or ghost outline).
- Tiles animate in and out. A counter shows active / starting / capacity vs demand.

### Population graph
- Concurrent players, stacked by platform. Overlay: capacity line (step), seasonal forecast band (from approach B's forecaster), vertical markers for events (outage start/end, winter break, patch), and a moving "now" cursor.
- Hover tooltip with exact values. Zoom/pan optional (P3).
- During an outage, shade the affected platform's band and label the cause only when the advisor states it (do not leak the hidden cause into the UI).

### Sign-on rate and request flow
- The request flow is drawn **on the topology edges** (see above). In the fleet detail view, green particles also travel to a free tile (the tile flashes) and red ones bounce off and burst when rejected (tooltip reason: `no_capacity` vs `upstream_down`).
- This panel keeps the **attempts/s, failures/s and queue chart** for the last 60 sim-minutes.
- Respect `prefers-reduced-motion`: replace particles with animated counters.

### Advisor panel
- Header: current action (`HOLD` / `SCALE DOWN PARTLY to 70%` / `SCALE DOWN FULLY`), confidence, time of decision.
- Suspected cause, short rationale (the model's own words), evidence list (each id is clickable and jumps the graph/log to that moment).
- Tool-call timeline for approach C: `get_upstream_status → find_similar_windows → search_knowledge → decision`, each with duration and token count. For A and B, show the rule or the forecast residual that triggered the decision.
- "Thinking…" state while a live decision is pending (the sim clock pauses, see section 7).

### Scoreboard
- Per approach, running: **server-minutes paid**, **unserved sign-ons (cumulative)**, **regret vs hindsight best** (shown after the run ends, or as a running estimate marked "estimate"), tokens and latency for C.
- Compare mode runs A, B, C on the **same scenario clock** side by side (three small fleet/graph panels or one graph with three capacity lines plus three scoreboard columns).

## 4. Scenarios to ship (first four are required)

All times are simulated clock times. Numbers are **defaults to tune**, not facts.

| # | Name | What happens | What a good advisor does | What the demo shows |
|---|------|--------------|--------------------------|---------------------|
| S1 | Normal day | 24h diurnal cycle: overnight trough, evening peak, small noise. No incidents. | Tracks demand; no drop alarms. | Baseline cost; all approaches look fine. The fleet breathes. |
| S2 | Quiet week (lower population) | Demand about 25-35% below usual and trending down slowly over the day; no outage, no event. | Scale down partly, gradually. Real savings. | Cost saved vs a fleet that never scales down. Rule-based does well here (honest result). |
| S3 | Winter break surge | School break starts: demand ramps to about 1.4-1.6× the normal curve, sustained, with a higher evening peak and a brief mid-afternoon dip that recovers. | Hold through the dip; do not mistake the surge for an anomaly or the dip for a real decline. | Seasonal forecast (B) underestimates because winter break is not in its history, so it flags the surge as anomalous. The agent uses the event calendar. |
| S4 | Platform outage + rebound | Console A upstream outage for about 45 min: its sign-ons stop and global population drops about 35-40%. On recovery, deferred demand returns as a surge above normal over about 10 min. | **Hold** (or very conservative partial). Upstream status is degraded; similar past outages rebounded. | Rule-based scales down during the outage, then the rebound hits the spin-up delay and sign-ons fail (red burst). Agent holds and pays for some idle servers but keeps players in. |
| S5 (stretch) | Our own platform-specific fault | An expired certificate breaks sign-on on Console B only. Upstream status is healthy; our service health shows a cert error; fixed after about 30 min, then a smaller rebound. | Hold; cause is on our side, not the provider's. | Shows cause diagnosis, not just the action. |

Scenario definitions should be JSON/YAML data files in `sim/scenarios/`, each with: id, title, seed, duration, platform demand multipliers over time, events (type, start, end), upstream status timeline, service-health timeline, and a hidden `cause` label used only for scoring.

## 5. Simulation model (backend, pure Python, no web code)

- **Tick = 1 simulated minute.** A day = 1440 ticks.
- **Demand per platform:** `base_share × (diurnal(t) + weekly(t)) × event_multiplier(t) + noise(seed, t)`. Diurnal = smooth day curve with an evening peak.
- **Sign-on arrivals** per minute are derived from demand changes plus churn (players leaving and rejoining). Keep it simple and documented.
- **Fleet:** `capacity_per_server` players; scale-up has a **spin-up delay D** minutes (default about 8); scale-down is immediate but marks servers **draining** for a few minutes; cost = servers running × `cost_per_server_minute`.
- **Admission:** a sign-on succeeds if free capacity exists and the platform is up; otherwise it fails with a reason (`no_capacity`, `upstream_down`). Count **unserved** = failures due to `no_capacity` after the platform is up (do not blame the advisor for the outage itself).
- **Outage model:** while a platform is down its arrivals go to a backlog (a fraction of players give up, the rest wait). On recovery the backlog drains as extra arrivals over R minutes. This is the rebound.
- **Base scaling policy (shared by all approaches):** scale-up is handled by the same reactive rule for everyone, so the comparison isolates the **scale-down decision**. *(Assumption: confirm this matches the design doc and the evaluation harness.)*
- **Decision cadence:** the drop detector fires when requests fall below a threshold against forecast or recent history. The advisor is asked at the trigger and then every 5 sim-minutes while the incident is active. Between decisions the fleet follows the last decision.
- **Hindsight oracle:** for scoring, replay the scenario with each candidate action sequence (from a small set) and pick the lowest weighted cost + unserved. The weight is a parameter; the scoreboard shows regret at a default weight and the eval report shows a sensitivity range.

## 6. Architecture

```
sim/                 deterministic simulator + scenarios + oracle      (pure Python, fully unit-tested)
advisors/            A rule-based, B forecast, C agent                  (same interface, see below)
server/              FastAPI app: replay + live endpoints               (thin; no business logic)
web/                 frontend                                           (see stack)
runs/                precomputed traces: <scenario>__<approach>.json    (written by the eval harness)
```

**Advisor interface** (every approach implements this; the eval harness and the website both call it):

```python
class Advisor(Protocol):
    name: str
    def decide(self, snapshot: Snapshot, tools: Tools) -> Decision: ...
```

**Decision** (Pydantic; same schema as the design doc):

```json
{
  "action": "hold | scale_down_partial | scale_down_full",
  "target_fleet_fraction": 0.7,
  "suspected_cause": "expected_decline | provider_outage | platform_fault | global_fault | demand_shift | unknown",
  "evidence_ids": ["upstream:console_a@19:02", "similar:2026-03-14#3"],
  "confidence": "low | medium | high",
  "rationale": "string"
}
```

**Tick message** (what the frontend consumes, in replay and live):

```json
{
  "t": 1140, "clock": "19:00",
  "population": {"console_a": 18200, "console_b": 14100, "pc": 9800},
  "signon": {"attempts": 420, "ok": 405, "failed_no_capacity": 15, "failed_upstream": 0, "queued": 0},
  "fleet": {"active": 210, "starting": 12, "draining": 0, "capacity_players": 52500, "utilization": 0.78},
  "upstream": {"console_a": "ok", "console_b": "ok", "pc": "ok"},
  "cost": {"server_minutes_cum": 301200},
  "unserved_cum": 1240,
  "events": [{"type": "outage_start", "platform": "console_a"}],
  "decision": null
}
```

A **trace file** is the list of ticks plus decisions (with tool calls, tokens, latency) and run metadata: scenario id and fingerprint, approach, model name, timestamp, whether it is fake/dev data.

**Endpoints (FastAPI):**
- `GET /api/scenarios`: list.
- `GET /api/replay/{scenario}/{approach}`: the precomputed trace (static JSON is fine; the site must work deployed as static files plus this one route).
- `GET /api/results`: eval summary written by the harness (for a "Results" tab).
- `POST /api/live` + `GET /api/live/{id}/stream` (SSE): live mode only, see section 8.

**Stack recommendation (change if you prefer, but keep it simple):**
- Frontend: Vite + React + TypeScript. Topology view with **React Flow** (`@xyflow/react`) and custom nodes/edges. Time-series with **ECharts** (or uPlot for speed). Fleet tile grid on **Canvas 2D** (no heavy game engine).
- Backend: FastAPI + SSE. No database.
- Deploy: replay-only build can be fully static (GitHub Pages / Netlify / Cloudflare Pages). Live mode needs a small server (Render, Fly.io, or Hugging Face Spaces).

## 7. Time and pacing

- Playback speeds: 1× (1 sim-minute per second), 10×, 60×. Pause, step, and a scrubber for replay.
- In **replay**, decisions appear at their recorded tick; the panel shows the recorded tool calls and latency.
- In **live**, when the advisor is called the sim clock **pauses** and the panel shows "Advisor thinking…" until the decision arrives (honest: real latency is shown, not hidden). Then the clock resumes.

## 8. Live mode (optional, after replay works)

- Server holds the model API key. The browser never sees it.
- Per-IP rate limit and a global daily cap on live runs; each live run has a max token budget and the existing step cap.
- Kill switch: env var `LIVE_MODE=off` returns "live mode disabled" and the UI falls back to replay.
- Show tokens and cost for each decision in the advisor panel.
- Only the vetted scenarios can be run live; no free-text prompts from visitors.

## 9. Visual design

- Dark "ops console" look; one accent color; platforms get three distinguishable hues that also differ in pattern/label. Red is reserved for failed sign-ons and outages; amber for queued/starting.
- Smooth but cheap animation: `requestAnimationFrame`, particles pooled, cap on live particles, 60 fps target on a laptop.
- Keyboard: space = play/pause, arrows = step, 1/2/3 = speed, C = compare.
- Accessible: text labels on everything colored, `prefers-reduced-motion` honored, contrast checked.
- A visible legend and a one-line scenario caption ("Console A outage, 19:00 to 19:45") so a screenshot makes sense by itself.
- Compare mode must make the story readable at a glance: where the three capacity lines diverge during the outage and what the red failure burst costs.

## 10. Build order (cut line at the end of P1)

Project due **Thu Dec 10, about 10:29 AM Pacific** (11:59 PM IST). Work in this order, committing at each step:

- **P0 (core):** `sim/` with S1-S4 and unit tests (determinism, capacity math, outage + rebound); trace writer; static replay page with the topology view (node cards with live metrics, animated edges), population graph, and scoreboard for approach A only.
- **P1 (the demo):** fleet tile detail and request particles; advisor panel; approaches B and C traces loaded from `runs/`; Compare mode; scenario picker and speed controls. **If time is short, ship here.** This is a complete demo.
- **P2:** live mode with guards (section 8); Results tab reading the eval summary; S5.
- **P3:** polish: zoom, keyboard shortcuts, reduced-motion fallback, loading states, README screenshots.

## 11. Tests Claude Code should add

- Sim: same seed gives identical ticks; capacity never negative; cost equals servers × minutes; rebound total equals backlog released; failures are attributed to the right reason.
- Contract: every trace file validates against the tick and decision schemas (pydantic).
- Advisors: each implements the interface; A and B run offline with no network; C is tested with a scripted fake model and its output is labeled fake.
- Frontend smoke (Playwright): page loads in replay mode, plays S4 for 10 sim-minutes, no console errors, canvas non-blank, advisor panel populated; save screenshots to `docs/screens/`.

## 12. Open questions (answer before or while building)

1. Does the repo already have the simulator and eval harness, or is `sim/` new? (This spec assumes `sim/` is the single source of truth for both the evaluation and the website.)
2. Is scale-up handled by one shared reactive rule for all approaches (as assumed in section 5), or can the advisor also scale up?
3. Where will the public site be hosted (static-only or a small server for live mode)?
4. Do we show real-sounding platform names or the generic `Console A / Console B / PC` labels? (Recommended: generic.)

## 13. Demo video map (3 minutes)

| Time | Show |
|------|------|
| 0:00 | One sentence of the problem over S1 (the fleet breathing) |
| 0:25 | S2: scale down saves money; rule-based is fine here |
| 0:50 | S3: winter break surge; the forecast misreads it, the agent uses the calendar |
| 1:20 | S4 in Compare mode: the rule-based approach scales down, the rebound hits, red burst; the agent holds |
| 2:15 | Scoreboard and the eval table (real numbers from `runs/`) |
| 2:40 | One failure the agent made and what we learned (from the README failure analysis) |
