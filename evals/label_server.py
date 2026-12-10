"""Blind hand-labelling of real agent decisions (ground truth for checking the LLM judge).

    python -m evals.label_server            # http://localhost:8765 ; labels -> labels/labels.json

Selection rule (fixed, not cherry-picked): for every scenario where the advisor was asked, take each model's MEDIAN
run (by full-day regret) and from it the FIRST decision (diagnosis under the least information) and the LAST decision
(usually the release-or-keep call around recovery). Items are shuffled with a fixed seed.

Blind: the page hides the scenario name, the model and the outcome. It shows what an operator could see at that
minute (the alert, tool-visible state, and the documents the agent retrieved) plus the agent's decision and rationale.
"""
from __future__ import annotations

import argparse
import json
import random
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from knowledge import history
from knowledge.index import load_docs
from sim.model import clock
from sim.scenarios import get_scenario
from sim.schema import Snapshot
from sim.tools import seasonal_expected

ROOT = Path(__file__).resolve().parents[1]
MODELS = [("gpt", ROOT / "runs_openai"), ("qwen", ROOT / "runs")]
LABELS = ROOT / "labels" / "labels.json"
ITEMS = ROOT / "labels" / "items.json"   # the frozen item set: labels refer to these ids
W = "0.5"


def _median_run(src: Path, sid: str) -> dict | None:
    recs = []
    for f in sorted(src.glob(f"{sid}__C_agent__*.json")):
        r = json.loads(f.read_text())
        if not r.get("error") and r.get("decisions") and r.get("score"):
            recs.append(r)
    if not recs:
        return None
    recs.sort(key=lambda r: (r["score"]["regret"][W], r["run"]))
    return recs[(len(recs) - 1) // 2]


def _situation(rec: dict, dec: dict, docs: dict) -> dict:
    """What was observable at the decision minute (the agent sees minute t-1)."""
    sc = get_scenario(rec["scenario_id"])
    t = dec["t"]
    k = rec["ticks"][max(0, t - 1)]
    exp = seasonal_expected(t)
    hist = [{"clock": rec["ticks"][i]["clock"], **{p: round(rec["ticks"][i]["population"][p]) for p in exp}}
            for i in range(max(0, t - 60), t, 10)]
    # mirror sim/tools.py exactly: status pages, service health and calendar are read at minute t, counts at t-1
    cal = [{"clock": clock(e.start), "kind": e.kind, "text": e.text} for e in sc.calendar_visible(t)]
    seen = dec["meta"].get("seen_ids", [])
    return {
        "alert": Snapshot(**dec["snapshot"]).as_text(),
        "upstream_status_page": {p: sc.upstream_status(p, t) for p in exp},
        "our_service_health": sc.service_health(t),
        "signon_last_minute": k["signon"],
        "forecast": {p: {"expected": round(exp[p]), "observed": round(k["population"][p])} for p in exp},
        "calendar": cal,
        "population_last_hour": hist,
        "retrieved": [{"id": i, "text": docs.get(i, "(not found)")} for i in seen],
    }


def _complete(src: Path) -> bool:
    """A model joins the label set only once all its runs exist, so its median runs can no longer change."""
    return all(len(list(src.glob(f"S{n:02d}__C_agent__*.json"))) >= 3 for n in range(1, 14))


def build_items(existing: list[dict] | None = None) -> list[dict]:
    """Add items for complete models that are not in the set yet; never change or reorder existing items."""
    existing = existing or []
    have = {i["id"].split(":")[0] for i in existing}
    docs = {d.metadata["id"]: d.page_content for d in load_docs()}
    for r in history.load():
        docs.setdefault(r["id"], r["summary"])
    items = []
    for model, src in MODELS:
        if model in have or not _complete(src):
            continue
        for n in range(1, 14):
            sid = f"S{n:02d}"
            rec = _median_run(src, sid)
            if not rec:
                continue
            ds = rec["decisions"]
            picks = [("first", ds[0])] + ([("last", ds[-1])] if len(ds) > 1 else [])
            for which, d in picks:
                items.append({
                    "id": f"{model}:{sid}:{rec['run']}:{d['t']}",
                    "which": which,
                    "clock": d["clock"],
                    "decision": d["decision"],
                    "tools_called": d["meta"].get("tools_called", []),
                    "cited_unseen": d["meta"].get("cited_unseen", []),
                    "situation": _situation(rec, d, docs),
                })
    random.Random(20261207 + len(existing)).shuffle(items)
    return existing + items


def chart_series(item: dict) -> dict:
    """Players per platform, per minute, ending at minute t-1 (what the agent could see). Never shows anything after t.
    Built when serving, so labels/items.json stays frozen."""
    model, sid, run, t = item["id"].split(":")
    run, t = int(run), int(t)
    src = dict(MODELS)[model]
    rec = json.loads((src / f"{sid}__C_agent__{run}.json").read_text())
    dec = next(d for d in rec["decisions"] if d["t"] == t)
    trigger = t - dec["snapshot"]["minutes_since_trigger"]
    t0 = max(0, min(t - 120, trigger - 60))
    ticks = rec["ticks"][t0:t]
    plats = list(ticks[0]["population"])
    return {"t0": t0, "t": t, "trigger": trigger, "series": {p: [round(k["population"][p]) for k in ticks] for p in plats}}


def load_labels() -> dict:
    return json.loads(LABELS.read_text()) if LABELS.exists() else {"labeler": "human expert", "labels": {}}


PAGE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Label agent decisions</title>
<style>
:root{--bg:#f6f5fb;--panel:#fff;--ink:#1d1f33;--ink2:#555a75;--ink3:#8a8fae;--line:#e4e3ef;--acc:#6a4ce2;--accs:#efeafe;--good:#0f8a5f;--bad:#c23a3a;--warn:#a66a00}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif;background:var(--bg);color:var(--ink)}
.app{display:grid;grid-template-columns:260px 1fr;height:100vh}
aside{border-right:1px solid var(--line);background:var(--panel);overflow:auto;padding:14px}
aside h1{font-size:15px;margin:0 0 4px}aside .sub{color:var(--ink3);font-size:12px;margin-bottom:12px}
.bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin:6px 0 14px}.bar>div{height:100%;background:var(--acc)}
.item{display:flex;justify-content:space-between;align-items:center;padding:7px 9px;border-radius:8px;cursor:pointer;font-size:13px;margin-bottom:2px}
.item:hover{background:var(--bg)}.item.cur{background:var(--accs);color:var(--acc);font-weight:600}
.item .done{font-size:11px;color:var(--good)}.item .todo{font-size:11px;color:var(--ink3)}
main{overflow:auto;padding:18px 22px 40px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card h2{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink2);margin:0 0 8px}
pre{white-space:pre-wrap;font:12.5px/1.5 ui-monospace,Menlo,monospace;margin:0}
table{border-collapse:collapse;width:100%;font-size:12.5px}td,th{padding:3px 6px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--ink3);font-weight:500}
.kv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:12.5px}.kv b{font-weight:500;color:var(--ink2)}
.bad{color:var(--bad)}.ok{color:var(--good)}
.pill{display:inline-block;padding:4px 12px;border-radius:999px;font-weight:700;letter-spacing:.04em;font-size:13px;background:var(--accs);color:var(--acc)}
.doc{font-size:12.5px;margin-bottom:6px}.doc code{color:var(--acc);font-weight:600}
.q{margin:12px 0}.q .t{font-weight:600;margin-bottom:5px}.q .h{color:var(--ink3);font-size:12px;margin-bottom:6px}
.opts{display:flex;gap:6px;flex-wrap:wrap}.opts label{border:1px solid var(--line);border-radius:8px;padding:6px 12px;cursor:pointer;background:var(--panel)}
.opts input{display:none}.opts input:checked+span{color:var(--acc);font-weight:700}.opts label:has(input:checked){border-color:var(--acc);background:var(--accs)}
textarea{width:100%;min-height:70px;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit}
.actions{display:flex;gap:10px;align-items:center;margin-top:12px}
button{font:inherit;border:1px solid var(--line);background:var(--panel);border-radius:8px;padding:8px 16px;cursor:pointer}
button.primary{background:var(--acc);color:#fff;border-color:var(--acc);font-weight:600}.saved{color:var(--good);font-size:13px}
.note{color:var(--ink3);font-size:12px}
.chart{position:relative}.chart svg{display:block;width:100%;height:auto}
.chart .tip{position:absolute;pointer-events:none;background:#fff;border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 20px rgba(23,26,46,.12);padding:6px 10px;font-size:12px;white-space:nowrap;display:none}
.chart .tip b{font-family:ui-monospace,Menlo,monospace;font-weight:600}
.legend{display:flex;gap:14px;font-size:12px;color:var(--ink2);margin-left:auto}.legend i{display:inline-block;width:14px;height:2px;border-radius:1px;vertical-align:middle;margin-right:5px}
.chead{display:flex;align-items:baseline;gap:12px}
</style></head><body><div class="app">
<aside><h1>Label agent decisions</h1><div class="sub">Blind: no scenario, model or outcome shown. Judge with what was knowable at that minute.</div>
<div id="prog"></div><div class="bar"><div id="progbar"></div></div><div id="list"></div></aside>
<main id="main"></main></div>
<script>
const Q=[
 {k:'action',t:'Was the action right, given what was knowable then?',h:'Not hindsight: would a good operator have done this at this minute?',o:[['good','Good'],['acceptable','Acceptable'],['bad','Bad']]},
 {k:'cause',t:'Is the suspected cause right, or a fair call from the evidence?',h:'"unknown" counts as fair when the evidence really was ambiguous.',o:[['correct','Correct'],['fair','Fair given evidence'],['wrong','Wrong']]},
 {k:'reasoning',t:'Is the reasoning sound?',h:'Does the rationale follow from the evidence, without contradictions?',o:[['sound','Sound'],['partly','Partly'],['unsound','Unsound']]},
 {k:'evidence',t:'How well is evidence used?',h:'Relevant citations; flagged ids were never returned by a tool.',o:[['relevant','Relevant'],['weak','Weak or irrelevant'],['misused','Misused or fabricated']]},
];

const PCOL={console_a:'#257de0',console_b:'#f47230',pc:'#00b894'};
const hhmm=m=>String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const fmt=v=>Number(v).toLocaleString('en-US');
const CW=1200,CH=250,ML=56,MR=150,MT=30,MB=26;
function legend(c){return `<div class="legend">${Object.keys(c.series).map(p=>`<span><i style="background:${PCOL[p]||'#888'}"></i>${p}</span>`).join('')}</div>`}
function chartSvg(c){
 const P=Object.keys(c.series),n=c.series[P[0]].length,x1=c.t0+n-1;
 const ymax=Math.max(1,...P.flatMap(p=>c.series[p]));const step=[1000,2000,2500,5000,10000,20000,25000,50000].find(s=>ymax/s<=5)||100000;const top=Math.ceil(ymax*1.05/step)*step;
 const X=m=>ML+(m-c.t0)/Math.max(1,x1-c.t0)*(CW-ML-MR),Y=v=>MT+(1-v/top)*(CH-MT-MB);
 let g='';
 for(let v=0;v<=top;v+=step)g+=`<line x1="${ML}" x2="${CW-MR}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(23,26,46,${v?0.07:0.22})"/><text x="${ML-8}" y="${Y(v)+4}" text-anchor="end" font-size="11" fill="#8a8fae">${fmt(v)}</text>`;
 for(let m=Math.ceil(c.t0/30)*30;m<=x1;m+=30)g+=`<text x="${X(m)}" y="${CH-6}" text-anchor="middle" font-size="11" fill="#8a8fae">${hhmm(m)}</text>`;
 // drop detected: dashed line + horizontal tag
 if(c.trigger>=c.t0&&c.trigger<=x1){const x=X(c.trigger);g+=`<line x1="${x}" x2="${x}" y1="${MT-4}" y2="${CH-MB}" stroke="#dc3c3d" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  const lab=`Drop detected ${hhmm(c.trigger)}`,w=lab.length*6.6+14;g+=`<rect x="${x-w/2}" y="2" width="${w}" height="20" rx="4" fill="#dc3c3d"/><text x="${x}" y="16" text-anchor="middle" font-size="11.5" font-weight="600" fill="#fff">${lab}</text>`}
 const firstCall=c.trigger>x1;
 if(firstCall){const x=X(x1),lab=`Drop detected ${hhmm(c.trigger)}: this is the first decision`,w=lab.length*6.6+14;g+=`<rect x="${x-w}" y="2" width="${w}" height="20" rx="4" fill="#dc3c3d"/><text x="${x-w/2}" y="16" text-anchor="middle" font-size="11.5" font-weight="600" fill="#fff">${lab}</text>`}
 // lines and right-edge direct labels (nudged apart so they never overlap)
 const ends=P.map(p=>({p,v:c.series[p][n-1],y:Y(c.series[p][n-1])})).sort((a,b)=>a.y-b.y);
 for(let i=1;i<ends.length;i++)if(ends[i].y-ends[i-1].y<16)ends[i].y=ends[i-1].y+16;
 for(const p of P){const d=c.series[p].map((v,i)=>`${i?'L':'M'}${X(c.t0+i).toFixed(1)},${Y(v).toFixed(1)}`).join('');g+=`<path d="${d}" fill="none" stroke="${PCOL[p]||'#888'}" stroke-width="2" stroke-linejoin="round"/>`}
 for(const e of ends)g+=`<circle cx="${X(x1)}" cy="${Y(e.v)}" r="4" fill="${PCOL[e.p]}" stroke="#fff" stroke-width="2"/><text x="${X(x1)+10}" y="${e.y+4}" font-size="12" fill="#1d1f33"><tspan font-weight="600">${e.p}</tspan> ${fmt(e.v)}</text>`;
 if(!firstCall)g+=`<text x="${X(x1)}" y="${MT-10}" text-anchor="end" font-size="11" fill="#555a75">decision at ${hhmm(c.t)} (data to ${hhmm(x1)})</text>`;
 g+=`<line id="xh" x1="0" x2="0" y1="${MT}" y2="${CH-MB}" stroke="rgba(23,26,46,.35)" visibility="hidden"/><rect id="hit" x="${ML}" y="${MT}" width="${CW-ML-MR}" height="${CH-MT-MB}" fill="transparent"/>`;
 return `<svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="Players by platform up to the decision minute">${g}</svg>`}
function hookChart(c){const box=document.getElementById('chart'),svg=box.querySelector('svg'),hit=svg.querySelector('#hit'),xh=svg.querySelector('#xh'),tip=document.getElementById('tip');
 const P=Object.keys(c.series),n=c.series[P[0]].length;
 hit.addEventListener('mousemove',e=>{const r=svg.getBoundingClientRect(),sx=(e.clientX-r.left)*CW/r.width;const i=Math.max(0,Math.min(n-1,Math.round((sx-ML)/(CW-ML-MR)*Math.max(1,n-1))));
  const x=ML+i/Math.max(1,n-1)*(CW-ML-MR);xh.setAttribute('x1',x);xh.setAttribute('x2',x);xh.setAttribute('visibility','visible');
  tip.innerHTML=`<div style="color:#555a75;margin-bottom:3px"><b>${hhmm(c.t0+i)}</b></div>`+P.map(p=>`<div style="display:flex;gap:14px;justify-content:space-between"><span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${PCOL[p]};margin-right:6px"></span>${p}</span><b>${fmt(c.series[p][i])}</b></div>`).join('')+`<div style="display:flex;gap:14px;justify-content:space-between;border-top:1px solid #e4e3ef;margin-top:3px;padding-top:3px"><span>total</span><b>${fmt(P.reduce((a,p)=>a+c.series[p][i],0))}</b></div>`;
  tip.style.display='block';const px=x*r.width/CW;tip.style.left=(px>r.width*0.6?px-tip.offsetWidth-12:px+12)+'px';tip.style.top='30px'});
 hit.addEventListener('mouseleave',()=>{tip.style.display='none';xh.setAttribute('visibility','hidden')})}
let items=[],labels={},cur=0;
// display only: thousands separators on any 4+ digit integer in text (clock times and ids like H:012 are too short to match)
const esc=s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).replace(/(?<![\d.,])\d{4,}(?![\d,])/g,m=>Number(m).toLocaleString('en-US'))
 // display only: past drops H:nnn -> PM:nnn (postmortem), ops notes N:nn / Nnn -> RB:nn (runbook); stored ids are unchanged
 .replace(/\bH:(\d{3})\b/g,'PM:$1').replace(/\bN:?(\d{2})\b/g,'RB:$1');
async function init(){const r=await fetch('api/items');const d=await r.json();items=d.items;labels=d.labels.labels||{};const f=items.findIndex(i=>!labels[i.id]);cur=f<0?0:f;render()}
function list(){const n=items.filter(i=>labels[i.id]).length;document.getElementById('prog').textContent=`${n} of ${items.length} labelled`;
 document.getElementById('progbar').style.width=(100*n/items.length)+'%';
 document.getElementById('list').innerHTML=items.map((it,i)=>`<div class="item ${i===cur?'cur':''}" onclick="go(${i})"><span>Item ${i+1} · ${it.clock} <span style="font-size:11px;color:${it.which==='first'?'#dc3c3d':'#6a4ce2'}">${it.which}</span></span>${labels[it.id]?'<span class="done">done</span>':'<span class="todo">to do</span>'}</div>`).join('')}
function go(i){cur=i;render();document.getElementById('main').scrollTop=0}
function table(rows,cols){return `<table><tr>${cols.map(c=>`<th>${c}</th>`).join('')}</tr>${rows.map(r=>`<tr>${cols.map(c=>`<td>${esc(r[c]??'')}</td>`).join('')}</tr>`).join('')}</table>`}
function render(){list();const it=items[cur],s=it.situation,d=it.decision,L=labels[it.id]||{};
 const act=d.action==='hold'?'HOLD':d.action==='scale_down_full'?'SCALE DOWN FULLY':`SCALE DOWN PARTLY to ${Math.round(d.target_fleet_fraction*100)}%`;
 const plats=Object.keys(s.forecast);
 document.getElementById('main').innerHTML=`
 <div class="grid">
  <div class="card" style="grid-column:1/-1"><h2>Item ${cur+1} · ${it.clock} · <span style="color:${it.which==='first'?'#dc3c3d':'#6a4ce2'}">${it.which==='first'?'FIRST decision in this drop (made the minute the drop was detected)':`LAST decision in this drop (${it.chart.t-it.chart.trigger} min after the drop was detected)`}</span></h2><pre>${esc(s.alert)}</pre></div>
  <div class="card" style="grid-column:1/-1"><div class="chead"><h2>Players by platform, up to this decision</h2>${legend(it.chart)}</div><div class="chart" id="chart">${chartSvg(it.chart)}<div class="tip" id="tip"></div></div></div>
  <div class="card"><h2>What the tools showed</h2><div class="kv">
   <b>Provider status pages</b><span>${plats.map(p=>`${p}: <span class="${s.upstream_status_page[p]==='ok'?'':'bad'}">${s.upstream_status_page[p]}</span>`).join(' · ')}</span>
   <b>Our services</b><span>${Object.entries(s.our_service_health).map(([k,v])=>`${k}: <span class="${v==='ok'?'':'bad'}">${esc(v)}</span>`).join('<br>')}</span>
   <b>Sign-ons last minute</b><span>${Object.entries(s.signon_last_minute).map(([k,v])=>`${k.replace(/_/g,' ')} ${v.toLocaleString()}`).join(' · ')}</span>
   <b>Calendar</b><span>${s.calendar.length?s.calendar.map(c=>`${c.clock} ${esc(c.text)}`).join('<br>'):'nothing near now'}</span>
  </div><div style="margin-top:10px">${table(plats.map(p=>({platform:p,'typical day':s.forecast[p].expected.toLocaleString(),observed:s.forecast[p].observed.toLocaleString()})),['platform','typical day','observed'])}</div></div>
  <div class="card"><h2>Players, last hour</h2>${table(s.population_last_hour.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,typeof v==='number'?v.toLocaleString():v]))),['clock',...plats])}</div>
  <div class="card" style="grid-column:1/-1"><h2>Documents the agent retrieved</h2>${s.retrieved.length?s.retrieved.map(r=>`<div class="doc"><code>${esc(r.id)}</code> ${esc(r.text)}</div>`).join(''):'<span class="note">none</span>'}</div>
  <div class="card" style="grid-column:1/-1"><h2>The agent's decision</h2>
   <div><span class="pill">${act}</span> &nbsp; cause: <b>${esc(d.suspected_cause)}</b> &nbsp; confidence: <b>${esc(d.confidence)}</b></div>
   <p>${esc(d.rationale)}</p>
   <div class="note">Cited: ${d.evidence_ids.map(i=>it.cited_unseen.includes(i)?`<span class="bad">${esc(i)} (never returned by a tool)</span>`:esc(i)).join(', ')||'none'} · Tools: ${it.tools_called.join(' → ')}</div>
  </div>
  <div class="card" style="grid-column:1/-1"><h2>Your label</h2>
   ${Q.map(q=>`<div class="q"><div class="t">${q.t}</div><div class="h">${q.h}</div><div class="opts">${q.o.map(([v,l])=>`<label><input type="radio" name="${q.k}" value="${v}" ${L[q.k]===v?'checked':''}><span>${l}</span></label>`).join('')}</div></div>`).join('')}
   <div class="q"><div class="t">What would you have done, and why? (optional)</div><textarea id="note">${esc(L.note||'')}</textarea></div>
   <div class="actions"><button class="primary" onclick="save()">Save and next</button><button onclick="go(Math.max(0,cur-1))">Previous</button><span id="msg"></span></div>
  </div></div>`;hookChart(it.chart)}
async function save(){const it=items[cur];const v={};for(const q of Q){const c=document.querySelector(`input[name=${q.k}]:checked`);if(!c){document.getElementById('msg').innerHTML='<span class="bad">Answer all four questions first.</span>';return}v[q.k]=c.value}
 v.note=document.getElementById('note').value.trim();
 const r=await fetch('api/label',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:it.id,label:v})});
 if(!r.ok){document.getElementById('msg').innerHTML='<span class="bad">Save failed</span>';return}
 labels[it.id]=v;const nx=items.findIndex((x,i)=>i>cur&&!labels[x.id]);go(nx<0?cur:nx);if(nx<0){document.getElementById('msg').innerHTML='<span class="saved">Saved. All items labelled, thank you.</span>'}}
init();
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    items: list[dict] = []

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path in ("/", "/index.html"):
            self._send(200, PAGE.encode(), "text/html; charset=utf-8")
        elif self.path == "/api/items":
            served = [{**i, "chart": chart_series(i)} for i in self.items]
            self._send(200, json.dumps({"items": served, "labels": load_labels()}).encode(), "application/json")
        else:
            self._send(404, b"not found", "text/plain")

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/api/label":
            self._send(404, b"not found", "text/plain")
            return
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        ids = {i["id"] for i in self.items}
        if body.get("id") not in ids:
            self._send(400, b"unknown item", "text/plain")
            return
        data = load_labels()
        data["labels"][body["id"]] = {**body["label"], "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        LABELS.parent.mkdir(exist_ok=True)
        tmp = LABELS.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1))
        tmp.replace(LABELS)
        self._send(200, b"ok", "text/plain")

    def log_message(self, *a) -> None:  # quiet
        pass


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to reach it from another machine on your network")
    ap.add_argument("--port", type=int, default=8765)
    a = ap.parse_args()
    old = json.loads(ITEMS.read_text()) if ITEMS.exists() else []
    Handler.items = build_items(old)
    if len(Handler.items) != len(old):
        ITEMS.parent.mkdir(exist_ok=True)
        ITEMS.write_text(json.dumps(Handler.items, indent=1))
        print(f"label set: {len(old)} -> {len(Handler.items)} items (frozen in {ITEMS})")
    print(f"{len(Handler.items)} decisions to label -> http://{a.host if a.host != '0.0.0.0' else 'localhost'}:{a.port}  (labels: {LABELS})")
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
