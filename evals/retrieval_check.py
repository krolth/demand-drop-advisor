"""Retrieval sanity check: do agent-style queries find the right ops note?

  EMBEDDINGS=ollama python -m evals.retrieval_check
  python -m evals.retrieval_check --compare hash ollama

Queries are paraphrased on purpose (they avoid the notes' own wording) so word overlap alone does not pass.
Hit@k = the expected note is among the top k results. Ops notes only; past drops are matched by features.
"""
from __future__ import annotations

import argparse

from knowledge.index import Retriever

CASES = [
    ("console_a players vanished all at once and the platform's status page says their network is down", "N:01"),
    ("players dropped but the platform status page still shows green; maybe it has not updated yet", "N:02"),
    ("only pc players are failing to log in and our auth service reports a TLS handshake error", "N:03"),
    ("every platform fell at the same minute and signon_gateway is returning 503", "N:04"),
    ("the calendar shows a scheduled downtime window starting now", "N:05"),
    ("the tournament broadcast just finished and people are logging off", "N:06"),
    ("population is well above the forecast all day; kids are off school this week", "N:07"),
    ("players are drifting away slowly across all platforms since the new update shipped this morning", "N:08"),
    ("numbers are down but upstream, health checks and calendar all look normal", "N:09"),
    ("how expensive is it to keep idle servers running versus locking players out", "N:10"),
    ("a large wave of reconnects is expected once the third-party outage clears", "N:01"),
    ("our login front door is failing for everyone after a bad deploy", "N:04"),
]


def evaluate(kind: str, k: int = 3) -> tuple[int, int, list]:
    r = Retriever(kind)
    hits1 = hitsk = 0
    rows = []
    for q, want in CASES:
        got = [d["id"] for d in r.search_both(q) if d["kind"] == "ops_note"][:k]
        hits1 += bool(got) and got[0] == want
        hitsk += want in got
        rows.append((want, got, q))
    return hits1, hitsk, rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--compare", nargs="*", default=None)
    ap.add_argument("-v", action="store_true")
    a = ap.parse_args()
    import os
    kinds = a.compare or [os.getenv("EMBEDDINGS", "local")]
    for kind in kinds:
        h1, h3, rows = evaluate(kind)
        print(f"{kind:7s} hit@1 {h1}/{len(CASES)}   hit@3 {h3}/{len(CASES)}")
        if a.v:
            for want, got, q in rows:
                print(f"   {'ok ' if got and got[0] == want else ('top3' if want in got else 'MISS')} want {want} got {got}  | {q[:60]}")


if __name__ == "__main__":
    main()
