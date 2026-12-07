"""Approach C: a single ReAct agent (LangGraph) that investigates with tools, then returns a typed Decision."""
from __future__ import annotations

import json
import re
import sys
import threading
import time
from typing import Annotated, TypedDict

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import StructuredTool
from pydantic import BaseModel
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode

from knowledge import history
from sim.schema import Decision, Snapshot

SYSTEM = """You advise a game-server fleet during a drop in connected players. Choose how to scale down:
hold (keep the fleet), scale_down_partial (keep a fraction between 0.3 and 0.95 of the fleet size at the start of the drop),
or scale_down_full (release servers down to current need).
Idle servers cost money. If the drop comes from an outage, every player returns at once when it ends and servers released
too early cause failed sign-ons. Investigate with the tools (upstream status, our service health, the calendar, the forecast,
similar past drops, ops notes), then decide. Cite the ids of evidence you used (ids like H:012, N:01) in evidence_ids; only cite ids returned by tools.
State your suspected cause honestly; use 'unknown' when the evidence does not settle it."""
FINAL = "Give your final Decision now as the typed answer."
ID_RE = re.compile(r"\b[HN]:\d{2,3}\b")


class UsageTracker(BaseCallbackHandler):
    def __init__(self) -> None:
        self.input_tokens = self.output_tokens = self.llm_calls = 0
        self._lock = threading.Lock()

    def on_llm_end(self, response, **kwargs) -> None:  # noqa: ANN001
        i = o = 0
        for gens in response.generations:
            for g in gens:
                um = getattr(getattr(g, "message", None), "usage_metadata", None) or {}
                i += um.get("input_tokens", 0)
                o += um.get("output_tokens", 0)
        with self._lock:
            self.input_tokens += i
            self.output_tokens += o
            self.llm_calls += 1

    def as_dict(self) -> dict:
        return {"input_tokens": self.input_tokens, "output_tokens": self.output_tokens, "llm_calls": self.llm_calls}


class State(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    steps: int


PROVIDER_RETRIES = 2  # Ollama's tool-call parser intermittently rejects a well-meant call (seen with qwen3.8); retry the step


def build_graph(llm, tools, max_steps: int, retries: list | None = None):
    bound = llm.bind_tools(tools)

    def agent(state: State, config) -> dict:  # noqa: ANN001
        for attempt in range(PROVIDER_RETRIES + 1):
            try:
                return {"messages": [bound.invoke(state["messages"], config)], "steps": state["steps"] + 1}
            except Exception as exc:  # noqa: BLE001
                if type(exc).__name__ != "ResponseError" or attempt == PROVIDER_RETRIES:
                    raise
                if retries is not None:
                    retries.append(f"step {state['steps'] + 1}: {str(exc)[:160]}")

    def route(state: State) -> str:
        last = state["messages"][-1]
        if not getattr(last, "tool_calls", None):
            return END
        return "tools" if state["steps"] < max_steps else "cap"

    def cap(state: State) -> dict:
        return {"messages": [ToolMessage(content="Step limit reached; not run.", tool_call_id=tc["id"])
                             for tc in state["messages"][-1].tool_calls]}

    g = StateGraph(State)
    g.add_node("agent", agent); g.add_node("tools", ToolNode(tools)); g.add_node("cap", cap)
    g.add_edge(START, "agent")
    g.add_conditional_edges("agent", route, {"tools": "tools", "cap": "cap", END: END})
    g.add_edge("tools", "agent"); g.add_edge("cap", END)
    return g.compile()


def make_tools(sim_tools, retriever) -> list[StructuredTool]:
    class NoArgs(BaseModel):
        pass

    class Search(BaseModel):
        query: str
        k: int = 4

    def wrap(fn, name, doc, schema=NoArgs):
        return StructuredTool.from_function(func=lambda **kw: json.dumps(fn(**kw)), name=name, description=doc, args_schema=schema)

    def similar() -> list:
        f = {"provider_outage": any(v == "outage" for v in sim_tools.get_upstream_status().values()),
             "our_service_error": any(v != "ok" for v in sim_tools.get_service_health().values()),
             "calendar": [e["kind"] for e in sim_tools.get_calendar() if e["kind"] != "holiday"],
             "single_platform": False}
        fc = sim_tools.get_forecast()["ratio"]
        low = [p for p, r in fc.items() if r < 0.85]
        f["single_platform"] = len(low) == 1
        return history.similar(f, 3)

    tools = [
        wrap(lambda **_: sim_tools.get_upstream_status(), "get_upstream_status", "Provider status per platform (lags reality by ~2 min)."),
        wrap(lambda **_: sim_tools.get_service_health(), "get_service_health", "Health of our own services."),
        wrap(lambda **_: sim_tools.get_calendar(), "get_calendar", "Events, maintenance and holidays near now."),
        wrap(lambda **_: sim_tools.get_forecast(), "get_forecast", "Typical-day expectation vs observed players; does not know holidays."),
        wrap(lambda **_: sim_tools.get_signon_breakdown(), "get_signon_breakdown", "Last minute of sign-ons: attempts, successes, capacity failures, retries, and requests our own failing services rejected with 503."),
        wrap(lambda **_: sim_tools.get_recent_population(60), "get_recent_population", "Players per platform over the last hour."),
        wrap(lambda **_: similar(), "find_similar_windows", "Past drops with matching observable features, with what worked best in hindsight (ids H:nnn)."),
    ]
    if retriever is not None:
        tools.append(wrap(lambda query, k=4: retriever.search_both(query), "search_knowledge",
                          "Search by text: returns the 3 closest ops notes (N:nn) and the 2 closest past-drop narratives (H:nnn).", Search))
    return tools


class AgentAdvisor:
    name = "C_agent"

    def __init__(self, llm, retriever=None, max_steps: int = 8) -> None:
        self.llm, self.retriever, self.max_steps = llm, retriever, max_steps
        self.last_meta: dict = {}

    def decide(self, snapshot: Snapshot, tools) -> Decision:  # noqa: ANN001
        tracker = UsageTracker()
        t0 = time.time()
        retries: list[str] = []
        graph = build_graph(self.llm, make_tools(tools, self.retriever), self.max_steps, retries)
        out = graph.invoke({"messages": [SystemMessage(content=SYSTEM), HumanMessage(content=snapshot.as_text())], "steps": 0},
                           {"callbacks": [tracker], "recursion_limit": 2 * self.max_steps + 6})
        msgs = out["messages"]
        seen = sorted({i for m in msgs if isinstance(m, ToolMessage) for i in ID_RE.findall(str(m.content))})
        err = None
        decision = None
        for _ in range(2):
            try:
                decision = self.llm.with_structured_output(Decision).invoke(msgs + [HumanMessage(content=FINAL)], {"callbacks": [tracker]})
                if decision is not None:
                    break
            except Exception as exc:  # noqa: BLE001
                err = f"{type(exc).__name__}: {exc}"
        if decision is None:
            raise RuntimeError(f"no valid decision: {err}")
        cited_unseen = [i for i in decision.evidence_ids if i not in seen]
        self.last_meta = {"usage": tracker.as_dict(), "steps": out["steps"], "tools_called": [tc["name"] for m in msgs
                          for tc in (getattr(m, "tool_calls", None) or [])], "seen_ids": seen, "cited_unseen": cited_unseen,
                          "wall_s": round(time.time() - t0, 1), "provider_retries": retries}
        print(f"  C {snapshot.clock} {decision.action.value} {decision.target_fleet_fraction} cause={decision.suspected_cause.value} "
              f"steps={out['steps']} {self.last_meta['wall_s']}s retries={len(retries)}", file=sys.stderr, flush=True)
        return decision
