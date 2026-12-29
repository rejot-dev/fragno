# Backoffice technical documentation

How Backoffice works inside, for the people who change it. Each page explains one mechanism end to
end, with diagrams, and links to the code and the READMEs that hold the details.

- [Analytics](analytics/): what Leyway reports to PostHog and how to read it.
  - [Events](analytics/events.md): every event sent, what it means, and where it is sent from.
  - [Funnels](analytics/funnels.md): the journeys people take, step by step, and the events that
    mark each step.
- [Integrations](integrations.md): how agents and workflows reach outside services through one set
  of `integrations.*` tools, and how Connector reaches OAuth providers through OOMOL's gateway.
- [Files through integrations](files-through-integrations.md): how a file moves between services
  without passing through a run: downloads into blobs, and blobs uploaded through the API Fragment,
  which reads them from presigned URLs.
- [Realtime workflow updates](realtime-workflow-updates.md): how a workflow run's progress reaches
  the dashboard and the agent's conversation while it runs, through the scope's outbox and the
  browser's SQLite replica.

Diagrams are [Mermaid](https://mermaid.js.org), which GitHub renders in place.

[Architecture decision records](adr/README.md) hold proposed and accepted changes, such as
[provider events through Connector triggers](adr/0001-connector-triggers.md).
