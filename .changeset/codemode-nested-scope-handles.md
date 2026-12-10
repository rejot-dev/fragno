---
"@leyway/api": patch
---

feat: report the app workspaces and owned projects that Codemode context handles now name in
`js.runs.get`. A tool call's scope can be an app workspace, `{ kind: "app", owner, appId }`, and a
project names its owner: `current`, an organization, or an app workspace. Projects are created and
listed on an organization from any scope, as `context.org(orgId).projects`.
