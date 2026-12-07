"""Typed decision and snapshot shared by every approach, the tools, the scorer, and the website.

Fields have no defaults on purpose: some providers' strict JSON-schema modes reject optional fields.
"""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class Action(str, Enum):
    hold = "hold"
    scale_down_partial = "scale_down_partial"
    scale_down_full = "scale_down_full"


class Cause(str, Enum):
    expected_decline = "expected_decline"
    provider_outage = "provider_outage"
    platform_fault = "platform_fault"
    global_fault = "global_fault"
    demand_shift = "demand_shift"
    unknown = "unknown"


class Decision(BaseModel):
    action: Action = Field(description="hold = keep the fleet as it is; scale_down_partial = shrink to target_fleet_fraction of the fleet at the time of the drop; scale_down_full = shrink to what current demand needs plus headroom.")
    target_fleet_fraction: float = Field(description="1.0 for hold; 0.5 to 0.95 for scale_down_partial; 0.0 for scale_down_full.")
    suspected_cause: Cause = Field(description=(
        "Your best guess at why players dropped. expected_decline = a normal or scheduled dip (time of day, an event ending, "
        "announced maintenance); provider_outage = a platform provider's own network is down (their status page, not our services); "
        "platform_fault = OUR service failing for ONE platform (e.g. our certificate or auth for that platform); "
        "global_fault = OUR service failing for ALL platforms at once (e.g. our sign-on gateway); "
        "demand_shift = players genuinely leaving and settling lower (e.g. after an unpopular patch); "
        "unknown = the data cannot tell."))
    evidence_ids: list[str] = Field(description="Ids copied exactly from tool output that support the decision, e.g. H:012 (a past drop) or N:03 (an ops note). Only ids that appeared in tool output.")
    confidence: Literal["low", "medium", "high"]
    rationale: str = Field(description="Two to four sentences: what you think is happening and why this action costs least.")


def keep_fraction(d: Decision) -> float:
    """Fraction of the fleet-at-trigger the decision keeps (1.0 hold, 0.0 means 'follow demand')."""
    if d.action == Action.hold:
        return 1.0
    if d.action == Action.scale_down_full:
        return 0.0
    return min(0.95, max(0.3, d.target_fleet_fraction))


class Snapshot(BaseModel):
    t: int
    clock: str
    minutes_since_trigger: int
    drop_pct: float                       # drop of smoothed concurrent players vs the reference level
    reference_players: int
    observed_players: int
    change_30m_pct: dict[str, float | None]  # per platform, % change over the last 30 minutes; None = was ~0 then
    pop_30m: dict[str, list[int]] = {}       # per platform [players 30 min ago, peak since then, now]
    fleet_active: int
    fleet_starting: int
    fleet_draining: int
    fleet_capacity_players: int
    fleet_at_trigger: int
    previous_decision: Decision | None

    def as_text(self) -> str:
        ch = ", ".join(f"{p} {v:+.0f}%" if v is not None else f"{p} up from ~0 (was empty 30 min ago)" for p, v in self.change_30m_pct.items())
        pw = "; ".join(f"{p} {a:,} / {m:,} / {n:,}" for p, (a, m, n) in self.pop_30m.items())
        prev = (f"previous decision: {self.previous_decision.action.value} "
                f"(fraction {self.previous_decision.target_fleet_fraction}; suspected cause then: {self.previous_decision.suspected_cause.value})"
                if self.previous_decision else "previous decision: none (first look)")
        lines = [
            f"DROP ALERT at {self.clock} ({self.minutes_since_trigger} min since the drop was detected)",
            f"concurrent players now {self.observed_players} vs {self.reference_players} before the drop ({self.drop_pct:.0f}% lower)",
        ]
        # then/peak/now says more than a percentage (a launch reads +0% from empty to empty); % only for old snapshots
        lines.append(f"players by platform (30 min ago / peak since / now): {pw}" if pw else f"change over the last 30 min by platform: {ch}")
        lines.append(f"fleet: {self.fleet_active} active, {self.fleet_starting} starting, {self.fleet_draining} draining; "
                     f"capacity {self.fleet_capacity_players} players; {self.fleet_at_trigger} servers when the drop was detected")
        lines.append(prev)
        return "\n".join(lines)
