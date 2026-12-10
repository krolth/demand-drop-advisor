"""Every number in the README comes from here. Reads runs/ (A, B, H, Qwen C), runs_openai/ (GPT C), runs_trials/, labels/.

    python -m evals.report            # markdown tables to stdout
"""
from __future__ import annotations

import glob
import json
import statistics as st
from collections import Counter
from pathlib import Path

from sim import config as C
from sim.scenarios import all_scenarios

ROOT = Path(__file__).resolve().parents[1]
WS = [str(w) for w in C.SENSITIVITY_W]
W = str(C.DEFAULT_W)


def load(d: str, ap: str) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for f in sorted(glob.glob(str(ROOT / d / f"S*__{ap}__*.json"))):
        r = json.loads(Path(f).read_text())
        out.setdefault(r["scenario_id"], []).append(r)
    for v in out.values():
        v.sort(key=lambda r: r["run"])
    return out


def fmt(x: float) -> str:
    return f"{x:,.0f}"


def main() -> None:
    scs = all_scenarios()
    A, B, H = load("runs", "A_rules"), load("runs", "B_forecast"), load("runs", "H_always_hold")
    Q, G = load("runs", "C_agent"), load("runs_openai", "C_agent")
    errs = [r["scenario_id"] for D in (A, B, H, Q, G) for v in D.values() for r in v if r.get("error")]
    print(f"runs: A {sum(map(len, A.values()))}, B {sum(map(len, B.values()))}, H {sum(map(len, H.values()))}, "
          f"Qwen {sum(map(len, Q.values()))}, GPT {sum(map(len, G.values()))}; runs with errors: {len(errs)}\n")

    # ---- table 1: regret per scenario at the default weight -------------------------------------------------------
    print(f"### Regret per scenario (W = {W}; lower is better; C = mean of 3 runs, range in brackets)\n")
    print("| Scenario | True cause | Best constant policy | A rules | B forecast | H hold | C Qwen | C GPT |")
    print("|---|---|---|--:|--:|--:|--:|--:|")
    for sc in scs:
        s = sc.id
        orc = A[s][0]["score"]["oracle_default"]
        reg = lambda r: r["score"]["regret"][W]  # noqa: E731
        c = lambda rs: f"{fmt(st.mean(map(reg, rs)))} ({fmt(min(map(reg, rs)))}–{fmt(max(map(reg, rs)))})"  # noqa: E731
        print(f"| {s} {sc.title} | {sc.cause.value} | {orc['policy']} | {fmt(reg(A[s][0]))} | {fmt(reg(B[s][0]))} | {fmt(reg(H[s][0]))} | {c(Q[s])} | {c(G[s])} |")

    # ---- table 2: normalised summary + sensitivity -----------------------------------------------------------------
    print("\n### Summary: mean normalised regret (regret / hindsight-best cost, %), all 13 scenarios; C per run\n")
    print("| Weight W | A rules | B forecast | H hold | C Qwen runs 1/2/3 | C GPT runs 1/2/3 |")
    print("|---|--:|--:|--:|--:|--:|")
    for w in WS:
        nb = {}
        for D, k in ((A, "A"), (B, "B"), (H, "H")):
            nb[k] = st.mean(100 * D[s][0]["score"]["regret"][w] / _oj(s, w) for s in D)
        qs = [st.mean(100 * Q[s][i]["score"]["regret"][w] / _oj(s, w) for s in Q) for i in range(3)]
        gs = [st.mean(100 * G[s][i]["score"]["regret"][w] / _oj(s, w) for s in G) for i in range(3)]
        mark = " (default)" if w == W else ""
        print(f"| {w}{mark} | {nb['A']:.2f} | {nb['B']:.2f} | {nb['H']:.2f} | {' / '.join(f'{x:.2f}' for x in qs)} | {' / '.join(f'{x:.2f}' for x in gs)} |")

    print("\n### Raw regret totals at W = 0.5 (S13 launch day dominates; shown with and without it)\n")
    print("| | A rules | B forecast | H hold | C Qwen runs 1/2/3 | C GPT runs 1/2/3 |")
    print("|---|--:|--:|--:|--:|--:|")
    for label, keep in (("all 13 scenarios", lambda s: True), ("without S13", lambda s: s != "S13")):
        t = lambda D, i=0: sum(D[s][i]["score"]["regret"][W] for s in D if keep(s))  # noqa: E731
        print(f"| {label} | {fmt(t(A))} | {fmt(t(B))} | {fmt(t(H))} | {' / '.join(fmt(t(Q, i)) for i in range(3))} | {' / '.join(fmt(t(G, i)) for i in range(3))} |")

    # ---- wins ------------------------------------------------------------------------------------------------------
    print("\n### How often C matches or beats the best baseline (min of A, B) per run, scenarios with a drop\n")
    drop = [s for s in Q if Q[s][0]["score"]["n_decisions"] > 0]
    for name, D in (("Qwen", Q), ("GPT", G)):
        win = tie = lose = 0
        for s in drop:
            base = min(A[s][0]["score"]["regret"][W], B[s][0]["score"]["regret"][W])
            for r in D[s]:
                x = r["score"]["regret"][W]
                if abs(x - base) < 1:
                    tie += 1
                elif x < base:
                    win += 1
                else:
                    lose += 1
        print(f"- {name}: better {win}, tie {tie}, worse {lose} of {win + tie + lose} runs ({len(drop)} scenarios x 3)")
    neg = [(n, s, r["run"] + 1, r["score"]["regret"][W]) for n, D in (("Qwen", Q), ("GPT", G)) for s in D for r in D[s] if r["score"]["regret"][W] < 0]
    print(f"- negative regret (beat the best constant policy): {neg}")

    # ---- cause, cost, behaviour -------------------------------------------------------------------------------------
    print("\n### Agent behaviour and cost (all decisions, 3 runs)\n")
    print("| | Qwen 3.8 27B (local) | GPT-5.4 mini (API) |")
    print("|---|--:|--:|")
    rows = {}
    for name, D in (("Qwen", Q), ("GPT", G)):
        recs = [r for v in D.values() for r in v]
        decs = [d for r in recs for d in r["decisions"]]
        cc = [r["score"]["cause_correct"] for r in recs if r["score"]["cause_correct"] is not None]
        acts = Counter(d["decision"]["action"] for d in decs)
        u = [d["meta"].get("usage") or {} for d in decs]
        rows[name] = {
            "decisions": len(decs),
            "first-call cause correct": f"{sum(cc)} / {len(cc)}",
            "actions: hold / partial / full": f"{acts['hold']} / {acts['scale_down_partial']} / {acts['scale_down_full']}",
            "mean tool steps per decision": f"{st.mean(d['meta'].get('steps', 0) for d in decs):.1f}",
            "mean tokens per decision (in + out)": fmt(st.mean(x.get("input_tokens", 0) + x.get("output_tokens", 0) for x in u)),
            "mean wall time per decision (s)": f"{st.mean(d['meta'].get('wall_s', 0) for d in decs):.1f}",
            "max wall time per decision (s)": f"{max(d['meta'].get('wall_s', 0) for d in decs):.1f}",
            "provider retries (tool-call parse errors)": sum(len(d["meta"].get("provider_retries") or []) if isinstance(d["meta"].get("provider_retries"), list) else (d["meta"].get("provider_retries") or 0) for d in decs),
            "cited ids never returned by a tool": sum(len(d["meta"].get("cited_unseen", []) or []) for d in decs),
            "model": recs[0].get("llm", {}).get("model", "?"),
        }
    for k in rows["Qwen"]:
        print(f"| {k} | {rows['Qwen'][k]} | {rows['GPT'][k]} |")
    print("\nPer-scenario first-call cause correct (runs 1/2/3, y/n):")
    for s in drop:
        f = lambda D: "".join("y" if r["score"]["cause_correct"] else "n" for r in D[s])  # noqa: E731
        print(f"- {s}: Qwen {f(Q)}  GPT {f(G)}")

    # ---- pre-freeze trials ------------------------------------------------------------------------------------------
    print("\n### Pre-freeze API trials (one GPT run per scenario each; design bugs fixed between them)\n")
    T = {k: load(f"runs_trials/{k}", "C_agent") for k in ("openai_gpt54mini", "openai_gpt54mini_v2", "openai_gpt54mini_v3")}
    print("| Scenario | trial 1 | trial 2 | trial 3 | frozen GPT mean |")
    print("|---|--:|--:|--:|--:|")
    for s in drop:
        vals = [fmt(T[k][s][0]["score"]["regret"][W]) if s in T[k] else "–" for k in T]
        print(f"| {s} | {' | '.join(vals)} | {fmt(st.mean(r['score']['regret'][W] for r in G[s]))} |")

    # ---- judge vs human ---------------------------------------------------------------------------------------------
    print("\n### Judge and labels\n")
    from evals.judge import compare
    compare()


_OJ: dict = {}


def _oj(s: str, w: str) -> float:
    if (s, w) not in _OJ:
        o = json.loads((ROOT / "runs" / f"{s}__oracle.json").read_text())
        _OJ[(s, w)] = o["best"][w]["J"]
    return _OJ[(s, w)]


if __name__ == "__main__":
    main()
