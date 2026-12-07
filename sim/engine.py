"""The simulation loop: demand, sign-ons, fleet, outages with rebounds, the drop detector, and decisions.

One tick = one simulated minute. The only decision an advisor makes is the SCALE-DOWN posture during a detected
drop ("incident"). Everything else is shared by all approaches:

  scale-up    reactive: start servers whenever need (demand + headroom) exceeds active + starting,
              at most MAX_STARTS_PER_MIN per minute (a provisioning quota)
  scale-down  outside an incident: follow the max need of the last COOLDOWN_MIN minutes
              inside an incident: the advisor's latest decision
                 hold                keep the fleet size seen when the drop was detected
                 scale_down_partial  keep fraction f of that fleet (never below current need)
                 scale_down_full     drop to current need immediately
"""
from __future__ import annotations

import math
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Protocol

from sim import config as C
from sim.model import Scenario, clock
from sim.schema import Action, Decision, Snapshot, keep_fraction


class Advisor(Protocol):
    name: str

    def decide(self, snapshot: Snapshot, tools) -> Decision: ...  # noqa: ANN001


@dataclass
class Incident:
    t0: int
    ref_level: float
    fleet_at_trigger: int
    recover_count: int = 0
    decision: Decision | None = None


@dataclass
class Run:
    scenario_id: str
    advisor: str
    ticks: list[dict] = field(default_factory=list)
    decisions: list[dict] = field(default_factory=list)
    incidents: list[dict] = field(default_factory=list)
    totals: dict = field(default_factory=dict)

    def to_json(self) -> dict:
        return {"scenario_id": self.scenario_id, "advisor": self.advisor, "ticks": self.ticks,
                "decisions": self.decisions, "incidents": self.incidents, "totals": self.totals}


class Simulation:
    def __init__(self, scenario: Scenario, advisor: Advisor, tools_factory: Callable[["Simulation"], object] | None = None,
                 record_ticks: bool = True) -> None:
        self.sc = scenario
        self.advisor = advisor
        self.record_ticks = record_ticks
        self.t = 0
        P = C.PLATFORMS
        # recorded history, index = minute (tools may read indexes < current t only)
        self.pop = {p: [] for p in P}
        self.pop_total: list[float] = []
        self.attempts: list[float] = []
        self.new_attempts: list[float] = []
        self.ok: list[float] = []
        self.failed_cap: list[float] = []
        self.queued: list[float] = []
        self.rejected_ours: list[float] = []   # sign-ons that reached us and got 503 from our own failing service
        self.active_h: list[int] = []
        self.starting_h: list[int] = []
        self.draining_h: list[int] = []
        self.cost_cum: list[float] = []
        self.unserved_cum: list[float] = []
        self.tools = tools_factory(self) if tools_factory else None

    # ---- helpers for tools -------------------------------------------------------------------------
    @property
    def now(self) -> int:
        return self.t

    def run(self) -> Run:
        sc, P = self.sc, C.PLATFORMS
        out = Run(sc.id, getattr(self.advisor, "name", "advisor"))
        N = {p: (0.0 if sc.down(p, 0) else sc.target(p, 0)) for p in P}
        R = {p: 0.0 for p in P}
        G = {p: 0.0 for p in P}
        n0 = sum(N.values())
        need0 = max(C.MIN_FLEET, math.ceil(n0 * (1 + C.HEADROOM) / C.PLAYERS_PER_SERVER))
        active, starting, draining = need0, [], []
        need_hist = deque([need0] * C.COOLDOWN_MIN, maxlen=C.COOLDOWN_MIN)
        ntot_hist = deque([n0] * C.SMOOTH_MIN, maxlen=C.SMOOTH_MIN)
        smooth_hist = deque([n0] * C.DETECT_WINDOW_MIN, maxlen=C.DETECT_WINDOW_MIN)
        n_prev, r_prev, new_prev = n0, 0.0, n0 / C.MEAN_SESSION_MIN
        cost_cum = unserved_cum = 0.0
        inc: Incident | None = None
        lockout_until = -1
        last_decision: Decision | None = None

        for t in range(sc.duration):
            self.t = t
            # servers become ready / finish draining
            active += sum(1 for x in starting if x <= t)
            starting = [x for x in starting if x > t]
            draining = [x for x in draining if x > t]
            # outages: disconnect at the start, players give up while it lasts, drift back afterwards
            down = {p: sc.down(p, t) for p in P}
            for p in P:
                if down[p]:
                    if t == 0 or not sc.down(p, t - 1):
                        N[p], R[p] = 0.0, 0.0
                    G[p] = min(C.GIVE_UP_CAP, G[p] + C.GIVE_UP_PER_MIN)
                else:
                    G[p] = G[p] * math.exp(-1.0 / C.RETURN_TAU_MIN) if G[p] > 1e-4 else 0.0

            # ---- controller (observes minute t-1 only) -------------------------------------------------
            demand_obs = n_prev + r_prev + new_prev
            base_need = max(C.MIN_FLEET, math.ceil(demand_obs * (1 + C.HEADROOM) / C.PLAYERS_PER_SERVER))
            need_hist.append(base_need)
            smooth_now, ref = smooth_hist[-1], max(smooth_hist)

            query = False
            if inc is None:
                if t >= lockout_until and t > 0 and smooth_now < C.DROP_FRACTION * ref:
                    inc = Incident(t, ref, active + len(starting))
                    query = True
            else:
                inc.recover_count = inc.recover_count + 1 if smooth_now >= C.RECOVER_FRACTION * inc.ref_level else 0
                if inc.recover_count >= C.RECOVER_MIN or (t - inc.t0) >= C.MAX_INCIDENT_MIN:
                    out.incidents.append({"t0": inc.t0, "t_end": t, "clock0": clock(inc.t0), "clock_end": clock(t),
                                          "ref_level": round(inc.ref_level), "fleet_at_trigger": inc.fleet_at_trigger})
                    inc, lockout_until = None, t + C.RETRIGGER_LOCKOUT_MIN
                elif (t - inc.t0) % C.QUERY_EVERY_MIN == 0:
                    query = True

            applied_decision = None
            if query and inc is not None:
                # compare with the level recorded when the drop was detected; the rolling 30-min peak forgets it during long outages
                snap = self._snapshot(inc, smooth_now, inc.ref_level, active, starting, draining, last_decision)
                t_call = time.perf_counter()
                decision = self.advisor.decide(snap, self.tools)
                meta = dict(getattr(self.advisor, "last_meta", {}) or {})
                meta["wall_s"] = round(time.perf_counter() - t_call, 3)
                inc.decision = last_decision = decision
                applied_decision = decision
                out.decisions.append({"t": t, "clock": clock(t), "decision": decision.model_dump(mode="json"),
                                      "snapshot": snap.model_dump(mode="json"), "meta": meta})

            if inc is not None and inc.decision is not None:
                f = keep_fraction(inc.decision)
                keep = max(base_need, math.ceil(f * inc.fleet_at_trigger)) if f > 0 else base_need
            else:
                keep = max(need_hist)
            keep = max(C.MIN_FLEET, keep)
            have = active + len(starting)
            if base_need > have:
                starting.extend([t + C.SPIN_UP_MIN] * min(base_need - have, C.MAX_STARTS_PER_MIN))
            elif have > keep:
                n = have - keep
                cancel = min(n, len(starting))
                if cancel:
                    starting = sorted(starting)[: len(starting) - cancel]
                n -= cancel
                active -= n
                draining.extend([t + C.DRAIN_MIN] * n)

            # ---- sign-ons --------------------------------------------------------------------------------
            att, new, blocked = {}, {}, 0.0
            blocked_p = {p: 0.0 for p in P}
            for p in P:
                target_eff = sc.target(p, t) * (1 - G[p])
                if down[p]:
                    att[p], new[p] = 0.0, 0.0
                    blocked_p[p] = target_eff / C.RECONNECT_TAU_MIN
                    blocked += blocked_p[p]
                    continue
                N[p] -= N[p] / C.MEAN_SESSION_MIN
                gap = max(0.0, target_eff - N[p] - R[p])
                new[p] = gap / C.RECONNECT_TAU_MIN
                att[p] = new[p] + R[p]
            cap = active * C.PLAYERS_PER_SERVER
            free = max(0.0, cap - sum(N.values()))
            A = sum(att.values())
            admitted = min(A, free)
            for p in P:
                adm = att[p] * admitted / A if A > 0 else 0.0
                N[p] += adm
                R[p] = (att[p] - adm) * (1 - C.RETRY_GIVE_UP)
            failed_cap = A - admitted
            q = sum(R.values())
            unserved_cum += q
            n_total = sum(N.values())
            paid = active + len(starting) + len(draining)
            cost_cum += paid * C.COST_PER_SERVER_MIN

            # ---- record ----------------------------------------------------------------------------------
            for p in P:
                self.pop[p].append(N[p])
            self.pop_total.append(n_total)
            self.attempts.append(A)
            self.new_attempts.append(sum(new.values()))
            self.ok.append(admitted)
            self.failed_cap.append(failed_cap)
            self.queued.append(q)
            self.rejected_ours.append(sum(blocked_p[p] for p in P if sc.ours_down(p, t)))
            self.active_h.append(active)
            self.starting_h.append(len(starting))
            self.draining_h.append(len(draining))
            self.cost_cum.append(cost_cum)
            self.unserved_cum.append(unserved_cum)
            if self.record_ticks:
                out.ticks.append({
                    "t": t, "clock": clock(t),
                    "population": {p: round(N[p]) for p in P},
                    "signon": {"attempts": round(A), "ok": round(admitted), "failed_no_capacity": round(failed_cap),
                               "failed_upstream": round(blocked), "queued": round(q),
                               "rejected_by_us": round(self.rejected_ours[-1])},
                    "signon_by_platform": {p: {"attempts": round(att[p]), "ok": round(att[p] * admitted / A) if A > 0 else 0,
                                               "blocked": round(blocked_p[p])} for p in P},
                    "service_health": sc.service_health(t),
                    "fleet": {"active": active, "starting": len(starting), "draining": len(draining),
                              "capacity_players": cap, "utilization": round(n_total / cap, 3) if cap else 0.0},
                    "upstream": {p: sc.upstream_status(p, t) for p in P},
                    "cost": {"server_minutes_cum": round(cost_cum)},
                    "unserved_cum": round(unserved_cum),
                    "incident": inc is not None,
                    "events": self._events(t),
                    "decision": applied_decision.model_dump(mode="json") if applied_decision else None})

            ntot_hist.append(n_total)
            smooth_hist.append(sum(ntot_hist) / len(ntot_hist))
            n_prev, r_prev, new_prev = n_total, q, sum(new.values())

        if inc is not None:
            out.incidents.append({"t0": inc.t0, "t_end": sc.duration, "clock0": clock(inc.t0), "clock_end": "end",
                                  "ref_level": round(inc.ref_level), "fleet_at_trigger": inc.fleet_at_trigger})
        out.totals = {"server_minutes": round(cost_cum, 1), "unserved_player_minutes": round(unserved_cum, 1),
                      "n_decisions": len(out.decisions), "n_incidents": len(out.incidents),
                      "peak_fleet": max(self.active_h)}
        return out

    # ---- internals ------------------------------------------------------------------------------------
    def _events(self, t: int) -> list[dict]:
        ev = []
        for o in self.sc.outages:
            if o.start == t:
                ev.append({"type": "outage_start", "platform": o.platform, "kind": o.kind})
            if o.end == t:
                ev.append({"type": "outage_end", "platform": o.platform, "kind": o.kind})
        for e in self.sc.calendar:
            if e.start == t:
                ev.append({"type": e.kind, "text": e.text})
        return ev

    def _snapshot(self, inc: Incident, smooth_now: float, ref: float, active: int, starting: list, draining: list,
                  prev: Decision | None) -> Snapshot:
        t = self.t
        change = {}
        window = {}
        for p in C.PLATFORMS:
            now_v = self.pop[p][t - 1] if t >= 1 else 0.0
            then_v = self.pop[p][max(0, t - 31)] if t >= 1 else 0.0
            # None = this platform had ~0 players 30 min ago (e.g. launch), where a percentage is meaningless
            change[p] = round((now_v - then_v) / then_v * 100, 1) if then_v > 1 else (None if now_v > 1 else 0.0)
            window[p] = [round(then_v), round(max(self.pop[p][max(0, t - 31):t] or [0.0])), round(now_v)]
        return Snapshot(t=t, clock=clock(t), minutes_since_trigger=t - inc.t0, drop_pct=round((1 - smooth_now / ref) * 100, 1),
                        reference_players=round(ref), observed_players=round(smooth_now), change_30m_pct=change, pop_30m=window,
                        fleet_active=active, fleet_starting=len(starting), fleet_draining=len(draining),
                        fleet_capacity_players=active * C.PLAYERS_PER_SERVER, fleet_at_trigger=inc.fleet_at_trigger,
                        previous_decision=prev)


class ConstantAdvisor:
    """Applies one fixed action at every decision. Used by the hindsight oracle and as the 'always hold' reference."""

    def __init__(self, action: Action, fraction: float | None = None, name: str | None = None) -> None:
        self.action = action
        self.fraction = {Action.hold: 1.0, Action.scale_down_full: 0.0}.get(action, fraction if fraction is not None else 0.8)
        self.name = name or (action.value if action != Action.scale_down_partial else f"partial_{self.fraction}")

    def decide(self, snapshot: Snapshot, tools) -> Decision:  # noqa: ANN001
        from sim.schema import Cause
        return Decision(action=self.action, target_fleet_fraction=self.fraction, suspected_cause=Cause.unknown,
                        evidence_ids=[], confidence="low", rationale=f"constant policy: {self.name}")
