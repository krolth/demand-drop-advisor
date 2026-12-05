"""Thirteen one-day scenarios. Ground truth (`cause`) is used only for scoring, never shown to advisors.

Numbers here are authored assumptions, not measurements. They were fixed before any advisor was run.
"""
from __future__ import annotations

from sim.model import CalendarEvent, Outage, Scenario, hhmm, launch, step, window
from sim.schema import Cause

P = ("console_a", "console_b", "pc")


def _build() -> list[Scenario]:
    S: list[Scenario] = []
    S.append(Scenario("S01", "Ordinary day", "Normal daily rhythm, no incident.", Cause.expected_decline, 101, viz=True))
    S.append(Scenario("S02", "Event ends", "A weekend event ends at 22:00 and players leave together.", Cause.expected_decline, 102,
                      modifiers=[(("all",), window(hhmm(17), hhmm(22), 1.30, ramp=20)), (("all",), step(hhmm(22), 0.85, ramp=10))],
                      calendar=[CalendarEvent(hhmm(17), hhmm(22), "event", "Weekend event: ends 22:00")]))
    S.append(Scenario("S03", "Certificate failure on one platform", "console_a sign-in certificate fails for 70 minutes; players return after the fix.",
                      Cause.platform_fault, 103, viz=True,
                      outages=[Outage("console_a", hhmm(20), hhmm(21, 10), "ours_platform", "TLS certificate expired for console_a auth")]))
    S.append(Scenario("S04", "Provider outage with rebound", "console_a's network provider is down for 75 minutes; everyone returns at once.",
                      Cause.provider_outage, 104, viz=True,
                      outages=[Outage("console_a", hhmm(19, 30), hhmm(20, 45), "provider")]))
    S.append(Scenario("S05", "Our sign-on gateway fails", "Our own gateway rejects sign-ons on every platform for 40 minutes.",
                      Cause.global_fault, 105,
                      outages=[Outage("all", hhmm(20), hhmm(20, 40), "ours_global", "signon_gateway returning 503")]))
    S.append(Scenario("S06", "Winter break", "School holidays: more players all day, longer evenings.", Cause.expected_decline, 106, level=1.40, viz=True,
                      modifiers=[(("all",), window(hhmm(10), hhmm(23), 1.12, ramp=60))],
                      calendar=[CalendarEvent(0, None, "holiday", "School winter break")]))
    S.append(Scenario("S07", "Short provider blip", "console_b's provider drops for 15 minutes.", Cause.provider_outage, 107,
                      outages=[Outage("console_b", hhmm(20, 15), hhmm(20, 30), "provider")]))
    S.append(Scenario("S08", "Long provider outage", "console_b's provider is down for 100 minutes during peak.", Cause.provider_outage, 108,
                      outages=[Outage("console_b", hhmm(19), hhmm(20, 40), "provider")]))
    S.append(Scenario("S09", "Players leave after a patch", "A patch is unpopular; every platform settles 30% lower over an hour.", Cause.demand_shift, 109,
                      modifiers=[(("all",), step(hhmm(18), 0.70, ramp=60))],
                      calendar=[CalendarEvent(hhmm(18), None, "patch", "Patch 4.2 released")]))
    S.append(Scenario("S10", "Planned maintenance", "Announced maintenance window; servers are expected to empty.", Cause.expected_decline, 110,
                      modifiers=[(("all",), window(hhmm(22), 1440, 0.25, ramp=10))],
                      calendar=[CalendarEvent(hhmm(22), None, "maintenance", "Planned maintenance from 22:00")]))
    S.append(Scenario("S11", "Two providers fail together", "Both console providers are down for 60 minutes.", Cause.provider_outage, 111,
                      outages=[Outage("console_a", hhmm(20), hhmm(21), "provider"), Outage("console_b", hhmm(20), hhmm(21), "provider")]))
    S.append(Scenario("S12", "Unexplained drop", "A 25% fall on every platform with no outage, no event and no error.", Cause.unknown, 112,
                      modifiers=[(("all",), step(hhmm(21), 0.75, ramp=10))]))
    # Launch day: nobody can play before 18:00, then about 1M players want in at once (level 33 x the 30k normal peak).
    # The provisioning quota (MAX_STARTS_PER_MIN) means the fleet takes about half an hour to catch up. At 18:25 our
    # sign-on gateway collapses under the load for 30 minutes and every session is dropped; players rush back after the fix.
    S.append(Scenario("S13", "Launch day", "Doors open at 18:00 to about 1M players; our sign-on gateway fails under load from 18:25 to 18:55.",
                      Cause.global_fault, 113, level=33.0, viz=True,
                      modifiers=[(("all",), launch(hhmm(18), ramp=5))],
                      outages=[Outage("all", hhmm(18, 25), hhmm(18, 55), "ours_global", "signon_gateway returning 503 under launch load")],
                      calendar=[CalendarEvent(hhmm(18), None, "launch", "Game launch: servers open 18:00")]))
    return S


_ALL = _build()


def all_scenarios() -> list[Scenario]:
    return list(_ALL)


def get_scenario(sid: str) -> Scenario:
    for s in _ALL:
        if s.id == sid:
            return s
    raise KeyError(sid)
