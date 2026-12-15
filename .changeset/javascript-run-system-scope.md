---
"@leyway/api": minor
---

feat: a codemode run's tool call can name the system scope, `{ kind: "system" }`, which
`context.system()` reaches for the system scope's agents. Clients reading `js.runs.get` need this
version to parse such calls.
