---
"@leyway/api": patch
---

feat: add `pi.agent.archiveSubagents`, which transcribes each of an agent's ended subagents: its
prose to `/workspace/agents/<agent>/subagents/<n>.md` and its entries as JSONL blobs under the same
keys.
