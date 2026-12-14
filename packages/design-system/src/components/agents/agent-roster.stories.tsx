import type { ReactNode } from "react";

import { BackofficeStatusLight } from "../feedback/status-light";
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
    maintainer: "Defined in this workspace",
    status: null,
    activity: "Not started",
    turns: null,
    ...fields,
  };
}

const assistant = agent("assistant", "Assistant", {
  description: "General-purpose assistant for everything you can use in Leyway.",
  maintainer: "Built in",
  status: (
    <BackofficeStatusLight tone="live" role="status">
      Answering
    </BackofficeStatusLight>
  ),
  activity: "Answering",
  turns: { perBucket: busyDay, total: 104 },
});

const bookkeeper = agent("bookkeeper", "Bookkeeper", {
  description:
    "Reconciles the bank feed against open invoices every night, books what matches, and leaves the rest for a person with the reason it could not match.",
  maintainer: "Installed by package bookkeeping",
  status: (
    <BackofficeStatusLight tone="info" dot={false} role="status">
      2 queued
    </BackofficeStatusLight>
  ),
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
  status: (
    <BackofficeStatusLight tone="waiting" role="status">
      Stopped
    </BackofficeStatusLight>
  ),
  activity: "Stopped",
});

const leadScorer = agent("lead-scorer", "Lead Scorer", {
  description:
    "Scores each new lead from the website form against the ideal customer profile and writes the score and its reasons to the CRM.",
  maintainer: "Installed by package hubspot-leads",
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
    <div className="mx-auto flex max-w-6xl flex-col gap-space-500 p-space-300">{children}</div>
  );
}

export function Overview() {
  return (
    <Page>
      <AgentRosterAssistant
        agent={assistant}
        write={{ kind: "beside", onOpen: () => {} }}
        profileTo="#assistant"
      />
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
        agent={{ ...assistant, status: null, activity: "Not started", turns: null }}
        write={{ kind: "beside", onOpen: () => {} }}
        profileTo="#assistant"
      />
    </Page>
  );
}
