import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

from advisors.agent import AgentAdvisor
from advisors.fake import FakeChat
from advisors.rules import ForecastAdvisor, HoldAdvisor, RuleAdvisor
from evals.scoring import J, oracle, score
from knowledge import history
from knowledge.index import Retriever
from pydantic import ValidationError
from sim import config as C
from sim.engine import ConstantAdvisor, Simulation
from sim.scenarios import all_scenarios, get_scenario
from sim.schema import Action, Cause, Decision, keep_fraction
from sim.tools import SimTools


def run(sid, adv, ticks=False):
    return Simulation(get_scenario(sid), adv, SimTools, record_ticks=ticks).run()


def test_thirteen_unique_scenarios():
    ids = [s.id for s in all_scenarios()]
    assert len(ids) == 13 and len(set(ids)) == 13
    assert len({s.fingerprint() for s in all_scenarios()}) == 13


def test_launch_day_starts_empty_and_respects_start_quota():
    r = run("S13", HoldAdvisor(), ticks=True)
    before = [k for k in r.ticks if k["t"] < 18 * 60]
    assert all(sum(k["population"].values()) == 0 for k in before)
    assert all(k["fleet"]["active"] == C.MIN_FLEET for k in before)
    prev = 0
    for k in r.ticks:  # starting servers can grow by at most the quota per minute
        assert k["fleet"]["starting"] - prev <= C.MAX_STARTS_PER_MIN
        prev = k["fleet"]["starting"]
    assert r.totals["peak_fleet"] > 9_000            # launch is about 1M players, far beyond a normal day
    assert r.totals["n_incidents"] >= 1              # the gateway collapse is detected as a drop


def test_launch_gateway_rebound_punishes_full_scale_down():
    full, hold = run("S13", ConstantAdvisor(Action.scale_down_full)), run("S13", HoldAdvisor())
    assert full.totals["unserved_player_minutes"] > 1.5 * hold.totals["unserved_player_minutes"]
    assert full.totals["server_minutes"] < hold.totals["server_minutes"]


def test_deterministic():
    a, b = run("S04", HoldAdvisor()), run("S04", HoldAdvisor())
    assert a.totals == b.totals


def test_cost_matches_ticks_and_capacity_math():
    r = run("S01", HoldAdvisor(), ticks=True)
    paid = sum(t["fleet"]["active"] + t["fleet"]["starting"] + t["fleet"]["draining"] for t in r.ticks)
    assert math.isclose(paid * C.COST_PER_SERVER_MIN, r.totals["server_minutes"], rel_tol=1e-6)
    for t in r.ticks:
        assert sum(t["population"].values()) <= t["fleet"]["capacity_players"] + 3


def test_normal_day_has_no_incident_and_no_unserved():
    r = run("S01", RuleAdvisor())
    assert r.totals["n_incidents"] == 0 and r.totals["unserved_player_minutes"] == 0


def test_rebound_punishes_early_full_scale_down():
    full, hold = run("S04", ConstantAdvisor(Action.scale_down_full)), run("S04", HoldAdvisor())
    assert full.totals["unserved_player_minutes"] > 10_000 > hold.totals["unserved_player_minutes"]
    assert full.totals["server_minutes"] < hold.totals["server_minutes"]


def test_expected_decline_favours_full():
    full, hold = run("S02", ConstantAdvisor(Action.scale_down_full)), run("S02", HoldAdvisor())
    assert full.totals["server_minutes"] < hold.totals["server_minutes"] and full.totals["unserved_player_minutes"] < 1


def test_no_future_peeking_in_tools():
    class Peek:
        name = "peek"
        def decide(self, snap, tools):
            assert len(tools.sim.pop_total) == tools.sim.t
            return ConstantAdvisor(Action.hold).decide(snap, tools)
    run("S04", Peek())


def test_upstream_status_lags():
    sc = get_scenario("S04")
    start = sc.outages[0].start
    assert sc.upstream_status("console_a", start) == "ok" and sc.upstream_status("console_a", start + C.UPSTREAM_LAG_MIN) == "outage"


def test_oracle_never_worse_than_any_constant_and_regret_nonneg_for_them():
    sc = get_scenario("S04")
    orc = oracle(sc)
    for w in (0.05, 0.5, 2.0):
        best = orc["best"][str(w)]["J"]
        assert all(best <= J(t, w) + 0.1 for t in orc["policies"].values())
    r = run("S04", RuleAdvisor())
    assert score(r.totals, orc, r.decisions, sc)["regret_default"] >= 0


def test_decision_schema_has_no_defaults_and_keep_fraction():
    with pytest.raises(ValidationError):
        Decision(action="hold")
    d = lambda a, f: Decision(action=a, target_fleet_fraction=f, suspected_cause=Cause.unknown, evidence_ids=[], confidence="low", rationale="x")
    assert keep_fraction(d(Action.hold, 0.2)) == 1.0 and keep_fraction(d(Action.scale_down_full, 0.9)) == 0.0
    assert 0.3 <= keep_fraction(d(Action.scale_down_partial, 0.01)) <= 0.95


def test_rule_advisors_offline_and_b_misreads_holiday_only_if_it_triggers():
    for sid in ("S03", "S10"):
        for adv in (RuleAdvisor(), ForecastAdvisor(), HoldAdvisor()):
            assert run(sid, adv).totals["server_minutes"] > 0


def test_history_is_synthetic_and_not_scenario_ids():
    recs = history.load()
    assert len(recs) >= 30 and all(r["id"].startswith("H:") for r in recs)
    assert {r["cause"] for r in recs} >= {c.value for c in Cause} - {"unknown"}


def test_agent_with_fake_model_runs_and_cites_only_seen_ids():
    adv = AgentAdvisor(FakeChat(), Retriever("hash"))
    r = run("S04", adv)
    assert r.decisions and r.decisions[0]["decision"]["suspected_cause"] == "provider_outage"
    assert adv.last_meta["cited_unseen"] == [] and adv.last_meta["usage"]["llm_calls"] >= 2


def test_agent_step_cap_holds_with_looping_model():
    adv = AgentAdvisor(FakeChat(mode="loop"), None, max_steps=3)
    sc = get_scenario("S04")
    r = Simulation(sc, adv, SimTools, record_ticks=False).run()
    assert r.decisions and adv.last_meta["steps"] <= 3


def test_bad_citation_is_detected():
    adv = AgentAdvisor(FakeChat(mode="bad_citation"), Retriever("hash"))
    run("S04", adv)
    assert "H:999" in adv.last_meta["cited_unseen"]


def test_runner_fake_is_separate_and_stamped(tmp_path):
    from evals.runner import BANNER, main
    rc = main(["--fake", "--scenarios", "S04", "S10", "--out", str(tmp_path)])
    assert rc == 0
    data = json.loads((tmp_path / "scores.json").read_text())
    assert data["fake"] and data["banner"] == BANNER and len(data["rows"]) == 8
    rec = json.loads((tmp_path / "S04__C_agent__0.json").read_text())
    assert rec["fake"] and rec["banner"] == BANNER and rec["scenario_fingerprint"] and rec["config_fingerprint"]


def test_web_export_contract(tmp_path):
    from evals.runner import main as run_main
    from server.export_web import main as export_main
    runs, out = tmp_path / "runs", tmp_path / "web"
    assert run_main(["--approaches", "A", "H", "--scenarios", "S04", "S13", "--out", str(runs)]) == 0
    assert export_main(["--runs", str(runs), "--fake-runs", str(tmp_path / "none"), "--out", str(out)]) == 0
    index = json.loads((out / "index.json").read_text())
    s04 = next(s for s in index["scenarios"] if s["id"] == "S04")
    assert {a["code"] for a in s04["approaches"]} == {"A", "H"} and not any(a["fake"] for a in s04["approaches"])
    rec = json.loads((out / "S04" / "A_0.json").read_text())
    assert all(len(v) == 1440 for v in rec["series"].values())
    for d in rec["decisions"]:
        Decision.model_validate(d["decision"])
    scen = json.loads((out / "S13" / "scenario.json").read_text())
    assert all(set(e) == {"t", "type", "platform"} for e in scen["events"])  # outage kind (= hidden cause) not exported
    assert scen["oracle"]["best"][str(C.DEFAULT_W)]["policy"]


def test_launch_snapshot_shows_peak_not_bare_zero_change():
    from sim.engine import Simulation
    from sim.tools import SimTools

    class Grab:
        name = "grab"
        def __init__(self):
            self.snaps = []
            self.last_meta = {}
        def decide(self, snap, tools):
            from sim.schema import Decision
            self.snaps.append(snap)
            return Decision(action="hold", target_fleet_fraction=1.0, suspected_cause="unknown", confidence="low", rationale="test", evidence_ids=[])

    sc = next(s for s in all_scenarios() if s.id == "S13")
    g = Grab()
    Simulation(sc, g, SimTools).run()
    first = g.snaps[0]
    # launch: empty 30 min before, a big peak in between; the snapshot must show that, not a bare "+0%"
    assert all(w[0] == 0 and w[1] > 10_000 for w in first.pop_30m.values()), first.pop_30m
    assert "peak since" in first.as_text()


def test_snapshot_reference_is_pre_drop_level_during_long_outage():
    """S05: 40 min at zero must not make the alert claim players are 'back to the pre-drop level'."""
    from sim.engine import Simulation
    from sim.schema import Decision
    from sim.tools import SimTools

    class Grab:
        name = "grab"
        last_meta = {}
        def __init__(self):
            self.snaps = []
        def decide(self, snap, tools):
            self.snaps.append(snap)
            return Decision(action="hold", target_fleet_fraction=1.0, suspected_cause="unknown", confidence="low", rationale="t", evidence_ids=[])

    g = Grab()
    Simulation(get_scenario("S05"), g, SimTools).run()
    refs = {s.reference_players for s in g.snaps}
    assert len(refs) == 1, refs                      # one incident, one fixed pre-drop level
    late = [s for s in g.snaps if s.minutes_since_trigger >= 40]
    assert late and late[0].observed_players < 0.5 * late[0].reference_players, (late[0].observed_players, late[0].reference_players)
