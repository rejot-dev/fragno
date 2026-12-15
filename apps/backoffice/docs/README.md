# Backoffice technical documentation

How Backoffice works inside, for the people who change it. Each page explains one mechanism end to
end, with diagrams, and links to the code and the READMEs that hold the details.

- [Realtime workflow updates](realtime-workflow-updates.md): how a workflow run's progress reaches
  the dashboard and the agent's conversation while it runs, through the scope's outbox and the
  browser's SQLite replica.

Diagrams are [Mermaid](https://mermaid.js.org), which GitHub renders in place.
