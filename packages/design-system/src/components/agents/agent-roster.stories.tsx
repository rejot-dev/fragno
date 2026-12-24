import type { ReactNode } from "react";

import { assistantTintInOrder } from "../brand/assistant-face";
import { CardCatalogList } from "../layout/card-catalog";
import { AgentRosterAssistant, AgentRosterGroup, type AgentRosterAgent } from "./agent-roster";

export default { title: "Agents/Roster" };

const quietDay = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 3, 1, 0, 0, 2, 4, 1, 0, 0, 0, 0, 0, 0];
const busyDay = [1, 0, 0, 0, 0, 2, 4, 6, 9, 7, 5, 8, 6, 7, 9, 11, 8, 6, 4, 2, 1, 1, 0, 0];

function agent(
  agentName: string,
  displayName: string,
  fields: Partial<Omit<AgentRosterAgent, "agentName" | "displayName">>,
): AgentRosterAgent & { to: string } {
  return {
    agentName,
    displayName,
    description: "",
    to: `#${agentName}`,
    packageName: null,
    status: "idle",
    queue: null,
    activity: "Not started",
    turns: null,
    ...fields,
  };
}

const assistant = agent("assistant", "Assistant", {
  description: "General-purpose agent for everything you can use in Leyway.",
  packageName: null,
  status: "answering",
  activity: "Answering",
  turns: { perBucket: busyDay, total: 104 },
});

const bookkeeper = agent("bookkeeper", "Bookkeeper", {
  description:
    "Reconciles the bank feed against open invoices every night, books what matches, and leaves the rest for a person with the reason it could not match.",
  packageName: "bookkeeping",
  queue: "2 queued",
  activity: "Answered 2 hours ago",
  turns: { perBucket: quietDay, total: 14 },
});

const receiptFiler = agent("receipt-filer", "Receipt Filer", {
  description:
    "Reads receipts forwarded to receipts@, extracts the supplier, date, and totals, and files them under the matching expense.",
  activity: "Failed 1 day ago",
});

const triage = agent("triage", "Triage", {
  description: "Reviews workflow failures and proposes fixes.",
  status: "stopped",
  activity: "Stopped",
});

const leadScorer = agent("lead-scorer", "Lead Scorer", {
  description:
    "Scores each new lead from the website form against the ideal customer profile and writes the score and its reasons to the CRM.",
  packageName: "hubspot-leads",
  activity: "Answered 4 minutes ago",
  turns: { perBucket: busyDay, total: 96 },
});

const researcher = agent("researcher", "Researcher", {
  description:
    "Looks into questions that need reading and comparison, and reports back with a short recommendation.",
  activity: "Answered 12 minutes ago",
  turns: { perBucket: quietDay, total: 14 },
});

function Page({ children }: { children: ReactNode }) {
  return (
    // The roster scrolls inside a bounded page, as the Agents page fills the window.
    <div className="mx-auto flex h-[40rem] max-w-6xl flex-col p-space-300">
      <CardCatalogList ref={null}>{children}</CardCatalogList>
    </div>
  );
}

export function Overview() {
  return (
    <Page>
      <AgentRosterAssistant agent={assistant} tint={assistantTintInOrder(0)} onWrite={() => {}} />
      <AgentRosterGroup title="Finance" agents={[bookkeeper, receiptFiler]} />
      <AgentRosterGroup title="Operations" agents={[triage]} />
      <AgentRosterGroup title="Sales" agents={[leadScorer]} />
      <AgentRosterGroup title="Other agents" agents={[researcher]} />
    </Page>
  );
}

export function OnlyTheBuiltInAssistant() {
  return (
    <Page>
      <AgentRosterAssistant
        agent={{ ...assistant, status: "idle", queue: null, activity: "Not started", turns: null }}
        tint={assistantTintInOrder(0)}
        onWrite={() => {}}
      />
    </Page>
  );
}
