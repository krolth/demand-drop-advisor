"""Synthetic past drops. Each record comes from really running the simulator on a randomly drawn incident (seeds 1000+,
parameters drawn from ranges; none identical to an evaluation scenario) and recording what the best constant policy was.
No real operational data is used. Regenerate with:  python -m knowledge.history"""
from __future__ import annotations

import json
import random
from pathlib import Path

from sim import config as C
from sim.engine import Simulation
from sim.model import CalendarEvent, Outage, Scenario, hhmm, step, window
from sim.schema import Cause
from evals.scoring import oracle

PATH = Path(__file__).with_name("past_drops.json")
N_RECORDS = 36


def _draw(i: int) -> Scenario:
    rng = random.Random(1000 + i)
    kind = ["provider_outage", "provider_outage", "platform_fault", "global_fault", "expected_decline", "expected_decline",
            "demand_shift", "unknown"][i % 8]
    start = hhmm(rng.randint(17, 21), rng.choice([0, 15, 30, 45]))
    dur = rng.choice([15, 25, 40, 55, 70, 90, 110])
    plat = rng.choice(C.PLATFORMS)
    sid = f"H{i:03d}"
    kw = dict(seed=1000 + i, level=rng.choice([0.9, 1.0, 1.0, 1.1]), split="history")
    if kind == "provider_outage":
        return Scenario(sid, "provider", "", Cause.provider_outage, outages=[Outage(plat, start, start + dur, "provider")], **kw)
    if kind == "platform_fault":
        return Scenario(sid, "platform", "", Cause.platform_fault,
                        outages=[Outage(plat, start, start + min(dur, 80), "ours_platform", "auth error")], **kw)
    if kind == "global_fault":
        return Scenario(sid, "global", "", Cause.global_fault,
                        outages=[Outage("all", start, start + min(dur, 50), "ours_global", "gateway 503")], **kw)
    if kind == "expected_decline":
        if i % 16 < 8:
            return Scenario(sid, "event", "", Cause.expected_decline, modifiers=[(("all",), window(start - 240, start, 1.25, 15)),
                            (("all",), step(start, 0.85, 10))], calendar=[CalendarEvent(start - 240, start, "event", "event ends")], **kw)
        return Scenario(sid, "maint", "", Cause.expected_decline, modifiers=[(("all",), window(start, 1440, 0.3, 10))],
                        calendar=[CalendarEvent(start, None, "maintenance", "planned maintenance")], **kw)
    if kind == "demand_shift":
        return Scenario(sid, "patch", "", Cause.demand_shift, modifiers=[(("all",), step(start, rng.choice([0.65, 0.75]), 50))],
                        calendar=[CalendarEvent(start, None, "patch", "patch released")], **kw)
    return Scenario(sid, "unknown", "", Cause.unknown, modifiers=[(("all",), step(start, rng.choice([0.7, 0.8]), 10))], **kw)


def build_records() -> list[dict]:
    recs = []
    for i in range(N_RECORDS):
        sc = _draw(i)
        orc = oracle(sc)
        best = orc["best"][str(C.DEFAULT_W)]["policy"]
        hold, full = orc["policies"]["hold"], orc["policies"]["scale_down_full"]
        platforms = sorted({o.platform for o in sc.outages}) or ["all"]
        recs.append({
            "id": f"H:{i:03d}", "cause": sc.cause.value, "platforms": platforms,
            "start_clock": f"{(min([o.start for o in sc.outages] + [e.start for e in sc.calendar] + [1200]) // 60):02d}:00",
            "provider_outage": any(o.kind == "provider" for o in sc.outages),
            "our_service_error": any(o.kind != "provider" for o in sc.outages),
            "calendar": sorted({e.kind for e in sc.calendar}),
            "single_platform": len(platforms) == 1 and platforms != ["all"],
            "best_policy": best,
            "unserved_if_full": round(full["unserved_player_minutes"]), "server_minutes_saved_by_full": round(hold["server_minutes"] - full["server_minutes"]),
            "summary": (f"{sc.cause.value.replace('_', ' ')} on {', '.join(platforms)}; "
                        f"{'provider status showed an outage; ' if any(o.kind == 'provider' for o in sc.outages) else ''}"
                        f"{'our service health showed errors; ' if any(o.kind != 'provider' for o in sc.outages) else ''}"
                        f"{'calendar: ' + ', '.join(sorted({e.kind for e in sc.calendar})) + '; ' if sc.calendar else ''}"
                        f"best policy in hindsight: {best}; releasing everything would have left {round(full['unserved_player_minutes'])} "
                        f"unserved player-minutes and saved {round(hold['server_minutes'] - full['server_minutes'])} server-minutes."),
        })
    return recs


def load() -> list[dict]:
    return json.loads(PATH.read_text())


def similar(snapshot_features: dict, k: int = 3, records: list[dict] | None = None) -> list[dict]:
    """Rank past drops by overlap with the observable features of the current drop."""
    records = records if records is not None else load()
    def score(r: dict) -> float:
        s = 0.0
        s += 2.0 * (r["provider_outage"] == snapshot_features["provider_outage"])
        s += 2.0 * (r["our_service_error"] == snapshot_features["our_service_error"])
        s += 1.5 * (bool(r["calendar"]) == bool(snapshot_features["calendar"]))
        s += 1.0 * (r["single_platform"] == snapshot_features["single_platform"])
        return s
    ranked = sorted(records, key=lambda r: (-score(r), r["id"]))
    return [{**r, "match_score": score(r)} for r in ranked[:k]]


if __name__ == "__main__":
    PATH.write_text(json.dumps(build_records(), indent=1))
    print("wrote", PATH)
