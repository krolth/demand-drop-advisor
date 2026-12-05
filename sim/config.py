"""Every simulator constant lives here. ALL OF THEM ARE ASSUMPTIONS, not measurements of any real fleet.

State them in the README. Do not tune any of them after real evaluation results exist (log it in docs/LEARNING_LOG.md
and re-run everything if you must change one; the scenario fingerprint and CONFIG_FINGERPRINT change with them).
"""
from __future__ import annotations

import hashlib
import json

# ---- world -------------------------------------------------------------------------------------
PLATFORMS = ("console_a", "console_b", "pc")
SHARES = {"console_a": 0.40, "console_b": 0.35, "pc": 0.25}   # share of players per platform
PEAK_CONCURRENT = 30_000          # total concurrent players at a normal evening peak
PLAYERS_PER_SERVER = 100          # capacity of one game server
MEAN_SESSION_MIN = 90             # players leave at 1/90 per minute
RECONNECT_TAU_MIN = 3.0           # players who want in attempt to sign on over about this many minutes
NOISE = 0.015                     # +/-1.5% deterministic noise on demand
DIURNAL_FLOOR = 0.62              # diurnal curve = 0.62 + 0.38*cos(...): trough 0.24, peak 1.0 at 20:30
DIURNAL_AMP = 0.38
DIURNAL_PEAK_HOUR = 20.5

# ---- outages and rebounds ----------------------------------------------------------------------
GIVE_UP_PER_MIN = 0.01            # share of waiting players who give up each minute of an outage ...
GIVE_UP_CAP = 0.30                # ... up to this share
RETURN_TAU_MIN = 30.0             # players who gave up drift back with this time constant
RETRY_GIVE_UP = 0.03              # share of capacity-rejected players who give up each minute
UPSTREAM_LAG_MIN = 2              # status page lags reality by this many minutes (start and end)

# ---- fleet -------------------------------------------------------------------------------------
SPIN_UP_MIN = 8                   # a new server takes this long to become ready (paid while starting)
MAX_STARTS_PER_MIN = 400          # cloud provisioning quota: at most this many server starts per minute (binds only at launch scale)
DRAIN_MIN = 3                     # a removed server is still paid for this long
HEADROOM = 0.15                   # reactive need = demand * (1 + headroom) / players_per_server
COOLDOWN_MIN = 30                 # outside incidents, scale down to the max need of the last 30 min
MIN_FLEET = 10                    # never fewer servers than this
COST_PER_SERVER_MIN = 1.0         # relative unit: 1 server-minute

# ---- drop detector and decision cadence --------------------------------------------------------
SMOOTH_MIN = 3                    # detector looks at a 3-minute mean of concurrent players
DETECT_WINDOW_MIN = 30            # reference level = max smoothed players over the last 30 min
DROP_FRACTION = 0.85              # trigger when below 85% of the reference
RECOVER_FRACTION = 0.90           # incident ends when back above 90% of the reference for 3 minutes ...
RECOVER_MIN = 3
MAX_INCIDENT_MIN = 120            # ... or after 2 hours
QUERY_EVERY_MIN = 10              # advisor is asked at the trigger, then every 10 minutes
RETRIGGER_LOCKOUT_MIN = 15

# ---- scoring -----------------------------------------------------------------------------------
# J = server_minutes + W * unserved_player_minutes.
# Default W = 0.5, chosen BEFORE looking at any result: hosting one player costs 1/100 of a server-minute, and a
# player kept waiting is worth far more than that (assumed 50x). Reported across SENSITIVITY_W so no conclusion
# depends on one weight.
DEFAULT_W = 0.5
SENSITIVITY_W = (0.05, 0.2, 0.5, 2.0)
ORACLE_PARTIAL_FRACTIONS = (0.9, 0.8, 0.7, 0.6, 0.5)
PROTECTIVE_FRACTION = 0.8         # a keep-fraction at or above this counts as "protective"


def config_fingerprint() -> str:
    g = {k: v for k, v in globals().items() if k.isupper()}
    return hashlib.sha256(json.dumps(g, sort_keys=True, default=str).encode()).hexdigest()[:12]
