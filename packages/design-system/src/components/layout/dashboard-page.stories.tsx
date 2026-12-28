import { useState } from "react";

import { Button } from "../controls/button";
import { Field } from "../controls/field";
import { TextArea } from "../controls/text-area";
import { KeyValueList } from "../data/key-value-list";
import { ListRow, ListRowIcon, RowList } from "../data/list-row";
import { formatRelativeTime } from "../data/relative-time";
import { RunOutcomesCard, type RunOutcomeBucket } from "../data/run-outcomes-card";
import { TrendMetric } from "../data/trend-metric";
import { BackofficeStatusLight } from "../feedback/status-light";
import { Icon } from "../icon";
import { SidebarNavigation } from "../navigation/navigation";
import type { NavigationItem } from "../navigation/navigation-item";
import { BackofficeTabHeader, backofficePageColumnClassName } from "../navigation/tab-header";
import { DashboardCard } from "./dashboard-card";
import { DashboardGreeting } from "./dashboard-greeting";

export default { title: "Pages/Dashboard", parameters: { frame: "page" } };

// The personal dashboard as Backoffice composes it, on sample data: the app builds the same page
// from its automation replica in `routes/backoffice/dashboard/dashboard-sections.tsx`.

const HOUR_MS = 60 * 60 * 1000;

// Runs per day over the last two weeks, oldest first, busier in the second week.
const RUNS_PER_DAY = [4, 6, 5, 3, 2, 7, 6, 8, 9, 7, 12, 10, 11, 9];
const FAILURES_PER_DAY = [0, 1, 0, 0, 0, 1, 0, 1, 0, 2, 4, 1, 0, 2];
// Runs per hour today from midnight, through working hours.
const RUNS_PER_HOUR = [0, 0, 0, 0, 0, 0, 0, 1, 2, 1, 3, 2, 1, 2, 1, 2, 1, 1, 0, 0, 0, 0, 0, 0];

function sampleDays(now: number): RunOutcomeBucket[] {
  const today = new Date(now);
  return RUNS_PER_DAY.map((runs, index) => {
    const failed = FAILURES_PER_DAY[index] ?? 0;
    return {
      start: new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() - (RUNS_PER_DAY.length - 1 - index),
      ).getTime(),
      succeeded: runs - failed,
      failed,
    };
  });
}

function emptyDays(now: number): RunOutcomeBucket[] {
  return sampleDays(now).map(({ start }) => ({ start, succeeded: 0, failed: 0 }));
}

function emptyHours(now: number): RunOutcomeBucket[] {
  return sampleHours(now).map(({ start }) => ({ start, succeeded: 0, failed: 0 }));
}

// Hours after the current one have nothing yet, as on the real page.
function sampleHours(now: number): RunOutcomeBucket[] {
  const today = new Date(now);
  return RUNS_PER_HOUR.map((runs, hour) => {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour).getTime();
    const failed = hour === 11 ? 1 : 0;
    return start > now
      ? { start, succeeded: 0, failed: 0 }
      : { start, succeeded: runs - failed, failed };
  });
}

const sidebarItems: NavigationItem[] = [
  { label: "Dashboard", to: "/dashboard", icon: "grid", active: true },
  { label: "Integrations", to: "/integrations", icon: "integrations", active: false },
  { label: "Agents", to: "/agents", icon: "agents", active: false },
  { label: "Artifacts", to: "/artifacts", icon: "layers", active: false },
  { label: "Workflows", to: "/workflows", icon: "git-branch", active: false },
  { label: "Marketplace", to: "/marketplace", icon: "shopping-bag", active: false },
];

/**
 * What the workspace holds: busy with work that needs a look, busy and all clear, or fresh, as a
 * person finds it straight after onboarding, with nothing run, connected, or made yet.
 */
type Workspace = "needs-attention" | "all-clear" | "fresh";

function Page({ workspace }: { workspace: Workspace }) {
  const [now] = useState(() => Date.now());
  const attention = workspace === "needs-attention";
  const fresh = workspace === "fresh";
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="flex min-h-screen">
      <SidebarNavigation
        sections={[{ label: null, items: sidebarItems }]}
        footerActions={[{ label: "Feedback", icon: "message-circle", onClick: () => undefined }]}
        secondaryItems={[{ label: "Settings", to: "/settings", icon: "settings", active: false }]}
        ariaLabel="Leyway"
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />
      <main className="min-w-0 flex-1">
        <BackofficeTabHeader
          trail={[]}
          items={[
            { id: "overview", icon: "grid", label: "Dashboard", to: "/dashboard", active: true },
          ]}
          ariaLabel="Dashboard"
          trailing={null}
          options={null}
        />
        <div className={`${backofficePageColumnClassName} flex flex-col gap-cards p-pane`}>
          <DashboardGreeting now={now} personName="Ada Lovelace" />
          <div className="grid gap-cards xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <RunOutcomesCard
              now={now}
              hours={fresh ? emptyHours(now) : sampleHours(now)}
              days={fresh ? emptyDays(now) : sampleDays(now)}
            />
            {/* Beside the chart, which sizes its bars from its card, the cards share the row\'s height;
                stacked below it, they keep their own. */}
            <div className="flex flex-col gap-cards xl:*:flex-1">
              <TrendMetric
                icon="agents"
                title="Assistant interactions"
                description="Chats with your assistant this week"
                help="Chats your assistant answered in the last 7 days, against the 7 days before. Other agents answer workflows, so their chats don't count."
                value={fresh ? 0 : 43}
                growth={{ kind: "relative", previous: fresh ? 0 : 29, period: "the 7 days before" }}
              />
              <TrendMetric
                icon="integrations"
                title="Integrations"
                description={
                  fresh ? "Nothing connected yet" : attention ? "5 ready, 1 unavailable" : "6 ready"
                }
                help="Connections this workspace's workflows and agents can use. New counts those connected in the last 7 days."
                value={fresh ? 0 : 6}
                growth={{ kind: "added", added: fresh ? 0 : 1, period: "in the last 7 days" }}
              />
              <TrendMetric
                icon="layers"
                title="Artifacts"
                description={fresh ? "0 pages, 0 sites" : "5 pages, 2 sites"}
                help="Pages and sites in this workspace, as the Artifacts page lists them."
                value={fresh ? 0 : 7}
                growth={{ kind: "added", added: fresh ? 0 : 2, period: "in the last 7 days" }}
              />
            </div>
          </div>
          <DashboardCard
            label="Needs attention"
            icon="alert-triangle"
            actions={null}
            meta={attention ? "3" : null}
            footer={null}
          >
            {/* The rows stand a little apart from the panel's title. */}
            <div className="mt-space-150">
              <RowList
                empty={
                  <span className="flex items-center justify-center gap-space-100 text-xs">
                    <Icon name="check" className="size-4 text-[var(--bo-live)]" />
                    Nothing needs attention. Runs are healthy and every connection is ready.
                  </span>
                }
              >
                {attention ? <AttentionRows now={now} /> : null}
              </RowList>
            </div>
          </DashboardCard>
        </div>
      </main>
    </div>
  );
}

function AttentionRows({ now }: { now: number }) {
  return (
    <>
      <ListRow
        to="/workflows/invoice-approval"
        leading={<ListRowIcon name="agents" tone="waiting" />}
        title="invoice-approval"
        detail="Approve the invoice"
        trailing={<RowTime at={now - HOUR_MS} now={now} />}
        actions={null}
        tag={
          <BackofficeStatusLight tone="waiting" icon={false}>
            Needs your input
          </BackofficeStatusLight>
        }
        expansion={{
          label: "Answer",
          icon: "clipboard",
          initiallyOpen: true,
          content: <ApprovalForm />,
        }}
      />
      <ListRow
        to="/workflows/exchange-rates"
        leading={<ListRowIcon name="git-branch" tone="failed" />}
        title="exchange-rates"
        detail="Upstream API timed out after 30s"
        trailing={<RowTime at={now - 3 * HOUR_MS} now={now} />}
        actions={<InvestigateButton />}
        tag={
          <BackofficeStatusLight tone="failed" icon={false}>
            2 errored runs
          </BackofficeStatusLight>
        }
        expansion={null}
      />
      <ListRow
        to="/integrations/gmail"
        leading={<ListRowIcon name="integrations" tone="waiting" />}
        title="ada@example.com"
        detail="Gmail connection is unavailable"
        trailing={<RowTime at={now - 26 * HOUR_MS} now={now} />}
        actions={<InvestigateButton />}
        tag={null}
        expansion={null}
      />
    </>
  );
}

function ApprovalForm() {
  return (
    <form
      className="space-y-space-100"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <KeyValueList
        columns={2}
        items={[
          { key: "invoice", label: "Invoice", value: "INV-4182 · Acme" },
          { key: "amount", label: "Amount", value: "$4,200" },
        ]}
      />
      <Field label="Note" density="compact">
        <TextArea density="compact" rows={2} defaultValue="Approved for payment this week." />
      </Field>
      <div className="flex flex-wrap gap-space-100">
        <Button type="submit" variant="solid" className="min-h-10 px-space-150 text-xs">
          Approve
        </Button>
        <Button variant="secondary" className="min-h-10 px-space-150 text-xs">
          Reject
        </Button>
      </div>
    </form>
  );
}

function InvestigateButton() {
  return (
    <Button variant="ghost" className="min-h-8 px-space-100 text-xs text-[var(--bo-muted)]">
      <Icon name="search" className="size-3.5" />
      Investigate
    </Button>
  );
}

function RowTime({ at, now }: { at: number; now: number }) {
  return (
    <span className="text-[var(--bo-muted-2)] tabular-nums">
      {formatRelativeTime(new Date(at), now)}
    </span>
  );
}

export function NeedsAttention() {
  return <Page workspace="needs-attention" />;
}

export function AllClear() {
  return <Page workspace="all-clear" />;
}

// Straight after onboarding: nothing has run, nothing is connected, and nothing is made yet.
export function Fresh() {
  return <Page workspace="fresh" />;
}
