"""Hindsight scoring. J = server_minutes + W * unserved_player_minutes. Oracle = best of 7 constant policies run on the same day."""
from __future__ import annotations

from sim import config as C
from sim.engine import ConstantAdvisor, Simulation
from sim.model import Scenario
from sim.schema import Action

ORACLE_POLICIES = ([ConstantAdvisor(Action.hold), ConstantAdvisor(Action.scale_down_full)] +
                   [ConstantAdvisor(Action.scale_down_partial, f) for f in C.ORACLE_PARTIAL_FRACTIONS])


def J(totals: dict, w: float) -> float:
    return totals["server_minutes"] + w * totals["unserved_player_minutes"]


def oracle(sc: Scenario) -> dict:
    """Returns each constant policy's totals and, per weight, the best policy name and J."""
    res = {}
    for pol in ORACLE_POLICIES:
        res[pol.name] = Simulation(sc, pol, record_ticks=False).run().totals
    best = {}
    for w in (*C.SENSITIVITY_W, C.DEFAULT_W):
        name = min(res, key=lambda n: J(res[n], w))
        best[str(w)] = {"policy": name, "J": round(J(res[name], w), 1)}
    return {"policies": res, "best": best}


def score(totals: dict, orc: dict, decisions: list[dict], sc: Scenario) -> dict:
    out = {"server_minutes": totals["server_minutes"], "unserved_player_minutes": totals["unserved_player_minutes"], "regret": {}}
    for w in (*C.SENSITIVITY_W, C.DEFAULT_W):
        out["regret"][str(w)] = round(J(totals, w) - orc["best"][str(w)]["J"], 1)
    out["regret_default"] = out["regret"][str(C.DEFAULT_W)]
    out["oracle_default"] = orc["best"][str(C.DEFAULT_W)]
    causes = [d["decision"]["suspected_cause"] for d in decisions]
    out["cause_correct"] = (causes[0] == sc.cause.value) if causes else None
    out["n_decisions"] = len(decisions)
    return out
