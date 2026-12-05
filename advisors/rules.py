"""Approaches A, B and the always-hold reference. Deterministic; no model calls."""
from __future__ import annotations

from sim.schema import Action, Cause, Decision, Snapshot


class RuleAdvisor:  # A: scale down whenever players drop
    name = "A_rules"

    def decide(self, snapshot: Snapshot, tools) -> Decision:  # noqa: ANN001
        return Decision(action=Action.scale_down_full, target_fleet_fraction=0.0, suspected_cause=Cause.unknown, evidence_ids=[],
                        confidence="low", rationale="rule: population fell, release servers")


class ForecastAdvisor:  # B: seasonal forecast + threshold + grace
    name = "B_forecast"
    NEAR_EXPECTED = 0.85
    GRACE_MIN = 30
    PARTIAL = 0.8

    def decide(self, snapshot: Snapshot, tools) -> Decision:  # noqa: ANN001
        f = tools.get_forecast()
        r = f["ratio_total"]
        if r >= self.NEAR_EXPECTED:
            return Decision(action=Action.scale_down_full, target_fleet_fraction=0.0, suspected_cause=Cause.expected_decline, evidence_ids=[],
                            confidence="medium", rationale=f"observed/forecast={r}: near the seasonal expectation")
        if snapshot.minutes_since_trigger < self.GRACE_MIN:
            return Decision(action=Action.hold, target_fleet_fraction=1.0, suspected_cause=Cause.unknown, evidence_ids=[], confidence="low",
                            rationale=f"observed/forecast={r}: below forecast, within grace window")
        return Decision(action=Action.scale_down_partial, target_fleet_fraction=self.PARTIAL, suspected_cause=Cause.unknown, evidence_ids=[],
                        confidence="low", rationale=f"observed/forecast={r}: below forecast beyond grace, shed 20%")


class HoldAdvisor:  # reference: never scale down during an incident
    name = "H_always_hold"

    def decide(self, snapshot: Snapshot, tools) -> Decision:  # noqa: ANN001
        return Decision(action=Action.hold, target_fleet_fraction=1.0, suspected_cause=Cause.unknown, evidence_ids=[], confidence="low",
                        rationale="reference: always hold")
