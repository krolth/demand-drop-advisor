# Demand-Drop Advisor: system design

Companion to [`README.md`](../README.md) (results) and [`PROBLEM_DATA_EVALUATION.md`](PROBLEM_DATA_EVALUATION.md) (problem, data, metrics).

## 1. Goal and constraints
- **Goal:** decide hold / partial / full scale-down when connected players drop, name a likely cause, and cite evidence an operator can check.
- **Constraints:**
  1. **Never block scale-up.** A wrong decision may waste money or delay players, but it must never cap capacity.
  2. **Bounded latency:** decisions are due every 10 minutes during a drop.
  3. **Auditable:** every decision is typed, with cited evidence that can be checked against what the tools actually returned.
  4. **Model-agnostic:** the same agent runs on a local model (Ollama) or an API model (OpenAI) by changing environment variables.
  5. **Reproducible evaluation:** deterministic world, frozen inputs, every number regenerated from logs.

## 2. Architecture

```mermaid
flowchart TB
  subgraph World["Simulator (sim/) — stands in for production telemetry + fleet API"]
    DEM[Demand model<br/>3 platforms, daily rhythm] --> TICK[Tick loop<br/>1 min]
    OUT[Outages / events<br/>per scenario] --> TICK
    TICK --> DET[Drop detector<br/>below 85% of 30-min peak]
    TICK --> TEL[(Telemetry at minute t<br/>status pages lagged 2 min)]
    FLEET[Fleet controller<br/>auto scale-up · floor from decision] --> TICK
  end
  DET -->|alert snapshot| ADV
  subgraph ADV["Advisor interface: decide(snapshot, tools) → Decision"]
    A[A rules] 
    B[B forecast]
    H[H hold]
    C[C ReAct agent]
  end
  ADV -->|Decision: action, fraction,<br/>cause, evidence, confidence| FLEET
  subgraph Agent["Approach C (advisors/agent.py)"]
    G[LangGraph loop<br/>≤ 8 tool steps] <--> LLM[Chat model<br/>Ollama or OpenAI]
    G <--> TOOLS[8 tools]
    TOOLS --> TEL
    TOOLS --> RET[Retriever<br/>Chroma + nomic-embed-text]
    RET --> RB[(Runbooks RB · 10)]
    RET --> PM[(Postmortems PM · 36)]
    G --> OUTP[Structured output<br/>Pydantic Decision]
  end
  C -.-> Agent
  TICK --> LOG[(Run log JSON<br/>ticks · decisions · traces · score)]
  LOG --> SCORE[Scoring<br/>oracle · regret]
  LOG --> WEB[Replay website]
  LOG --> LAB[Blind labelling page]
  LAB --> JUDGE[LLM judge<br/>gpt-oss:20b]
```

In production, the simulator box would be replaced by real telemetry (player counts, provider status feeds, service health, calendar) and the fleet API. The advisor interface and the agent stay the same.

## 3. Components

### 3.1 Advisor interface
Every approach implements `decide(snapshot, tools) -> Decision`. The `Decision` (Pydantic, in `sim/schema.py`) has these fields:

| Field | Values |
|---|---|
| `action` | `hold` · `scale_down_partial` · `scale_down_full` |
| `target_fleet_fraction` | 1.0 for hold, 0.5–0.95 for partial (clamped to 0.3–0.95 when applied), 0 for full |
| `suspected_cause` | expected_decline · provider_outage · platform_fault · global_fault · demand_shift · unknown, each defined in the field description |
| `evidence_ids` | ids copied from tool output (RB `N:nn`, PM `H:nnn`) |
| `confidence` | low · medium · high |
| `rationale` | 2–4 sentences |

Because one interface serves all four approaches, baselines and agent are compared on exactly the same calls.

### 3.2 Fleet controller (the safety boundary)
- **Scale-up is outside the advisor's control.** Servers start whenever need (players × 1.15 / 100) exceeds the fleet, up to a provisioning quota.
- **The advisor sets only a floor on releases during a drop:**
  - hold: the fleet size at detection;
  - partial: f × that fleet, never below current need;
  - full: current need.
- **Design choice:** the worst an advisor can do is release too much, too early, or keep too much. It can never refuse capacity to players who are there. This is what makes it acceptable to put an LLM in the loop.

### 3.3 Approach C: the ReAct agent (`advisors/agent.py`)
- **Orchestration:** a LangGraph state graph with three nodes, `agent → tools → agent …`, ending with a forced `Decision`:
  - The model sees a system prompt (the trade-off and how to cite) and the alert snapshot as text.
  - It calls tools in any order.
  - After **8 tool steps** it is capped and asked for the final typed answer.
- **Tools:** 8 in total. Each returns JSON and reads only data at the current minute:

| Tool | Returns |
|---|---|
| `get_upstream_status` | provider status per platform (description warns it lags about 2 min) |
| `get_service_health` | our gateway, auth and allocator |
| `get_calendar` | events, maintenance, holidays near now |
| `get_forecast` | typical-day expectation against observed, per platform |
| `get_signon_breakdown` | last minute: attempts, ok, capacity failures, upstream failures, retries, our 503 rejections |
| `get_recent_population` | players per platform over the last hour |
| `find_similar_windows` | postmortems matching observable features (structured, no embeddings) |
| `search_knowledge` | free-text search: 3 closest runbooks + 2 closest postmortems |

- **Structured output:** the final answer uses the provider's structured-output mode with the `Decision` schema, so the controller never parses free text.
- **Evidence integrity:** the agent records every id that any tool returned (`seen_ids`). Any cited id not in that set is flagged `cited_unseen`. The website and labelling page show these in red.
- **Resilience:**
  - Local models occasionally emit malformed tool-call XML. Each call is retried up to 2 times on a provider `ResponseError`, and every retry is recorded.
  - Any other failure ends the run with the error logged, and the run counts as failed. None of the 78 evaluation runs failed.
- **Telemetry:** per decision, the tool sequence, steps, input/output tokens, LLM calls, wall time and retries; per run, model provenance (provider, model, reasoning setting, embeddings).

### 3.4 Retrieval (`knowledge/`)
- **Store:** Chroma (in-process) with two document kinds, kept apart by a metadata filter:
  - runbooks (10, one chunk each, split on headings);
  - postmortem narratives (36, one line each).
- **Embeddings:** `nomic-embed-text` via Ollama, with asymmetric task prefixes (`search_document:` / `search_query:`). Measured hit@1 on 12 paraphrased queries is 11/12, against 7/12 for a hashing baseline.
- **Query:** `search_both` returns the top 3 runbooks and the top 2 postmortems separately, so the 36 similar-sounding postmortems can't push the 10 runbooks out of the results.
- **Why both structured and semantic lookup:** `find_similar_windows` matches on facts (outage flag, our-error flag, calendar, single platform), which embeddings blur. `search_knowledge` covers the operator-style question ("both consoles dropped but status says ok").

### 3.5 Model serving
| Role | Model | Where | Notes |
|---|---|---|---|
| Agent (local) | `qwen3.8-27b-32k` | Ollama, one Mac | thinking on; about 232 s / decision on average |
| Agent (API) | `gpt-5.4-mini-2026-03-17` | OpenAI API | about 3.2 s / decision |
| Embeddings | `nomic-embed-text` | Ollama | 274 MB |
| Judge | `gpt-oss:20b` | Ollama | different model from both agents |

The provider is chosen by environment variables (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_REASONING`, `JUDGE_*`, `EMBEDDINGS`). The API key lives in `.env`, which git ignores; a pre-commit hook blocks `.env` files and key-shaped strings.

### 3.6 Evaluation harness (`evals/`)
- `runner.py`:
  - runs scenarios × approaches × repeats;
  - writes one JSON per run;
  - `--resume` skips runs that already exist, so a long local evaluation survives interruptions.
- `scoring.py` computes the oracle (7 constant policies on the same day) and regret at 4 weights.
- `report.py` regenerates every README table from the run files.
- `retrieval_check.py` measures retrieval quality on its own.
- `label_server.py` serves the blind labelling page. It writes `labels/labels.json` atomically and never changes the frozen item set; new models are appended.
- `judge.py` runs the LLM judge with the same blind view and rubric, and computes agreement (exact and weighted κ).

### 3.7 Replay website (`web/`)
- **Stack:** a static Vite + React + TypeScript app with ECharts charts and a custom SVG/canvas service topology.
- **What it replays:** a logged day minute by minute:
  - players per platform, sign-ons, and every approach's fleet;
  - each decision with its tool calls, cited evidence and rationale;
  - the hidden ground truth on demand;
  - a running scoreboard.
- **Navigation:** a model and run switch for Approach C; it opens on the median run.
- **Safety and hosting:** it never calls a model; it only reads exported JSON, so it can be hosted anywhere with no keys.

## 4. Key design decisions and trade-offs
| Decision | Alternative | Why |
|---|---|---|
| Simulate the world | use real incident logs | real logs have no counterfactual (what if we had held?), are sensitive, and are rare; the simulator gives a hindsight oracle for every day |
| Advisor sets a release floor only | let it set the fleet size | keeps the LLM away from scale-up, so a wrong answer can never refuse present players |
| Typed Decision + cited ids | free-text advice | machine-actionable, checkable, and lets us detect fabricated evidence |
| ReAct with tools | one prompt with all data pasted in | mirrors how an operator investigates; trace shows *what it looked at*; cheaper when the answer is obvious |
| Separate RB and PM search | one mixed index | 36 templated postmortems crowded out the 10 runbooks in a single index |
| Local and API model | one model | shows the cost/latency/quality trade-off: local is private and free but about 70× slower |
| 3 runs per model | 1 run | trials showed one run can be the best or worst of the set (S13 ranged from 0 to 660k) |
| Freeze before evaluation | iterate on results | prevents tuning to the test set; bugs found earlier were fixed *before* the freeze, and all approaches were rerun |

## 5. Failure modes and mitigations
| Failure | Seen in evaluation | Mitigation (in place / proposed) |
|---|---|---|
| Treats "status page ok" as "no outage" during the 2-min lag | GPT on S11, all 3 runs | proposed: a rule that two platforms at exactly 0 in the same minute = hold one cycle; make RB:02 retrievable for that query |
| Releases the minute an outage ends | both models on S05 | proposed: block a full release for 15 min after a fault clears (RB:04 says so) |
| Inconsistent across runs | S13 for both models | proposed: majority vote of 3 samples, or fall back to the most conservative of them |
| Wrong cause label, right action | Qwen on S03, S10 | label only informs the operator; the action is scored separately |
| Cites evidence it never saw | 2 (Qwen), 5 (GPT) of 600 decisions | detected and flagged (`cited_unseen`) |
| Malformed tool call from a local model | 3 retries in 300 Qwen decisions | in place: automatic retry, recorded |
| Slow local inference | up to 12.7 min per decision | proposed: time budget, then fall back to B's rule |

## 6. Path to production
1. Replace `sim/tools.py` with adapters for real telemetry: player counts, provider status feeds, service health, calendar.
2. Run in **shadow mode** first: log the agent's decision next to what the autoscaler does, without acting.
3. Let an operator approve each decision (human in the loop), using the same view as the labelling page.
4. Gate autonomy on the measured failure modes above. Keep B as the fallback when the model is slow, errors, or answers "unknown" with low confidence.
5. Replace author-written runbooks with the team's real ones, and postmortems with real incident reviews, then re-measure retrieval. Expect results worse than the upper bound reported here.
