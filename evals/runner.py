"""Run approaches on scenarios, write traces and a scores file.

  python -m evals.runner --fake                       # offline plumbing check -> runs_fake/, banner, NOT evaluation data
  python -m evals.runner --approaches A B H           # deterministic approaches -> runs/
  python -m evals.runner --approaches C --runs 3      # real model (needs LLM_MODEL + key; EMBEDDINGS=openai|local)
"""
from __future__ import annotations

import argparse
import json
import sys
import traceback
from pathlib import Path

from sim import config as C
from sim.engine import Simulation
from sim.scenarios import all_scenarios
from sim.tools import SimTools
from evals.scoring import oracle, score
from advisors.rules import ForecastAdvisor, HoldAdvisor, RuleAdvisor

BANNER = "FAKE MODEL RUN: NOT EVALUATION DATA"


def make_advisor(code: str, fake: bool):
    if code == "A":
        return RuleAdvisor()
    if code == "B":
        return ForecastAdvisor()
    if code == "H":
        return HoldAdvisor()
    if code == "C":
        from advisors.agent import AgentAdvisor
        if fake:
            from advisors.fake import FakeChat
            from knowledge.index import Retriever
            return AgentAdvisor(FakeChat(), Retriever("hash"))
        from advisors.llm import get_llm
        from knowledge.index import Retriever
        return AgentAdvisor(get_llm(), Retriever())
    raise SystemExit(f"unknown approach {code}")


def run_one(sc, code: str, run_idx: int, fake: bool, out_dir: Path, orc: dict) -> dict:
    adv = make_advisor(code, fake)
    rec = {"scenario_id": sc.id, "approach": adv.name, "run": run_idx, "fake": fake, "banner": BANNER if fake else None,
           "scenario_fingerprint": sc.fingerprint(), "config_fingerprint": C.config_fingerprint(), "error": None}
    if code == "C" and not fake:
        from advisors.llm import describe
        rec["llm"] = describe()
    try:
        run = Simulation(sc, adv, SimTools).run()
        rec.update(run.to_json())
        rec["score"] = score(run.totals, orc, run.decisions, sc)
        rec["cited_unseen"] = sum(len(d["meta"].get("cited_unseen", [])) for d in run.decisions)
    except Exception:  # noqa: BLE001 - a failed run is data
        rec["error"] = traceback.format_exc()[-1500:]
    (out_dir / f"{sc.id}__{adv.name}__{run_idx}.json").write_text(json.dumps(rec))
    return rec


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fake", action="store_true")
    ap.add_argument("--approaches", nargs="+", default=["A", "B", "H", "C"])
    ap.add_argument("--scenarios", nargs="*")
    ap.add_argument("--runs", type=int, default=1, help="repeats for model-driven approaches")
    ap.add_argument("--out", default=None)
    ap.add_argument("--resume", action="store_true", help="skip runs whose file exists")
    a = ap.parse_args(argv)
    out = Path(a.out or ("runs_fake" if a.fake else "runs"))
    out.mkdir(parents=True, exist_ok=True)
    if a.fake:
        print(f"*** {BANNER} ***")
    scs = [s for s in all_scenarios() if not a.scenarios or s.id in a.scenarios]
    rows = []
    for sc in scs:
        orc = oracle(sc)
        (out / f"{sc.id}__oracle.json").write_text(json.dumps(orc))
        for code in a.approaches:
            for i in range(a.runs if code == "C" else 1):
                name = make_advisor(code, True).name if code != "C" or a.fake else "C_agent"
                if a.resume and (out / f"{sc.id}__{name}__{i}.json").exists():
                    continue
                r = run_one(sc, code, i, a.fake, out, orc)
                rows.append({k: r.get(k) for k in ("scenario_id", "approach", "run", "error")} | (r.get("score") or {}))
                print(sc.id, r["approach"], "ERR" if r["error"] else f"regret@0.5={r['score']['regret_default']}")
    # merge with earlier invocations so the summary covers every run in the folder, not only this call
    sf = out / "scores.json"
    old = json.loads(sf.read_text()).get("rows", []) if sf.exists() else []
    key = lambda r: (r.get("scenario_id"), r.get("approach"), r.get("run"))  # noqa: E731
    new_keys = {key(r) for r in rows}
    merged = [r for r in old if key(r) not in new_keys] + rows
    sf.write_text(json.dumps({"fake": a.fake, "banner": BANNER if a.fake else None, "rows": merged}))
    return 1 if any(r.get("error") for r in rows) else 0


if __name__ == "__main__":
    sys.exit(main())
