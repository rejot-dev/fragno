---
"@leyway/api": patch
---

feat: `feedback.report` sends a person's feedback on Leyway to the Leyway team, and
`feedback.reportIssue` reports a problem with Leyway an agent ran into on its own, such as a tool
that failed or a misleading declaration. Each takes a `message` and up to 10 `tags` to group reports
by. Neither requires a permission.
