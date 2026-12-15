---
"@leyway/api": minor
---

feat: a `CodemodeRun` names the scope it ran in, `scope`, null for the conversation's own, so a run
a program showed in another scope is read from there; runs recorded before name none and read as the
conversation's own. `codemodeRunKey` names a run by its scope and instance, as runs in two scopes
may share an instance ID.
