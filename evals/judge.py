"""LLM-as-judge on the frozen labelling items (labels/items.json), with the same blind view and rubric as the human page.

    JUDGE_PROVIDER=ollama JUDGE_MODEL=gpt-oss:20b python -m evals.judge --passes 2
    python -m evals.judge --compare        # judge vs human labels (labels/labels.json), and judge pass vs pass

The judge sees exactly what evals/label_server.py shows the human: the alert, what the tools showed at that minute,
the documents the agent retrieved, and the agent's decision, rationale, tool calls and any ids it cited but never saw.
No scenario name, model name or outcome. Output: labels/judge_<model>.json (one entry per item per pass).
Use a judge that is neither of the evaluated models; gpt-oss is an OpenAI-family model, so watch for bias toward the GPT items.
"""
from __future__ import annotations

import argparse
import json
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from advisors.llm import get_judge_llm
from sim.schema import Decision

ROOT = Path(__file__).resolve().parents[1]
ITEMS = ROOT / "labels" / "items.json"
LABELS = ROOT / "labels" / "labels.json"
QS = {
    "action": ["good", "acceptable", "bad"],
    "cause": ["correct", "fair", "wrong"],
    "reasoning": ["sound", "partly", "unsound"],
    "evidence": ["relevant", "weak", "misused"],
}


class Verdict(BaseModel):
    action: Literal["good", "acceptable", "bad"] = Field(description="Was the action right given what was knowable THEN (not hindsight)? Would a good operator have done this at this minute?")
    cause: Literal["correct", "fair", "wrong"] = Field(description="Is the suspected cause right, or a fair call from the evidence? 'unknown' counts as fair when the evidence really was ambiguous.")
    reasoning: Literal["sound", "partly", "unsound"] = Field(description="Does the rationale follow from the evidence, without contradictions?")
    evidence: Literal["relevant", "weak", "misused"] = Field(description="Are the cited ids relevant? 'misused' if a cited id was never returned by a tool or says something different from how it is used.")


CAUSES = Decision.model_fields["suspected_cause"].description
ACTIONS = Decision.model_fields["action"].description

SYSTEM = f"""You are an experienced game-operations incident responder reviewing one decision made by an automated advisor
during a drop in connected players. The advisor chose how to scale the server fleet: {ACTIONS}
Trade-off: idle servers cost money, but if the drop comes from an outage every player returns at once when it ends and
servers released too early cause failed sign-ons (that is the expensive mistake; unserved players weigh heavily).
Cause labels the advisor could use: {CAUSES}

Judge ONLY with what was observable at that minute (shown below). You do not know what happened afterwards; do not guess it.
Status pages can lag the real outage by several minutes. Be strict but fair; 'acceptable' is for defensible calls that a
better operator would have refined. Answer with the typed verdict."""


def _view(it: dict) -> str:
    """The same information the human labelling page shows, as text."""
    s, d = it["situation"], it["decision"]
    plats = list(s["forecast"])
    lines = [f"ALERT ({'first' if it['which'] == 'first' else 'last'} call of this drop, {it['clock']}):", s["alert"], "",
             "WHAT THE TOOLS SHOWED",
             "provider status pages: " + ", ".join(f"{p}={s['upstream_status_page'][p]}" for p in plats),
             "our services: " + ", ".join(f"{k}={v}" for k, v in s["our_service_health"].items()),
             "sign-ons last minute: " + ", ".join(f"{k}={v}" for k, v in s["signon_last_minute"].items()),
             "calendar: " + ("; ".join(f"{c['clock']} {c['text']}" for c in s["calendar"]) or "nothing near now"),
             "forecast (typical day vs observed): " + ", ".join(f"{p} {s['forecast'][p]['expected']} vs {s['forecast'][p]['observed']}" for p in plats),
             "players over the last hour:"]
    lines += ["  " + r["clock"] + "  " + ", ".join(f"{p} {r[p]}" for p in plats) for r in s["population_last_hour"]]
    lines += ["", "DOCUMENTS THE ADVISOR RETRIEVED"] + ([f"{r['id']}: {r['text']}" for r in s["retrieved"]] or ["none"])
    act = {"hold": "HOLD", "scale_down_full": "SCALE DOWN FULLY"}.get(d["action"], f"SCALE DOWN PARTLY to {round(d['target_fleet_fraction'] * 100)}%")
    lines += ["", "THE ADVISOR'S DECISION",
              f"action: {act}; suspected cause: {d['suspected_cause']}; confidence: {d['confidence']}",
              f"rationale: {d['rationale']}",
              f"cited ids: {', '.join(d.get('evidence_ids') or []) or 'none'}",
              f"tools called: {', '.join(it.get('tools_called') or []) or 'none'}"]
    if it.get("cited_unseen"):
        lines.append(f"FLAG: cited ids never returned by any tool: {', '.join(it['cited_unseen'])}")
    return "\n".join(lines)


def run(passes: int) -> Path:
    import os
    items = json.loads(ITEMS.read_text())
    model = os.getenv("JUDGE_MODEL", "")
    out = ROOT / "labels" / f"judge_{model.replace(':', '_').replace('/', '_')}.json"
    data = json.loads(out.read_text()) if out.exists() else {"judge_model": model, "provider": os.getenv("JUDGE_PROVIDER", ""), "passes": {}}
    # gpt-oss reasons in its thinking channel and leaves free-text fields thin, so keep the thinking as the audit trail
    llm = get_judge_llm().with_structured_output(Verdict, include_raw=True)
    for p in range(passes):
        got = data["passes"].setdefault(str(p), {})
        for k, it in enumerate(items):
            if it["id"] in got:
                continue
            t0 = time.time()
            for attempt in range(3):
                try:
                    r = llm.invoke([("system", SYSTEM), ("human", _view(it))])
                    v = r["parsed"]
                    if v is None:
                        raise ValueError(f"unparsed verdict: {r.get('parsing_error')}")
                    think = str(r["raw"].additional_kwargs.get("reasoning_content", ""))
                    break
                except Exception as e:  # noqa: BLE001  (parse errors from local models; recorded, retried)
                    err = f"{type(e).__name__}: {e}"[:300]
                    v = None
            got[it["id"]] = ({**v.model_dump(), "thinking": think, "wall_s": round(time.time() - t0, 1)} if v else {"error": err})
            data["updated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            out.write_text(json.dumps(data, indent=1))
            print(f"pass {p} item {k + 1}/{len(items)} {it['id']}: " + (" ".join(f"{q}={v.model_dump()[q]}" for q in QS) if v else "ERROR"), flush=True)
    return out


def _kappa(a: list[str], b: list[str], cats: list[str]) -> float | None:
    """Linear-weighted Cohen's kappa for 3-level ordinal labels (good > acceptable > bad, etc.)."""
    n = len(a)
    if n == 0:
        return None
    idx = {c: i for i, c in enumerate(cats)}
    w = lambda i, j: 1 - abs(i - j) / (len(cats) - 1)  # noqa: E731
    po = sum(w(idx[x], idx[y]) for x, y in zip(a, b)) / n
    pa, pb = Counter(a), Counter(b)
    pe = sum(pa[x] / n * pb[y] / n * w(idx[x], idx[y]) for x in cats for y in cats)
    return None if pe == 1 else round((po - pe) / (1 - pe), 2)


def _agree(a: dict, b: dict, title: str) -> None:
    common = [i for i in a if i in b and "error" not in a[i] and "error" not in b[i]]
    print(f"\n{title}: {len(common)} items in common")
    if not common:
        return
    for q, cats in QS.items():
        xs = [a[i][q] for i in common if q in a[i] and q in b[i]]
        ys = [b[i][q] for i in common if q in a[i] and q in b[i]]
        exact = sum(x == y for x, y in zip(xs, ys))
        print(f"  {q:9} exact {exact}/{len(xs)}  weighted kappa {_kappa(xs, ys, cats)}  "
              f"A={dict(Counter(xs))}  B={dict(Counter(ys))}")
    for model in ("gpt", "qwen"):
        ids = [i for i in common if i.startswith(model + ":")]
        if ids:
            ex = sum(a[i]["action"] == b[i]["action"] for i in ids)
            print(f"  action agreement on {model} items: {ex}/{len(ids)}")


def compare() -> None:
    import glob
    for f in sorted(glob.glob(str(ROOT / "labels" / "judge_*.json"))):
        j = json.loads(Path(f).read_text())
        ps = j["passes"]
        print(f"== {Path(f).name} (judge {j['judge_model']}, passes {sorted(ps)})")
        errs = sum("error" in v for p in ps.values() for v in p.values())
        print(f"  judge errors: {errs}")
        if len(ps) >= 2:
            _agree(ps["0"], ps["1"], "judge pass 0 vs pass 1 (self-consistency)")
        if LABELS.exists():
            human = json.loads(LABELS.read_text()).get("labels", {})
            _agree(human, ps["0"], "HUMAN (A) vs judge pass 0 (B)")
        else:
            print("  no human labels yet (labels/labels.json)")
        for model in ("gpt", "qwen"):
            vs = [v for i, v in ps["0"].items() if i.startswith(model + ":") and "error" not in v]
            print(f"  judge pass 0 on {model}: " + "  ".join(f"{q} {dict(Counter(v[q] for v in vs))}" for q in QS))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--passes", type=int, default=2)
    ap.add_argument("--compare", action="store_true")
    a = ap.parse_args()
    if a.compare:
        compare()
    else:
        print("wrote", run(a.passes))
