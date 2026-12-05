"""Convert logged eval runs into compact replay files for the website.

    python -m server.export_web            # reads runs/ (and runs_fake/ for approaches with no real run)

The website never computes or types a result: every number it shows comes from these files, which come from
traces written by `python -m evals.runner`. Runs read from runs_fake/ are marked fake and the site shows a banner.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from sim import config as C
from sim.model import clock
from sim.scenarios import all_scenarios
from sim.tools import seasonal_expected

ROOT = Path(__file__).resolve().parents[1]
APPROACHES = [("A", "A_rules", "Rule-based autoscaler"), ("B", "B_forecast", "Statistical forecast"),
              ("C", "C_agent", "ReAct agent"), ("H", "H_always_hold", "Always hold (reference)")]
P = C.PLATFORMS


def _changes(values: list) -> list:
    """Run-length encode a per-minute series as [[t, value], ...] at each change."""
    out, prev = [], object()
    for t, v in enumerate(values):
        if v != prev:
            out.append([t, v])
            prev = v
    return out


def _compact(rec: dict, fake: bool) -> dict:
    ticks = rec["ticks"]
    col = lambda f: [f(k) for k in ticks]  # noqa: E731
    series = {
        **{f"pop_{p}": col(lambda k, p=p: k["population"][p]) for p in P},
        **{f"att_{p}": col(lambda k, p=p: k["signon_by_platform"][p]["attempts"]) for p in P},
        **{f"ok_{p}": col(lambda k, p=p: k["signon_by_platform"][p]["ok"]) for p in P},
        **{f"blocked_{p}": col(lambda k, p=p: k["signon_by_platform"][p]["blocked"]) for p in P},
        "attempts": col(lambda k: k["signon"]["attempts"]),
        "ok": col(lambda k: k["signon"]["ok"]),
        "failed_cap": col(lambda k: k["signon"]["failed_no_capacity"]),
        "failed_up": col(lambda k: k["signon"]["failed_upstream"]),
        "queued": col(lambda k: k["signon"]["queued"]),
        "active": col(lambda k: k["fleet"]["active"]),
        "starting": col(lambda k: k["fleet"]["starting"]),
        "draining": col(lambda k: k["fleet"]["draining"]),
        "cost_cum": col(lambda k: k["cost"]["server_minutes_cum"]),
        "unserved_cum": col(lambda k: k["unserved_cum"]),
        "incident": col(lambda k: 1 if k["incident"] else 0),
    }
    upstream = {p: _changes([k["upstream"][p] for k in ticks]) for p in P}
    health = {s: _changes([k["service_health"][s] for k in ticks]) for s in ticks[0]["service_health"]}
    decisions = []
    for d in rec["decisions"]:
        m = d.get("meta", {})
        decisions.append({"t": d["t"], "clock": d["clock"], "decision": d["decision"],
                          "snapshot": {k: d["snapshot"][k] for k in ("drop_pct", "observed_players", "reference_players",
                                                                      "change_30m_pct", "minutes_since_trigger", "fleet_at_trigger")},
                          "meta": {k: m.get(k) for k in ("usage", "steps", "tools_called", "cited_unseen", "wall_s") if k in m}})
    return {"scenario_id": rec["scenario_id"], "approach": rec["approach"], "run": rec.get("run", 0), "fake": fake,
            "banner": rec.get("banner"), "scenario_fingerprint": rec.get("scenario_fingerprint"),
            "config_fingerprint": rec.get("config_fingerprint"), "error": rec.get("error"),
            "series": series, "upstream": upstream, "health": health, "decisions": decisions,
            "incidents": rec.get("incidents", []), "totals": rec.get("totals", {}), "score": rec.get("score")}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", default=str(ROOT / "runs"))
    ap.add_argument("--fake-runs", default=str(ROOT / "runs_fake"))
    ap.add_argument("--out", default=str(ROOT / "web" / "public" / "data"))
    a = ap.parse_args(argv)
    runs, fake_runs, out = Path(a.runs), Path(a.fake_runs), Path(a.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    index = {"config": {"players_per_server": C.PLAYERS_PER_SERVER, "spin_up_min": C.SPIN_UP_MIN, "max_starts_per_min": C.MAX_STARTS_PER_MIN,
                        "default_w": C.DEFAULT_W, "sensitivity_w": list(C.SENSITIVITY_W), "config_fingerprint": C.config_fingerprint()},
             "approaches": [{"code": c, "name": n, "label": label} for c, n, label in APPROACHES], "scenarios": []}
    n_files = 0
    for sc in all_scenarios():
        sdir = out / sc.id
        sdir.mkdir()
        available = []
        for code, name, _ in APPROACHES:
            for src, fake in ((runs, False), (fake_runs, True)):
                files = sorted(src.glob(f"{sc.id}__{name}__*.json"))
                if not files:
                    continue
                run_ids = []
                for f in files:
                    rec = json.loads(f.read_text())
                    if rec.get("error") or not rec.get("ticks"):
                        continue
                    if rec.get("scenario_fingerprint") != sc.fingerprint():
                        print(f"skip stale trace {f.name}: scenario changed since it was written")
                        continue
                    comp = _compact(rec, fake)
                    (sdir / f"{code}_{comp['run']}.json").write_text(json.dumps(comp, separators=(",", ":")))
                    run_ids.append(comp["run"])
                    n_files += 1
                if run_ids:
                    available.append({"code": code, "runs": sorted(run_ids), "fake": fake})
                    break  # a real run wins over a fake one
        orc_file = runs / f"{sc.id}__oracle.json"
        orc = json.loads(orc_file.read_text()) if orc_file.exists() else None
        expected = [round(sum(seasonal_expected(t).values())) for t in range(sc.duration)]
        events = []
        for o in sc.outages:  # timing only: the kind of outage is the hidden cause and is not exported
            events += [{"t": o.start, "type": "drop_start", "platform": o.platform}, {"t": o.end, "type": "drop_end", "platform": o.platform}]
        scen = {"id": sc.id, "title": sc.title, "caption": sc.caption, "viz": sc.viz, "duration": sc.duration,
                "fingerprint": sc.fingerprint(), "hidden_cause": sc.cause.value, "forecast_total": expected,
                "calendar": [{"t": e.start, "clock": clock(e.start), "end": e.end, "kind": e.kind, "text": e.text} for e in sc.calendar],
                "events": sorted(events, key=lambda e: e["t"]), "oracle": orc}
        (sdir / "scenario.json").write_text(json.dumps(scen, separators=(",", ":")))
        index["scenarios"].append({"id": sc.id, "title": sc.title, "caption": sc.caption, "viz": sc.viz, "approaches": available})
    (out / "index.json").write_text(json.dumps(index, indent=1))
    print(f"wrote {n_files} replay files for {len(index['scenarios'])} scenarios to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
