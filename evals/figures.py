"""Results heatmap for the README and video, built from the run files (no typed numbers).

    python -m evals.figures                       # -> docs/results_heatmap.html
    node web/scripts/shot.mjs "file://$PWD/docs/results_heatmap.html" docs/results_heatmap.png 1180 800

Cell = extra cost vs the hindsight-best fixed policy, as % of that best cost (normalised regret, W = 0.5).
One hue, binned light -> dark (validated ordinal ramp); every cell also prints its number, so colour is never the only cue.
"""
from __future__ import annotations

import html
import statistics as st
from pathlib import Path

from evals.report import ROOT, W, _oj, load
from sim.scenarios import all_scenarios

# ordinal ramp (dataviz reference blue 250/400/550/700); bin 0 = "matches the best" = no fill
BINS = [(0.05, None, "≈ 0", "matches the best"), (1, "#84b9f3", "< 1%", ""), (5, "#338ced", "1–5%", ""),
        (20, "#1b64be", "5–20%", ""), (float("inf"), "#0e3d7e", "≥ 20%", "")]
INK, INK2, INK3, LINE = "#171a2e", "#5b6083", "#8a8fae", "rgba(23,26,46,0.10)"


def _bin(v: float) -> tuple[str | None, str]:
    for hi, col, _, _ in BINS:
        if v < hi:
            return col, ("#ffffff" if col in ("#1b64be", "#0e3d7e") else INK)
    return BINS[-1][1], "#ffffff"


def _fmt(v: float) -> str:
    if abs(v) < 0.05:
        return "0"
    return f"{v:.1f}%" if abs(v) < 10 else f"{v:.0f}%"


def main() -> None:
    A, B, H = load("runs", "A_rules"), load("runs", "B_forecast"), load("runs", "H_always_hold")
    Q, G = load("runs", "C_agent"), load("runs_openai", "C_agent")
    cols = [("A", "A · rules", A), ("B", "B · forecast", B), ("H", "H · always hold", H), ("Q", "C · Qwen 27B (local)", Q), ("G", "C · GPT-5.4 mini (API)", G)]
    nr = lambda r: 100 * r["score"]["regret"][W] / _oj(r["scenario_id"], W)  # noqa: E731
    rows, means = [], {k: [] for k, _, _ in cols}
    for sc in all_scenarios():
        s = sc.id
        cells = []
        for k, _, D in cols:
            vals = [nr(r) for r in D[s]]
            means[k].append(st.mean(vals))
            cells.append((st.mean(vals), (min(vals), max(vals)) if len(vals) > 1 else None))
        if A[s][0]["score"]["n_decisions"] == 0:
            continue  # no drop that day: every approach is 0; noted under the table
        best = min(c[0] for c in cells)
        rows.append((s, sc.title, sc.cause.value.replace("_", " "), cells, best))

    th = "".join(f'<th class="c">{html.escape(n)}</th>' for _, n, _ in cols)
    body = ""
    for s, title, cause, cells, best in rows:
        tds = ""
        for (v, rng) in cells:
            bg, fg = _bin(v)
            ring = " best" if _fmt(v) == _fmt(best) else ""  # tie at the shown precision
            sub = ""
            if rng and (rng[1] - rng[0]) >= 0.05:
                sub = f'<div class="rng">{_fmt(rng[0])} – {_fmt(rng[1])}</div>'
            style = f"background:{bg};color:{fg}" if bg else f"color:{INK}"
            tds += f'<td class="c{ring}" style="{style}"><div class="v">{_fmt(v)}</div>{sub}</td>'
        body += f'<tr><th class="r"><span class="id">{s}</span> {html.escape(title)}<div class="cause">{html.escape(cause)}</div></th>{tds}</tr>'
    mv = [st.mean(means[k]) for k, _, _ in cols]
    mrow = ""
    for v in mv:
        bg, fg = _bin(v)
        ring = " best" if f"{v:.2f}" == f"{min(mv):.2f}" else ""
        style = f"background:{bg};color:{fg}" if bg else f"color:{INK}"
        mrow += f'<td class="c mean{ring}" style="{style}"><div class="v">{v:.2f}%</div></td>'

    legend = "".join(
        f'<span class="lg"><i style="background:{c or "#fff"};{"" if c else f"box-shadow:inset 0 0 0 1px {LINE}"}"></i>{lab}{(" · " + note) if note else ""}</span>'
        for _, c, lab, note in BINS)

    page = f"""<!doctype html><html><head><meta charset="utf-8"><style>
body{{margin:0;background:#fff;font:14px/1.35 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif;color:{INK}}}
.wrap{{padding:26px 30px 22px;width:1120px}}
h1{{font-size:19px;margin:0 0 4px}} .sub{{color:{INK2};font-size:13px;margin-bottom:14px}}
.legend{{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:{INK2};margin-bottom:12px}}
.lg i{{display:inline-block;width:22px;height:13px;border-radius:3px;vertical-align:-2px;margin-right:6px}}
table{{border-collapse:separate;border-spacing:2px;width:100%}}
th.c{{font-size:12.5px;font-weight:600;color:{INK2};text-align:center;padding:4px 6px 8px;vertical-align:bottom}}
th.r{{text-align:left;font-weight:500;padding:6px 10px 6px 0;white-space:nowrap;font-size:13.5px}}
th.r .id{{font-family:ui-monospace,Menlo,monospace;color:{INK3};font-size:12px;margin-right:4px}}
th.r .cause{{font-size:11.5px;color:{INK3};font-weight:400}}
td.c{{width:15%;text-align:center;border-radius:4px;padding:7px 4px;box-shadow:inset 0 0 0 1px {LINE}}}
td.c .v{{font-family:ui-monospace,Menlo,monospace;font-size:14px;font-weight:600}}
td.c .rng{{font-size:11px;opacity:.85;margin-top:1px}}
td.best{{box-shadow:inset 0 0 0 2.5px {INK}}}
td.best .v::after{{content:" ★";font-size:11px}}
tr.mrow th,tr.mrow td{{border-top:14px solid #fff}} td.mean .v{{font-size:15px}}
.foot{{color:{INK3};font-size:12px;margin-top:12px;line-height:1.5}}
</style></head><body><div class="wrap">
<h1>Extra cost compared with the best fixed policy in hindsight (lower is better)</h1>
<div class="sub">% above the cheapest of 7 fixed policies on the same day. Cost = servers paid + 0.5 × player-minutes of people who could not get in (W = 0.5). Agent columns show the mean of 3 runs, with the range underneath when runs differ.</div>
<div class="legend">{legend}<span class="lg">★ outlined = best in the row</span></div>
<table><tr><th></th>{th}</tr>{body}
<tr class="mrow"><th class="r"><b>Average extra cost, all 13 days</b><div class="cause">lower is better</div></th>{mrow}</tr></table>
<div class="foot">S01 Ordinary day and S06 Winter break have no drop, so no advisor is asked; every approach scores 0 there, and they are included in the mean.
Generated by <code>python -m evals.figures</code> from runs/ and runs_openai/.</div>
</div></body></html>"""
    out = ROOT / "docs" / "results_heatmap.html"
    out.write_text(page)
    print("wrote", out)


if __name__ == "__main__":
    main()
