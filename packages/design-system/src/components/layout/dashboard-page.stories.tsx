import { useState, type ReactNode } from "react";

import { Button } from "../controls/button";
import { Field } from "../controls/field";
import { SelectorMenu, SelectorMenuTrigger } from "../controls/selector-menu";
import { TextArea } from "../controls/text-area";
import { KeyValueList } from "../data/key-value-list";
import { ListRow, ListRowIcon, RowList } from "../data/list-row";
import { formatRelativeTime } from "../data/relative-time";
import { RunOutcomesCard, type RunOutcomeBucket } from "../data/run-outcomes-card";
import { TrendMetric } from "../data/trend-metric";
import { NewerBuildBanner } from "../feedback/newer-build-banner";
import { BackofficeStatusLight } from "../feedback/status-light";
import { Icon } from "../icon";
import { SidebarNavigation } from "../navigation/navigation";
import type { NavigationItem } from "../navigation/navigation-item";
import { BackofficeTabHeader, backofficePageColumnClassName } from "../navigation/tab-header";
import { TabPinMenu, type TabPinMenuItem, type TabPinMenuItems } from "../navigation/tab-pin-menu";
import { DashboardCard } from "./dashboard-card";
import { DashboardGreeting } from "./dashboard-greeting";

export default { title: "Pages/Dashboard", parameters: { frame: "page" } };

// The dashboard as Backoffice composes it, personal or an organization's, on sample data: the app builds the same page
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

/** Whose workspace the dashboard shows: a person's own, or an organization's. */
type Scope = { kind: "personal"; owner: string } | { kind: "organization"; name: string };

/** A figure the side cards show, with how it grew. */
type Metric = { value: number; description: string; growth: number };

/**
 * How the greeting names a scope. A personal workspace counts its assistant's chats; an
 * organization counts every agent's.
 */
function greetingScope(scope: Scope) {
  return scope.kind === "personal"
    ? { kind: "Personal workspace", name: null }
    : { kind: "Organization", name: scope.name };
}

/** What a workspace holds, for the dashboard to show. */
type Workspace = {
  scope: Scope;
  days: (now: number) => RunOutcomeBucket[];
  hours: (now: number) => RunOutcomeBucket[];
  interactions: Metric;
  integrations: Metric;
  artifacts: Metric;
  attention: boolean;
  /** The pages its `/workspace` holds, which the Add page menu offers to pin as tabs. */
  pages: Promise<TabPinMenuItems>;
};

// Each promise stays the same across renders, as a loader's data does.
const PAGES = Promise.resolve<TabPinMenuItems>({
  kind: "listed",
  items: [
    { id: "home", label: "Home", detail: null, to: "/pages/home" },
    { id: "reports/operations", label: "Operations", detail: "reports", to: "/pages/operations" },
  ],
});
const NO_PAGES = Promise.resolve<TabPinMenuItems>({ kind: "listed", items: [] });

const PERSONAL: Scope = { kind: "personal", owner: "Ada Lovelace" };

/** Busy, with work that needs a look. */
const NEEDS_ATTENTION: Workspace = {
  scope: PERSONAL,
  days: sampleDays,
  hours: sampleHours,
  interactions: { value: 43, description: "Chats with your assistant this week", growth: 29 },
  integrations: { value: 6, description: "5 ready, 1 unavailable", growth: 1 },
  artifacts: { value: 7, description: "5 pages, 2 sites", growth: 2 },
  attention: true,
  pages: PAGES,
};

/** As a person finds it straight after onboarding: nothing run, connected, or made yet. */
const FRESH: Workspace = {
  scope: PERSONAL,
  days: (now) => sampleDays(now).map(({ start }) => ({ start, succeeded: 0, failed: 0 })),
  hours: (now) => sampleHours(now).map(({ start }) => ({ start, succeeded: 0, failed: 0 })),
  interactions: { value: 0, description: "Chats with your assistant this week", growth: 0 },
  integrations: { value: 0, description: "Nothing connected yet", growth: 0 },
  artifacts: { value: 0, description: "0 pages, 0 sites", growth: 0 },
  attention: false,
  pages: NO_PAGES,
};

/** A team's organization: its whole team's runs, connections, and artifacts, several times one person's. */
const ORGANIZATION: Workspace = {
  scope: { kind: "organization", name: "Acme" },
  days: (now) => scaled(sampleDays(now), 6),
  hours: (now) => scaled(sampleHours(now), 6),
  interactions: {
    value: 212,
    description: "Turns this organization's agents answered this week",
    growth: 164,
  },
  integrations: { value: 18, description: "17 ready, 1 unavailable", growth: 3 },
  artifacts: { value: 31, description: "24 pages, 7 sites", growth: 5 },
  attention: true,
  pages: PAGES,
};

function scaled(buckets: RunOutcomeBucket[], factor: number): RunOutcomeBucket[] {
  return buckets.map(({ start, succeeded, failed }) => ({
    start,
    succeeded: succeeded * factor,
    failed: failed * factor,
  }));
}

/** The dashboard's tabs: the overview, then the pages pinned beside it from the Add page menu. */
function DashboardTabs({ pages }: { pages: Promise<TabPinMenuItems> }) {
  const [pinned, setPinned] = useState<readonly TabPinMenuItem[]>([]);
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "overview",
          icon: "grid",
          label: "Dashboard",
          to: "/dashboard",
          groupId: "dashboard",
          active: true,
        },
        ...pinned.map((item) => ({
          id: `page:${item.id}`,
          icon: null,
          label: item.label,
          to: item.to,
          groupId: "pages",
        })),
      ]}
      ariaLabel="Dashboard"
      trailing={
        <TabPinMenu
          label="Add page"
          loading="Loading pages…"
          icon="file-text"
          items={pages}
          activeId={null}
          pinnedIds={pinned.map((item) => item.id)}
          onPinnedChange={(item, pin) => {
            setPinned((current) =>
              pin ? [...current, item] : current.filter((candidate) => candidate.id !== item.id),
            );
          }}
          // In the app, the action opens the assistant with a request to build the first page.
          empty={{
            title: "No pages yet",
            description:
              "Pages show your workflows, data, and files the way you want to see them. Your assistant builds them for you.",
            action: {
              label: "Create one with your assistant",
              icon: "message-circle",
              onSelect: () => {},
            },
          }}
        />
      }
      options={null}
    />
  );
}

/** `banners` go above the page's tabs, spanning the page, as Backoffice's shell places them. */
function Page({ workspace, banners }: { workspace: Workspace; banners: ReactNode }) {
  const [now] = useState(() => Date.now());
  const [collapsed, setCollapsed] = useState(false);
  const { interactions, integrations, artifacts, attention } = workspace;
  return (
    <div className="min-h-screen">
      <TopBar scope={workspace.scope} collapsed={collapsed} />
      <div className="flex">
        <SidebarNavigation
          sections={[{ label: null, items: sidebarItems }]}
          footerActions={[{ label: "Feedback", icon: "message-circle", onClick: () => undefined }]}
          secondaryItems={[
            { label: "Resources", to: "/files", icon: "server", active: false },
            { label: "Settings", to: "/settings", icon: "settings", active: false },
          ]}
          ariaLabel="Leyway"
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        />
        <main className="min-w-0 flex-1">
          {banners}
          <DashboardTabs pages={workspace.pages} />
          <div
            className={`${backofficePageColumnClassName} @container flex flex-col gap-cards p-pane`}
          >
            <DashboardGreeting
              now={now}
              personName="Ada Lovelace"
              scope={greetingScope(workspace.scope)}
            />
            <div className="grid gap-cards @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <RunOutcomesCard
                now={now}
                hours={workspace.hours(now)}
                days={workspace.days(now)}
                help={
                  workspace.scope.kind === "personal"
                    ? "Workflow runs in your personal workspace that succeeded or failed, by when they finished. Stopped runs count as neither."
                    : "Workflow runs in this organization that succeeded or failed, by when they finished. Runs in its projects don't count: open a project to see its own. Stopped runs count as neither."
                }
              />
              {/* Beside the chart, which sizes its bars from its card, the cards share the row's height;
                  stacked below it, they keep their own. */}
              <div className="flex flex-col gap-cards @4xl:*:flex-1">
                <TrendMetric
                  icon="agents"
                  title={
                    workspace.scope.kind === "personal"
                      ? "Assistant interactions"
                      : "Agent interactions"
                  }
                  description={interactions.description}
                  help={
                    workspace.scope.kind === "personal"
                      ? "Chats your assistant answered in the last 7 days, against the 7 days before. Other agents answer workflows, so their chats don't count."
                      : "Turns every agent in this organization answered in the last 7 days, against the 7 days before."
                  }
                  value={interactions.value}
                  growth={{
                    kind: "relative",
                    previous: interactions.growth,
                    period: "the 7 days before",
                  }}
                />
                <TrendMetric
                  icon="integrations"
                  title="Integrations"
                  description={integrations.description}
                  help="Connections this workspace's workflows and agents can use. New counts those connected in the last 7 days."
                  value={integrations.value}
                  growth={{
                    kind: "added",
                    added: integrations.growth,
                    period: "in the last 7 days",
                  }}
                />
                <TrendMetric
                  icon="layers"
                  title="Artifacts"
                  description={artifacts.description}
                  help="Pages and sites in this workspace, as the Artifacts page lists them."
                  value={artifacts.value}
                  growth={{ kind: "added", added: artifacts.growth, period: "in the last 7 days" }}
                />
              </div>
            </div>
            <DashboardCard
              label="Needs attention"
              icon="alert-triangle"
              help={
                workspace.scope.kind === "personal"
                  ? "Runs waiting for someone to answer, workflows that failed in the last 24 hours and haven't completed since, and connections that are unavailable."
                  : "Runs waiting for someone to answer, workflows that failed in the last 24 hours and haven't completed since, and connections that are unavailable. What needs attention in its projects doesn't show here: open a project to see it."
              }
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
    </div>
  );
}

/**
 * The app's top bar, as `components/backoffice/top-bar.tsx` draws it: the scope menu over the
 * sidebar, and in an organization the project menu beside it; a personal workspace owns no projects.
 */
function TopBar({ scope, collapsed }: { scope: Scope; collapsed: boolean }) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-stretch border-b border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)]">
      <div
        className={`flex min-w-0 flex-none items-stretch border-r border-[color:var(--bo-border)] ${collapsed ? "w-16" : "w-72"}`}
      >
        <SelectorMenu onOpenChange={null}>
          <SelectorMenuTrigger
            label={scope.kind === "organization" ? "Organization" : "Personal"}
            value={scope.kind === "organization" ? scope.name : scope.owner}
            ariaLabel="Scope"
            layout={{
              kind: "workspace",
              mark:
                scope.kind === "organization"
                  ? { kind: "letter", letter: scope.name.charAt(0) }
                  : { kind: "icon", icon: "user" },
              color: { kind: "primary" },
              collapsed,
            }}
          />
        </SelectorMenu>
      </div>
      {scope.kind === "organization" ? (
        <div className="flex max-w-72 min-w-0 flex-1 items-stretch border-r border-[color:var(--bo-border)]">
          <SelectorMenu onOpenChange={null}>
            <SelectorMenuTrigger
              label="Project"
              value={null}
              ariaLabel="Project"
              layout={{ kind: "fill" }}
            />
          </SelectorMenu>
        </div>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center border-l border-[color:var(--bo-border)]">
        <SelectorMenu onOpenChange={null}>
          <SelectorMenuTrigger
            label="Appearance"
            value={null}
            ariaLabel="Appearance"
            layout={{ kind: "icon", icon: "sun" }}
          />
        </SelectorMenu>
      </div>
    </header>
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
  return <Page workspace={NEEDS_ATTENTION} banners={null} />;
}

export function AllClear() {
  return (
    <Page
      workspace={{
        ...NEEDS_ATTENTION,
        integrations: { value: 6, description: "6 ready", growth: 1 },
        attention: false,
      }}
      banners={null}
    />
  );
}

export function Fresh() {
  return <Page workspace={FRESH} banners={null} />;
}

export function Organization() {
  return <Page workspace={ORGANIZATION} banners={null} />;
}

// After a deploy, another tab opened the new build: the page keeps its last data and asks for a
// reload, in whichever workspace it shows.

function NewerBuild() {
  return <NewerBuildBanner onReload={() => undefined} />;
}

export function Superseded() {
  return <Page workspace={NEEDS_ATTENTION} banners={<NewerBuild />} />;
}

/**
 * An admin of Grace's organization, working in her personal workspace. Only the reload is asked
 * for: the member workspace banner shows again once the page reloads.
 */
export function SupersededInMembersWorkspace() {
  return (
    <Page
      workspace={{ ...NEEDS_ATTENTION, scope: { kind: "personal", owner: "Grace Hopper" } }}
      banners={<NewerBuild />}
    />
  );
}

export function SupersededInOrganization() {
  return <Page workspace={ORGANIZATION} banners={<NewerBuild />} />;
}
