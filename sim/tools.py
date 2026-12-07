"""Read-only tool surface the advisors can use. Nothing here can see past the current minute."""
from __future__ import annotations

from sim import config as C
from sim.model import Scenario, clock, diurnal


def seasonal_expected(t: int) -> dict[str, float]:
    """Typical-day expectation per platform at minute-of-day t, from the shape of an ordinary weekday (level 1.0).
    It knows nothing about holidays or events: that blind spot is deliberate and is what approach B suffers from."""
    return {p: C.SHARES[p] * C.PEAK_CONCURRENT * diurnal(t) for p in C.PLATFORMS}


class SimTools:
    def __init__(self, sim) -> None:  # noqa: ANN001
        self.sim = sim
        self.sc: Scenario = sim.sc
        self.knowledge = None  # set by knowledge.index when available

    def _t(self) -> int:
        return self.sim.t

    def get_forecast(self) -> dict:
        t = self._t()
        exp = seasonal_expected(t)
        obs = {p: (self.sim.pop[p][t - 1] if t >= 1 else 0.0) for p in C.PLATFORMS}
        tot_e, tot_o = sum(exp.values()), sum(obs.values())
        return {"clock": clock(t), "expected": {p: round(v) for p, v in exp.items()}, "observed": {p: round(v) for p, v in obs.items()},
                "ratio_total": round(tot_o / tot_e, 3) if tot_e else 1.0,
                "ratio": {p: round(obs[p] / exp[p], 3) for p in exp}}

    def get_upstream_status(self) -> dict:
        t = self._t()
        return {p: self.sc.upstream_status(p, t) for p in C.PLATFORMS}

    def get_service_health(self) -> dict:
        return self.sc.service_health(self._t())

    def get_calendar(self) -> list[dict]:
        t = self._t()
        return [{"kind": e.kind, "text": e.text, "start": clock(e.start), "end": clock(e.end) if e.end is not None else None}
                for e in self.sc.calendar_visible(t)]

    def get_signon_breakdown(self) -> dict:
        t = self._t()
        if t < 1:
            return {}
        i = t - 1
        # attempts/ok/failed count sign-ons our allocator handled; requests our own failing gateway or auth
        # answered with 503 never reach it, but our logs see them, so they are reported separately
        return {"attempts": round(self.sim.attempts[i]), "ok": round(self.sim.ok[i]), "failed_no_capacity": round(self.sim.failed_cap[i]),
                "queued_retrying": round(self.sim.queued[i]), "rejected_by_our_services_503": round(self.sim.rejected_ours[i])}

    def get_recent_population(self, minutes: int = 60) -> list[dict]:
        t = self._t()
        lo = max(0, t - minutes)
        return [{"clock": clock(i), **{p: round(self.sim.pop[p][i]) for p in C.PLATFORMS}} for i in range(lo, t, 5)]
