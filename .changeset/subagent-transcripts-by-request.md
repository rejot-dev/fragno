---
"@leyway/api": patch
---

feat!: a subagent's transcript is named by the request ID that started it, at
`/workspace/agents/<agent>/subagents/<requestId>.md`, continuing in `<requestId>.2.md`, so whoever
submits the prompt knows the file without searching. A subagent's request ID must now hold only
letters, digits, `_`, `:`, and `-`, and not be only a number: prefix one like `42`, as in
`issue-42`. `piSubagentRequestIdSchema` validates one. Older transcripts keep their numbered names.
