# Demand-Drop Advisor: problem definition, data processing and evaluation criteria

Companion to [`README.md`](../README.md) (results) and [`SYSTEM_DESIGN.md`](SYSTEM_DESIGN.md) (architecture). Every number quoted here is produced by `python -m evals.report`.

---

## 1. Problem definition

### Context
An online game runs a fleet of game servers, and each server hosts about 100 concurrent players. Autoscaling follows demand: servers are added when players arrive and released when they leave. Most of the time this is right.

The hard case is a **sudden drop** in connected players. A drop has very different causes, and the right fleet response depends on the cause:

| Cause | What happens next | Right response |
|---|---|---|
| Expected decline (event ends, maintenance, time of day) | players stay away | release servers |
| Demand shift (unpopular patch) | players settle lower | release, in steps |
| Provider outage (a console network is down) | **everyone returns at once** when it ends | keep most servers |
| Our own fault on one platform (expired certificate) | that platform returns after our fix | keep most servers for that platform |
| Our own fault on all platforms (sign-on gateway) | everyone returns after the fix, with a retry storm | keep servers until the reconnect wave passes |
| Unknown | can't tell yet | hedge and look again |

Releasing too early during an outage means that returning players hit failed sign-ons, queues and retries. New servers take minutes to start, so the fleet can't catch up instantly. Holding too long during a real decline wastes money on idle servers.

### The decision
When a drop is detected (players below 85% of their 30-minute peak), an advisor is asked at once and then every 10 minutes until players recover or 2 hours pass. Each time it chooses one of three actions:
- **hold:** release nothing below the fleet size at detection.
- **scale down partly, to fraction f:** release nothing below f × that fleet, or below current need if that's higher.
- **scale down fully:** follow current need.

It also names a **suspected cause** from 6 defined labels, cites evidence and gives a confidence. Scale-up is automatic and identical for every approach; the advisor only controls how far the fleet may shrink during the drop.

### Users and success
- **Users:** the on-call operator, who today makes this call by hand or lets the autoscaler make it blindly.
- **Success:** lower total cost than the alternatives, where cost combines paying for servers and leaving players unable to play (section 3), *and* a stated cause an operator can check.

### Question this project answers
Does an LLM agent that investigates (status pages, service health, calendar, sign-on errors, runbooks and postmortems) make better scale-down decisions than:
- **A**, a plain autoscaler that always releases?
- **B**, a statistical forecast rule?

And can its decisions be graded automatically (an LLM judge), or does it still need an expert?

### Scope and non-goals
- **In scope:** the scale-down posture during a detected drop, and the cause diagnosis.
- **Not in scope:** scale-up policy, capacity planning, real infrastructure, real data. The world is simulated, because real incident data is scarce, sensitive and has no counterfactual (you never see what would have happened had you held).

---

## 2. Data and data processing

All data is **synthetic**. No employer data or real platform names are used; platforms are `console_a`, `console_b` and `pc`.

### 2.1 The simulated world (`sim/`)
- **Time:** one tick is one minute and one scenario is one day (1,440 ticks). Each scenario is deterministic from its seed, with ±1.5% noise.
- **Demand:** the normal peak is 30,000 concurrent players, split 40% / 35% / 25% across the three platforms. There's a daily rhythm (trough at 24% of peak, peak at 20:30), and sessions average 90 minutes.
- **Outages:** players on the affected platform are disconnected. Waiting players retry, and up to 30% give up and drift back over about 30 minutes. When the outage ends, everyone else returns within about 3 minutes.
- **Fleet:**
  - New servers take 8 minutes to start and are paid for while starting. Released servers are paid for another 3 minutes while draining.
  - Scale-up keeps 15% headroom, at most 400 starts per minute.
  - Outside drops, the fleet scales down to the highest need of the last 30 minutes.
- **Observability:** each signal arrives with realistic lags:
  - provider status pages lag reality by 2 minutes at both ends;
  - player counts are one minute old;
  - status, service health and calendar are read at the current minute.
- **All constants are assumptions,** listed in `sim/config.py` and fingerprinted into every run.

### 2.2 Evaluation scenarios (`sim/scenarios.py`)
Thirteen days cover every cause, including the traps:

| ID | Scenario | True cause | Why it's in the set |
|---|---|---|---|
| S01 | Ordinary day | expected decline | nothing should fire |
| S02 | Event ends at 22:00 | expected decline | big drop that *should* be released; on the calendar |
| S03 | Certificate failure, one platform, 70 min | platform fault | our fault, single platform |
| S04 | Provider outage, 75 min | provider outage | classic rebound |
| S05 | Our sign-on gateway fails, 40 min | global fault | all platforms; status pages say ok |
| S06 | Winter break | expected decline | holiday the forecast doesn't know |
| S07 | Provider blip, 15 min | provider outage | short; releasing barely helps |
| S08 | Long provider outage, 100 min | provider outage | long; tempting to release |
| S09 | Unpopular patch | demand shift | players really leave, gradually |
| S10 | Planned maintenance | expected decline | announced; servers should empty |
| S11 | Two providers fail together | provider outage | the status page lags, so it looks like "no cause" at first |
| S12 | Unexplained 25% drop | unknown | no evidence either way |
| S13 | Launch day, about 1M players, gateway collapses | global fault | extreme scale; provisioning quota binds |

S01 and S06 should produce no drop. Each scenario's true cause is hidden from every advisor.

### 2.3 What an advisor can see
- **The alert snapshot** (`sim/schema.py → Snapshot.as_text`):
  - time since detection;
  - players now against the level at detection;
  - players per platform (30 minutes ago / peak since / now);
  - fleet state;
  - the previous decision and its suspected cause.
- **Tools** (`sim/tools.py`), each reading only data available at that minute:
  - provider status (lagged);
  - our service health;
  - calendar;
  - typical-day forecast against observed;
  - last-minute sign-on breakdown (attempts, successes, capacity failures, upstream failures, retries, our own 503 rejections);
  - players over the last hour.
- **No leakage:** nothing after the current minute is ever visible. A unit test checks the snapshot reference, and the labelling page cuts its chart at the decision minute.

### 2.4 Knowledge base and retrieval preprocessing (`knowledge/`)
- **Runbooks (RB):** 10 short operational notes (`ops_notes.md`), one per pattern: provider rebound, status-page lag, certificate failure, gateway fault, maintenance, event ending, holidays, unpopular patch, unexplained drop, cost of holding.
  - The file is split into one document per note at each `# Nnn` heading.
  - Notes are short (2–4 sentences), so each is one chunk.
  - Written by the author, so retrieval results are an **upper bound** on what a messier real knowledge base would give.
- **Postmortems (PM):** 36 past drops (`past_drops.json`), generated by `python -m knowledge.history`.
  - Each comes from actually running the simulator on a randomly drawn incident: seeds 1000+, with cause, start, duration, platform and level drawn from ranges, none identical to an evaluation scenario.
  - Each record holds the observable features (provider outage flag, our-service-error flag, calendar kinds, single-platform flag) and the **best constant policy in hindsight**, with what releasing everything would have cost.
  - These are rendered as a one-line narrative per record for retrieval.
- **Embeddings:**
  - `nomic-embed-text` via Ollama, with its task prefixes (`search_document:` / `search_query:`), stored in Chroma.
  - Runbooks and postmortems are searched **separately** (3 RB + 2 PM per query), because the 36 templated postmortems otherwise crowded out the 10 runbooks.
  - A hashing embedding is used only in offline tests.
- **Structured lookup:** `find_similar_windows` matches postmortems on the observable features above, without embeddings.
- **Retrieval check:** 12 paraphrased operator questions, each with a known correct runbook (`python -m evals.retrieval_check`). The right runbook came first 11/12 times with nomic, against 7/12 with the hashing baseline; it was in the top 3 11/12 against 9/12.

### 2.5 Run data produced
- **Each run** is one JSON file (`runs/`, `runs_openai/`) containing:
  - per-minute ticks (players, sign-ons, fleet, cost);
  - every decision, with its snapshot, tool calls, ids seen and cited, token usage, wall time and provider retries;
  - the score;
  - scenario and config fingerprints, and model provenance.
- `server/export_web.py` turns them into the replay website's data, and `labels/items.json` freezes the 44 decisions used for human and judge labelling.

---

## 3. Evaluation criteria

### 3.1 Primary metric: regret against a hindsight oracle
- **Cost of a day:** J = server-minutes + W × unserved player-minutes.
  - An unserved player-minute is one player who wanted to play and couldn't for one minute.
  - **W = 0.5** was fixed before any results. Hosting a player costs 1/100 of a server-minute, and a waiting player is assumed to be worth 50 times that.
  - Results are also reported at **W = 0.05, 0.2 and 2.0**, so no conclusion rests on one weight.
- **Oracle:** the best of 7 *constant* policies (hold; partial 0.9, 0.8, 0.7, 0.6 or 0.5; full), each run on the same day, with the same seed, in the same simulator.
- **Regret** = J(approach) − J(oracle), so lower is better. It can be **negative**, because an approach that adapts during the drop can beat every constant policy.
- **Normalised regret** = regret / J(oracle). S13 costs about 30 × the other days, so raw sums are dominated by it. The headline is the **mean normalised regret across the 13 scenarios**, and raw totals are shown with and without S13.

### 3.2 Secondary metrics
| Metric | Definition | Why |
|---|---|---|
| Cause accuracy | first decision's suspected cause = the scenario's true cause | the diagnosis an operator would act on; later decisions are judged by regret |
| Wins against baselines | per run, C's regret against min(A, B) | is the agent worth it per incident, not just on average |
| Action mix | hold / partial / full counts | behavioural temperament |
| Evidence integrity | cited ids never returned by any tool | fabricated evidence |
| Cost and latency | tokens and wall seconds per decision; provider retries | is it deployable at a 10-minute cadence |
| Run-to-run variance | 3 runs per scenario per model, reported as mean and range | LLM decisions aren't deterministic |

### 3.3 Human expert labels
- **Labeller:** an incident-response practitioner (the author).
- **Items:**
  - 44 decisions, chosen by a fixed rule: for each model, the median run by regret in each scenario, then the first and the last decision of each drop.
  - This yields 22 decisions per model.
  - The author labelled 21 (11 GPT, 10 Qwen).
- **Blind:** no scenario name, model or outcome is shown. The page (`python -m evals.label_server`) shows only what was observable at that minute, plus the agent's decision, rationale, tool calls and cited documents.
- **Rubric** (4 questions):
  - **Action:** good / acceptable / bad. "Acceptable" means defensible, but a better operator would refine the amount.
  - **Cause:** correct / fair given the evidence / wrong.
  - **Reasoning:** sound / partly / unsound.
  - **Evidence use:** relevant / weak / misused.
  - Plus an optional free-text note.

### 3.4 LLM-as-judge
- **Judge:** `gpt-oss:20b` (local), different from both evaluated models.
- **Setup:** it gets the same blind view and the same rubric. It runs twice over all 44 items to measure self-consistency, and its thinking is kept as an audit trail.
- **Reported:**
  - self-agreement (pass 1 against pass 2);
  - agreement with the expert (exact agreement and linear-weighted Cohen's κ);
  - the judge's cause grades against the simulator's true cause.
- **How the result is read:** a judge could stand in for expert review only if it agreed with itself and with the expert at least moderately (κ ≥ 0.4, a common rule of thumb). This threshold was chosen while writing up, not before the runs. The judge's self-agreement was below it on all four questions (best: 0.38 on action), so the conclusion does not depend on the exact cut-off (see README §5).

### 3.5 Protocol that protects the comparison
1. **Freeze:** the simulator, scenarios, scoring, knowledge and agent prompt were frozen at git tag `eval-freeze-1` before the evaluation runs. Every run stores the scenario and config fingerprints.
2. **Same world for everyone:** A, B, H and both C models run on identical days, with identical shared mechanics (scale-up, cooldown, detector).
3. **Repeats:** model-driven runs repeat 3 times; deterministic baselines run once.
4. **Pre-freeze trials kept separately** (`runs_trials/`). They found three environment bugs, all fixed before the freeze; afterwards the baselines were rerun and verified unchanged across 39 runs.
5. **No hand-typed results:** every reported number is regenerated from run files by `python -m evals.report`.
6. **Stated biases:**
   - Retrieval is an upper bound (author-written runbooks; postmortems state the hindsight-best policy).
   - B's 0.8 fraction coincides with an oracle candidate.
   - There is one labeller.
