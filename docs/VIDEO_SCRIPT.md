# 3-minute video script

Total narration is about 480 words, roughly 3:05 at a calm pace; trim the takeaways if you run long. Record the screen at 1600×1000. The site is the replay website (`web/`; run `npx vite preview` in `web/` or open your deployed copy); each URL below opens paused at the right minute. Press space to play.

---

### 0:00–0:25 · The problem
**Screen:** `?s=S04&a=C&m=qwen&t=1165&play=0`, then press space and let the drop happen.

> When players suddenly disappear from a game, the autoscaler's instinct is to release servers: they're idle and they cost money. But if the drop is an outage, say a console network going down, every one of those players comes back at once when it's fixed. Release too early and they hit failed sign-ons and queues. The right move depends on *why* players left, and in the first minutes that's rarely obvious.

### 0:25–0:55 · What I built
**Screen:** the same page; switch to the **Service topology** tab (press `t`), hover a card, then back to the charts.

> I built a simulator of a game-server fleet, with 13 scenario days: provider outages, our own certificate and gateway failures, events ending, an unpopular patch, a launch day with a million players. When a drop is detected, an advisor decides: hold, scale down partly, or scale down fully. I compare a plain autoscaler, a forecast baseline, and a ReAct agent that investigates with tools (status pages, service health, the calendar, sign-on errors) and searches runbooks and past postmortems. I ran the agent with a local model, Qwen 27B, and an API model, GPT-5.4 mini, three times each.

### 0:55–1:35 · The interesting failure
**Screen:** `?s=S11&a=C&m=gpt&t=1201&play=0`: GPT's decision panel at 20:01. Then switch the model to **Qwen** in the Agent C switch, same minute.

> This is the most telling moment. Both console providers go down at 8 PM. At the agent's first look, the providers' status pages still say "ok", because they lag reality by two minutes. GPT reads "status ok, services ok", calls the cause unknown, and releases everything, in all three runs. An hour later the players return to a shrunken fleet. Qwen sees the same screen and notices that both consoles hit exactly zero in the same minute while PC is untouched. That looks like a provider failure, so it keeps 90%. The runbook that explains status-page lag existed; retrieval just never surfaced it for GPT.

### 1:35–2:15 · Results
**Screen:** the scoreboard at the bottom; then the README's summary table.

> Scoring is server cost plus a penalty for players left waiting, compared with the best constant policy in hindsight. Normalised across all 13 days, Qwen beats the forecast baseline in all three runs, GPT in one of three, and both beat the plain autoscaler by a wide margin. But the agents are inconsistent: on launch day the same model ranges from near-perfect to terrible across runs, and both can release servers at the exact minute an outage ends. Qwen is the more cautious of the two: it holds four times as often. It's also slow, about four minutes per decision against three seconds for GPT. And in one run, Qwen beat the best fixed policy outright: it guessed the wrong cause at first, hedged instead of releasing, and corrected itself ten minutes later when the evidence came in. As an incident responder, that's the part I find most convincing. It's the same loop we run on call: you never see the whole picture, so you decide with what you have and revise as you learn more.

### 2:15–2:45 · Did a human agree? Could an LLM judge?
**Screen:** http://localhost:8765, the blind labelling page. Scroll from the alert through the players chart, the runbooks and postmortems, the agent's decision and the four questions.

> I'm an incident responder, so I labelled 21 decisions blind: no scenario, no model, no outcome, only what was knowable at that minute. I rated 16 good and 5 acceptable, all five because of how much the agent kept, not what it concluded. Then I asked a local LLM judge, gpt-oss 20B, the same questions. It disagreed with me on most actions, never called anything good, and graded the same item differently on two passes. For this task, a small judge isn't a substitute for an expert.

### 2:45–3:00 · Takeaways
**Screen:** the topology view playing S13 launch day: `?s=S13&a=C&m=qwen&view=topo&t=1075`.

> Three lessons. Run LLM evaluations several times: one good run proved nothing. The first API trials found bugs in my environment, not in the model. And the agent's value is in investigation, not labels: the best decisions came from noticing a pattern, like two platforms failing together, that a threshold rule can't see.

---

**Before recording:**
- Open each URL once, so the data is cached.
- Turn on light theme.
- Hide the browser's bookmarks bar.
- Labelling page: show an item you labelled "acceptable" (items 24, 28 or 29), so your note is visible.
- Every number in the narration is in the README tables; check them against the README if you change any wording.
