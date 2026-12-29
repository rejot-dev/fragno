# Architecture decision records

Each record decides one change to how Backoffice works: the context, the decision, its consequences,
and the alternatives considered. A record keeps its number for good; a later decision that replaces
it is a new record, and the old one's status names it.

Name a record `NNNN-short-title.md`, numbered after the last one, and start it with a status:
proposed, accepted, or superseded.

| ADR                                | Decision                                                                                  | Status   |
| ---------------------------------- | ----------------------------------------------------------------------------------------- | -------- |
| [0001](0001-connector-triggers.md) | Provider events, such as a new Gmail email, become Leyway events the organization can use | proposed |
