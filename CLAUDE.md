# Demand-Drop Advisor: working rules (build mode)

Read docs/FLEET_VIZ_SPEC.md before touching the web app.

Goal: a capstone for AI System Design. Decide hold / partial / full scale-down when player count drops. Due Thu Dec 10 11:59 PM IST.

## Hard rules
1. Never fabricate results. Every number in README/docs comes from `runs/` produced by `python -m evals.runner`. No typed-in metrics.
2. Fake-model runs go to `runs_fake/` and are stamped "FAKE MODEL RUN: NOT EVALUATION DATA". Never copy them into README or the video.
3. Freeze ground truth: once real runs exist, do not change `sim/config.py`, `sim/scenarios.py`, scoring, or `knowledge/` without rerunning ALL approaches. Fingerprints are stored in every run.
4. Synthetic only. No employer data, names, logos or internal platform names. Platforms stay generic (console_a, console_b, pc).
5. Tests stay green: `EMBEDDINGS=hash python -m pytest -q tests`.
6. No secrets in the repo.
7. Authored ops notes make retrieval-assisted accuracy an UPPER BOUND; say so in the README.

## Built and tested offline (19 tests)
Simulator, 13 scenarios (S13 Launch day added Dec 5), hindsight oracle and regret (weights 0.05/0.2/0.5/2.0; default 0.5 chosen a priori), approaches A, B, always-hold, agent C with a fake model, tools, synthetic past drops, runner, traces.

## Website (built Dec 5)
Replay site in `web/` (Vite + React + TS + ECharts; topology is custom SVG + canvas, not React Flow). Data comes from `python -m server.export_web`. Re-export after any new runs.

## NOT tested yet (needs your key / network)
- Real LLM calls (`advisors/llm.py`), tool-call formatting with your provider, structured output on your model
- Real embeddings (`EMBEDDINGS=openai|local`) and retrieval quality
- Token usage and cost numbers, latency

## Plan
- Sun: set keys, run `python -m evals.runner --approaches C --scenarios S04` once, fix provider issues; then all scenarios x 3 runs.
- Mon: run A/B/H (instant), score, hand-label ~15-20 decisions for the LLM-as-judge check, failure analysis in README.
- Tue-Wed: visualization P0 (topology + population chart + replay), live mode if time.
- Thu: README (4-5 pages), 3-minute video, submit before the deadline.

## Assumptions to confirm (also list in README)
Shared reactive scale-up and cooldown for all approaches; only the scale-down posture during a detected drop differs. B's partial fraction (0.8) was set before running and equals one oracle candidate: note this.
