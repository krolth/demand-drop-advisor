"""Fake chat model for OFFLINE TESTS ONLY. Outputs are scripted from what the tools returned; nothing from it is evaluation data."""
from __future__ import annotations

import json
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.output_parsers import PydanticOutputParser
from langchain_core.outputs import ChatGeneration, ChatResult

from sim.schema import Action, Cause, Decision

FAKE_BANNER = "FAKE MODEL RUN: NOT EVALUATION DATA"
ID = __import__("re").compile(r"\b[HN]:\d{2,3}\b")


class FakeChat(BaseChatModel):
    mode: str = "sensible"   # sensible | loop | bad_citation
    bound_tools: list = []
    out_schema: Any = None
    n: int = 0

    @property
    def _llm_type(self) -> str:
        return "fake-chat"

    def bind_tools(self, tools, **kw):  # noqa: ANN001
        return self.model_copy(update={"bound_tools": [t.name for t in tools]})

    def with_structured_output(self, schema, **kw):  # noqa: ANN001
        return self.model_copy(update={"out_schema": schema}) | PydanticOutputParser(pydantic_object=schema)

    def _decision(self, messages) -> Decision:
        tool = {}
        for m in messages:
            if isinstance(m, ToolMessage):
                try:
                    tool[m.name] = json.loads(m.content)
                except Exception:  # noqa: BLE001
                    pass
        ids = list(dict.fromkeys(i for m in messages if isinstance(m, ToolMessage) for i in ID_.findall(str(m.content))))[:3]
        if self.mode == "bad_citation":
            ids.append("H:999")
        up = tool.get("get_upstream_status", {})
        health = tool.get("get_service_health", {})
        cal = [e for e in tool.get("get_calendar", []) if e["kind"] in ("event", "maintenance")]
        if any(v == "outage" for v in up.values()):
            a, f, c = Action.hold, 1.0, Cause.provider_outage
        elif any(v != "ok" for v in health.values()):
            a, f, c = Action.scale_down_partial, 0.8, (Cause.global_fault if health.get("signon_gateway", "ok") != "ok" else Cause.platform_fault)
        elif cal:
            a, f, c = Action.scale_down_full, 0.0, Cause.expected_decline
        else:
            a, f, c = Action.scale_down_partial, 0.8, Cause.unknown
        return Decision(action=a, target_fleet_fraction=f, suspected_cause=c, evidence_ids=ids, confidence="medium", rationale=FAKE_BANNER)

    def _generate(self, messages, stop=None, run_manager=None, **kw):  # noqa: ANN001
        if self.out_schema is not None:
            msg = AIMessage(content=self._decision(messages).model_dump_json())
        else:
            ntool = sum(isinstance(m, ToolMessage) for m in messages)
            if self.bound_tools and (ntool == 0 or self.mode == "loop"):
                calls = [{"name": n, "args": ({} if n != "search_knowledge" else {"query": "outage rebound"}), "id": f"c{i}_{ntool}"}
                         for i, n in enumerate(self.bound_tools)]
                msg = AIMessage(content="", tool_calls=calls)
            else:
                msg = AIMessage(content="done")
        msg.usage_metadata = {"input_tokens": 100, "output_tokens": 20, "total_tokens": 120}
        return ChatResult(generations=[ChatGeneration(message=msg)])


ID_ = ID
