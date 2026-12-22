# Council

Council gives the assistant two councilors to consult: `council-openai` on OpenAI's GPT-6.2 Sol and
`council-anthropic` on Anthropic's Claude Opus 5.5, the strongest model Leyway offers from each. Ask
the assistant to "consult the council" and it follows the package's skill,
`skills/council/SKILL.md`:

1. It writes one neutral brief.
2. Both councilors answer it separately, each in a new conversation that holds only the brief.
3. When their answers would lead to different actions, each reviews the other's answer once, without
   being told which model wrote it.
4. The assistant reports what they agree on, where they still differ and why, and its own
   recommendation, marked as its own.

The package declares the two agents in `.marketplace/installation.json`, so Leyway keeps them in
sync with the installation and removes them on uninstall. It needs no permissions and has no
workflows. The councilors may search the web and read the pages they find, and nothing else: the
workspace keeps every agent's earlier answers under `/workspace/agents`, which a councilor that
could read files would find, so the assistant quotes what they need from the workspace in the brief.

Both councilors run at high reasoning effort, and a consultation is two to four of their turns, so
it costs more and takes longer than asking the assistant alone.

## Why it works this way

The protocol follows what studies of multi-agent LLM systems found:

| Finding                                                                                                                                             | What the package does                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Agents on different models bring more diversity than copies of one model, and gain more from working together ([1], [2]).                           | Two vendors' models under the same instructions.                            |
| Most of what multi-agent debate gains comes from combining independent answers; debating on does not improve correctness in expectation ([3], [4]). | Councilors answer separately first; agreement ends the consultation.        |
| Debate can make answers worse: agents give up correct answers to agree, and disagreement falls round over round as accuracy does ([5], [6]).        | At most one review round; councilors keep a position unless shown an error. |
| Models score their own output higher than peers do, and a visible model identity changes how they judge a peer's ([7], [8]).                        | Reviews call the other answer "another councilor's".                        |
| Stated confidence helps when it is weighed, but models overstate it ([2], [9]).                                                                     | Councilors give confidence with its evidence; the assistant weighs reasons. |

Two councilors cannot outvote each other, so the assistant reports a surviving disagreement instead
of resolving it.

[1]: https://arxiv.org/abs/2502.08788
[2]: https://arxiv.org/abs/2309.13007
[3]: https://arxiv.org/abs/2508.17536
[4]: https://arxiv.org/abs/2611.17610
[5]: https://arxiv.org/abs/2509.05396
[6]: https://arxiv.org/abs/2509.23055
[7]: https://arxiv.org/abs/2604.22891
[8]: https://arxiv.org/abs/2602.02589
[9]: https://arxiv.org/abs/2601.19921
