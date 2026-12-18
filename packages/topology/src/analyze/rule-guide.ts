/** What each rule means and what to do about it: for the explorer, and prompts for agents. */
export const RULES: Record<string, { title: string; advice: string }> = {
  budget: {
    title: "Over budget",
    advice: "The endpoint takes more hops or phases than its budget allows.",
  },
  "round-trips-in-loop": {
    title: "Round trips in a loop",
    advice:
      "A loop makes hops or phases for each element: an N+1. Batch the call, or read the set in one retrieve.",
  },
  "sequential-units-of-work": {
    title: "Transactions in sequence",
    advice:
      "One locus runs units of work one after another with no external call between them. Call the services inside one transaction for one retrieve and one mutate. A call to another locus in between does not excuse them: its data is in the wrong place.",
  },
  "forwarding-hop": {
    title: "Forwarding hop",
    advice: "An endpoint only calls another one. Calling the target directly saves a hop.",
  },
  "distributed-write": {
    title: "Distributed write",
    advice:
      "Several loci write on one critical path and commit separately, so a failure between them leaves a half-done state.",
  },
  "background-write-not-synced": {
    title: "Background write not synced",
    advice:
      "Background work writes an entity clients read on request, but no replica pushes it: clients see the change only when they ask again.",
  },
  "unknown-entity": {
    title: "Unknown entity",
    advice: "A query names an entity its store does not declare.",
  },
  "unknown-index": {
    title: "Unknown index",
    advice: "A query names an index its schema does not declare.",
  },
  "unused-index": {
    title: "Unused index",
    advice:
      "No endpoint reads through the index, so it only costs writes, unless a reader the analysis cannot see, like a replica, uses it.",
  },
  "unknown-locus": {
    title: "Unknown locus",
    advice: "Code names a locus no recognizer or the topology declares.",
  },
  "unresolved-endpoint": {
    title: "Unresolved endpoint",
    advice:
      "A call reaches a locus, but the analysis cannot tell which endpoint. A marker can say.",
  },
  marker: {
    title: "Invalid marker",
    advice: "A `@topology` comment the analysis cannot use.",
  },
  drift: {
    title: "Drift",
    advice: "The topology file declares something the code no longer has.",
  },
};

export function ruleTitle(rule: string): string {
  return RULES[rule]?.title ?? rule;
}
