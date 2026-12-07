"""Scenario data model and deterministic demand generators.

Time: integer minutes from 00:00 of the simulated day. Everything is deterministic from the scenario seed.
"""
from __future__ import annotations

import hashlib
import json
import math
import zlib
from dataclasses import dataclass, field
from typing import Callable

from sim import config as C
from sim.schema import Cause

Mult = Callable[[float], float]


def clock(t: int) -> str:
    return f"{(t // 60) % 24:02d}:{t % 60:02d}"


def hhmm(h: int, m: int = 0) -> int:
    return h * 60 + m


# ---- multipliers --------------------------------------------------------------------------------

def window(start: int, end: int, value: float, ramp: int = 5) -> Mult:
    """Multiplier that moves from 1 to `value` over `ramp` minutes at `start`, holds, and returns to 1 after `end`."""
    def f(t: float) -> float:
        if t < start or t >= end + ramp:
            return 1.0
        if t < start + ramp:
            return 1.0 + (value - 1.0) * (t - start) / ramp
        if t < end:
            return value
        return value + (1.0 - value) * (t - end) / ramp
    return f


def step(at: int, value: float, ramp: int = 30) -> Mult:
    """Multiplier that moves from 1 to `value` over `ramp` minutes starting at `at` and stays there."""
    def f(t: float) -> float:
        if t <= at:
            return 1.0
        if t >= at + ramp:
            return value
        return 1.0 + (value - 1.0) * (t - at) / ramp
    return f


def launch(at: int, ramp: int = 5) -> Mult:
    """Multiplier that is 0 before `at` (the game is not out yet), then opens to 1 over `ramp` minutes."""
    def f(t: float) -> float:
        if t < at:
            return 0.0
        if t >= at + ramp:
            return 1.0
        return (t - at) / ramp
    return f


def diurnal(t: float) -> float:
    h = (t / 60.0) % 24
    return C.DIURNAL_FLOOR + C.DIURNAL_AMP * math.cos(2 * math.pi * (h - C.DIURNAL_PEAK_HOUR) / 24)


def noise(seed: int, platform: str, t: int) -> float:
    return ((zlib.crc32(f"{seed}:{platform}:{t}".encode()) / 2**32) * 2 - 1) * C.NOISE


# ---- scenario -----------------------------------------------------------------------------------

@dataclass
class Outage:
    platform: str          # a platform name, or "all"
    start: int
    end: int
    kind: str              # provider | ours_platform | ours_global
    note: str = ""         # service-health message shown while it lasts (for the "ours" kinds)

    def covers(self, platform: str, t: int) -> bool:
        return (self.platform == "all" or self.platform == platform) and self.start <= t < self.end


@dataclass
class CalendarEvent:
    start: int
    end: int | None
    kind: str
    text: str


@dataclass
class Scenario:
    id: str
    title: str
    caption: str
    cause: Cause                      # hidden ground truth: used only for scoring
    seed: int
    level: float = 1.0
    duration: int = 1440
    modifiers: list[tuple[tuple[str, ...], Mult]] = field(default_factory=list)
    outages: list[Outage] = field(default_factory=list)
    calendar: list[CalendarEvent] = field(default_factory=list)
    viz: bool = False                 # shown on the website
    split: str = "eval"               # eval | history | profile

    def multiplier(self, platform: str, t: int) -> float:
        m = self.level
        for plats, fn in self.modifiers:
            if platform in plats or "all" in plats:
                m *= fn(t)
        return m

    def target(self, platform: str, t: int) -> float:
        base = C.SHARES[platform] * C.PEAK_CONCURRENT * diurnal(t)
        return max(0.0, base * self.multiplier(platform, t) * (1 + noise(self.seed, platform, t)))

    def down(self, platform: str, t: int) -> bool:
        return any(o.covers(platform, t) for o in self.outages)

    def ours_down(self, platform: str, t: int) -> bool:
        """True when OUR service blocks this platform (our gateway/auth answers 503), not the provider."""
        return any(o.covers(platform, t) and o.kind.startswith("ours") for o in self.outages)

    def upstream_status(self, platform: str, t: int) -> str:
        """What a provider status page would say: lags reality by UPSTREAM_LAG_MIN at both ends."""
        for o in self.outages:
            if o.kind == "provider" and (o.platform in (platform, "all")):
                if o.start + C.UPSTREAM_LAG_MIN <= t < o.end + C.UPSTREAM_LAG_MIN:
                    return "outage"
        return "ok"

    def service_health(self, t: int) -> dict[str, str]:
        """Our own services. Errors only for 'ours' faults."""
        health = {"signon_gateway": "ok", "auth_service": "ok", "allocator": "ok"}
        for o in self.outages:
            if o.start <= t < o.end:
                if o.kind == "ours_platform":
                    health["auth_service"] = f"error: {o.note}"
                elif o.kind == "ours_global":
                    health["signon_gateway"] = f"error: {o.note}"
        return health

    def calendar_visible(self, t: int, horizon: int = 24 * 60) -> list[CalendarEvent]:
        return [e for e in self.calendar if e.start <= t + horizon and (e.end is None or e.end >= t - 60)]

    def fingerprint(self) -> str:
        sample = [[round(self.target(p, t), 2) for t in range(0, self.duration, 10)] for p in C.PLATFORMS]
        payload = {"id": self.id, "seed": self.seed, "level": self.level, "duration": self.duration,
                   "cause": self.cause.value, "sample": sample,
                   "outages": [(o.platform, o.start, o.end, o.kind, o.note) for o in self.outages],
                   "calendar": [(e.start, e.end, e.kind, e.text) for e in self.calendar], "cfg": C.config_fingerprint()}
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:12]
