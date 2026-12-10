# 3-minute video script

Recorded video: https://www.youtube.com/watch?v=IKTe_U5fTxI

Total narration is about 420 words, roughly 2:50 at a normal speaking pace (150 words a minute); trim the takeaways if you run long. Record the screen at 1600×1000. The site is the replay website (live at https://krolth.github.io/demand-drop-advisor/, or run `npx vite preview` in `web/`); each URL below opens paused at the right minute. Press space to play.

---

### 0:00–0:20 · The problem
**Screen:** `?s=S04&a=C&m=qwen&t=1165&play=0`, then press space and let the drop happen.

> When players suddenly disappear from a game, the autoscaler releases servers: they're idle and cost money. But if it's an outage, every player comes back at once when it's fixed, and releasing too early means failed sign-ons and queues. The right move depends on *why* players left, and in the first minutes that's rarely obvious.

### 0:20–0:50 · What I built
**Screen:** the same page; switch to the **Service topology** tab (press `t`), hover a card, then back to the charts.

> I built a simulator of a game-server fleet with 13 scenario days: provider outages, our own certificate and gateway failures, events ending, an unpopular patch, a launch day. When a drop is detected, an advisor decides: hold, scale down partly, or fully. I compare a plain autoscaler, a forecast rule, and a ReAct agent that investigates with tools and searches runbooks and postmortems, run three times each with a local model, Qwen 27B, and GPT-5.4 mini.

### 0:50–1:25 · The interesting failure
**Screen:** `?s=S11&a=C&m=gpt&t=1201&play=0`: GPT's decision panel at 20:01. Then switch the model to **Qwen** in the Agent C switch, same minute.

> The most telling moment: both console providers go down at 8 PM. At the first look, their status pages still say "ok", because they lag by two minutes. GPT reads "status ok, services ok", calls it unknown and releases everything, in all three runs. Qwen sees the same screen, notices both consoles hit zero in the same minute while PC is untouched, and keeps 90%. The runbook on status-page lag existed; retrieval just never surfaced it for GPT.

### 1:25–2:10 · Results
**Screen:** the scoreboard at the bottom; then the README's summary table.

> Scored against the best fixed policy in hindsight, Qwen beats the forecast rule in all three runs, GPT in one, and both beat the plain autoscaler easily. But both are inconsistent across runs, and Qwen takes four minutes per decision against GPT's three seconds. In one run, Qwen even beat the best fixed policy: it guessed wrong at first, hedged instead of releasing, and corrected itself when evidence came in. As an incident responder, that's what convinces me. It's the loop we run on call: you never see the whole picture, so you decide with what you have and revise as you learn.

### 2:10–2:40 · Did a human agree? Could an LLM judge?
**Screen:** http://localhost:8765, the blind labelling page. Scroll from the alert through the players chart, the runbooks and postmortems, the agent's decision and the four questions.

> I labelled 21 decisions blind: no scenario, model or outcome. I rated 16 good and 5 acceptable, all five about how much the agent kept, not what it concluded. A local LLM judge, gpt-oss 20B, disagreed with me on most actions and graded the same item differently on two passes. For this task, a small judge can't replace an expert.

### 2:40–3:00 · Takeaways
**Screen:** the topology view playing S13 launch day: `?s=S13&a=C&m=qwen&view=topo&t=1075`.

> Three lessons. Run LLM evaluations several times: one good run proves nothing. The first trials found bugs in my environment, not the model. And the agent's value is investigation: noticing a pattern, like two platforms failing together, that a threshold rule can't see.

---

**Before recording:**
- Open each URL once, so the data is cached.
- Turn on light theme.
- Hide the browser's bookmarks bar.
- Labelling page: show an item you labelled "acceptable" (items 24, 28 or 29), so your note is visible.
- Every number in the narration is in the README tables; check them against the README if you change any wording.
