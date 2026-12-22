---
name: counsel
description:
  Consult the counsel, two counselor agents on OpenAI's and Anthropic's strongest models who answer
  the same question separately. Use when someone asks to consult, ask, or convene the counsel (or
  "council"), or wants a second opinion from other models on a decision, plan, or answer.
---

# Consult the counsel

The counsel is two agents this package defines, `counsel-openai` and `counsel-anthropic`, with the
same instructions on different vendors' models. Its worth is two **independent** judgments: models
from different vendors make some different mistakes, so what both reach separately is more likely
right than either alone, and where they differ is where the person should look. They also share
blind spots, so agreement is evidence, not proof. Every step below protects that independence.

A consultation takes minutes and two expensive turns. Run one when the person asks for it; for a
hard judgment call they did not ask about, offer one.

## 1. Write the brief

Write one brief, the same text for both counselors, whose first line is `# Counsel brief`:
counselors tell a brief from a review by that line. Each counselor sees only the brief, so it holds:

- the question, as one the counselor can commit to an answer on;
- the context the person gave, the constraints, and the options already on the table;
- the passages of workspace files the answer turns on, quoted in full with their paths: counselors
  reach the web but not the workspace, which also holds earlier counselors' answers;
- what the answer is for, such as a decision to make this week.

Keep the brief neutral: state the options evenly, and leave your own view and the person's leaning
out. A counselor that is told what the asker thinks agrees with it.

**Complete when** someone who has not seen this conversation could answer from the brief alone, and
could not tell from it which answer you expect.

## 2. Ask both, separately

Start both in one call, each as a subagent, so each answers in a new conversation that holds only
the brief:

```js
const counselors = ["counsel-openai", "counsel-anthropic"];
const started = await Promise.allSettled(
  counselors.map((agentName) =>
    pi.submitPrompt({ agentName, content: brief, subagent: true, notifyWhenDone: true }),
  ),
);
return started.map((result, index) => ({
  agentName: counselors[index],
  requestId: result.status === "fulfilled" ? result.value.requestId : null,
  refused: result.status === "rejected" ? String(result.reason) : null,
}));
```

A counselor Leyway refused to start has no request ID and counts as `failed`, with the refusal as
its reason; the other's request ID still stands. Tell the person which counselors are working, keep
the request IDs, and end your turn. A notification arrives as each counselor ends.

On a notification, read both with `pi.getPrompt({ agentName, requestId })`. While either is `queued`
or `running`, end your turn again and wait for its notification. A `failed` counselor, or one whose
agent is missing, leaves a counsel of one: go on with the answer you have, and tell the person which
counselor did not answer and the reason given.

**Complete when** each counselor has `completed` or `failed`.

## 3. Find the disagreements

Compare the two positions, then the reasons behind them. A disagreement is **material** when acting
on one answer rather than the other would change what the person does, or when both recommend the
same action from premises that contradict each other. Differences of wording, emphasis, or order are
agreement.

- No material disagreement, or only one answer: go to step 5.
- A material disagreement: go to step 4.

## 4. One review round

Send each counselor the other's answer, once, again as subagents started in one call and awaited as
in step 2:

```js
const review = (own, other) =>
  [
    "# Counsel review",
    "## Brief",
    brief,
    "## Your earlier answer",
    own,
    "## Another counselor's answer",
    other,
  ].join("\n\n");
```

Call the other answer "another counselor's" and nothing more: a counselor that knows which model
wrote an answer judges the author instead of the argument. Pass both answers whole and unedited.

One round is the limit. A second round moves counselors toward each other rather than toward the
truth, and the disagreement that remains after one is the finding.

**Complete when** both reviews have `completed` or `failed`.

## 5. Report

Report in this order:

1. **Agreed**: what both counselors reached separately, stated once.
2. **Disagreed**: each remaining material disagreement, with each counselor's position, its
   strongest reason, and what would settle it. Name the counselors by their models here. Say when a
   counselor changed position in review, and what changed its mind.
3. **Your recommendation**, marked as yours, with the reason you weigh one side over the other.

Weigh arguments, not authors: you run on one of these vendors' models yourself, and a model prefers
an answer that reads like its own. Prefer the claim that rests on evidence someone can check, and
discount a stated confidence that has no reason beside it. Keep a disagreement visible rather than
averaging it into a middle position neither counselor holds.

**Complete when** the person can see every material disagreement, who holds which side, and which
part of the report is your own judgment.
