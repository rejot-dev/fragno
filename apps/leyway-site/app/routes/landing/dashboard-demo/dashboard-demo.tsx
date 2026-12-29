import { appPreviewOrganizationTopBar } from "@leyway/design-system/app-preview/app-preview-chrome";
import {
  AppPreviewTurn,
  type AppPreviewAgentWork,
  type AppPreviewTurnProgress,
} from "@leyway/design-system/app-preview/app-preview-conversation";
import {
  AppPreviewAttentionPanel,
  AppPreviewConnections,
  AppPreviewRecentActivityPanel,
} from "@leyway/design-system/app-preview/app-preview-pages";
import { AppPreviewShell } from "@leyway/design-system/app-preview/app-preview-shell";
import { DataTable } from "@leyway/design-system/data/data-table";
import { Metric } from "@leyway/design-system/data/metric";
import { StackedBarChart } from "@leyway/design-system/data/stacked-bar-chart";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";
import { Panel } from "@leyway/design-system/layout/panel";
import { TabPinMenu } from "@leyway/design-system/navigation/tab-pin-menu";
import type { ReactNode } from "react";

import type { DashboardDemoSignups, DashboardDemoState } from "./dashboard-demo-state";
import {
  DASHBOARD_DEMOS,
  type DashboardDemoId,
  type DashboardDemoScene,
} from "./dashboard-demo-story";

// The demo has no pages to list; the menu only shows its tab, and lists nothing if opened.
const NO_PAGES = Promise.resolve({ kind: "listed" as const, items: [] });

const PAGE_FILE = "signups.page.js";
const WORKFLOW_FILE = "notify-sales.workflow.js";

// What the agent does in each story, as the app's English tool steps show it. Its last step is
// the one still running.
const AGENT_WORK: Record<DashboardDemoId, AppPreviewAgentWork> = {
  connect: {
    headline: "Connecting Google Drive and Slack",
    steps: [
      { icon: "search", title: "Find connectors", detail: null, durationMs: 400 },
      { icon: "link", title: "Connect Google Drive", detail: "OAuth", durationMs: 900 },
      { icon: "link", title: "Connect Slack", detail: "OAuth", durationMs: 800 },
    ],
  },
  page: {
    headline: `Writing ${PAGE_FILE}`,
    steps: [
      { icon: "database", title: "Read signups", detail: null, durationMs: 300 },
      { icon: "file-text", title: "Write page", detail: PAGE_FILE, durationMs: 1800 },
      { icon: "bookmark", title: "Pin to dashboard", detail: null, durationMs: 100 },
    ],
  },
  automate: {
    headline: `Writing ${WORKFLOW_FILE}`,
    steps: [
      { icon: "search", title: "Find signup events", detail: null, durationMs: 300 },
      { icon: "file-text", title: "Write workflow", detail: WORKFLOW_FILE, durationMs: 1600 },
      {
        icon: "corner-down-right",
        title: "Route Business signups",
        detail: null,
        durationMs: 200,
      },
    ],
  },
};

// What the agent says back in each story, in the language it was asked in.
const AGENT_REPLIES: Record<Locale, Record<DashboardDemoId, ReactNode>> = {
  en: {
    connect: (
      <p>
        Google Drive and Slack are connected. I can read your Drive files and post to any channel
        I&rsquo;m invited to.
      </p>
    ),
    page: (
      <p>
        I wrote <code className="font-mono text-[12px]">{PAGE_FILE}</code> and pinned it to your
        dashboard as Signups. It updates as new signups arrive.
      </p>
    ),
    automate: (
      <p>
        I wrote <code className="font-mono text-[12px]">{WORKFLOW_FILE}</code> and routed Business
        signups to it. Each one posts to #sales; the first just ran.
      </p>
    ),
  },
  nl: {
    connect: (
      <p>
        Google Drive en Slack zijn gekoppeld. Ik kan je Drive-bestanden lezen en berichten plaatsen
        in elk kanaal waarvoor ik ben uitgenodigd.
      </p>
    ),
    page: (
      <p>
        Ik heb <code className="font-mono text-[12px]">{PAGE_FILE}</code> geschreven en als Signups
        op je dashboard vastgezet. De pagina werkt zichzelf bij zodra er nieuwe aanmeldingen
        binnenkomen.
      </p>
    ),
    automate: (
      <p>
        Ik heb <code className="font-mono text-[12px]">{WORKFLOW_FILE}</code> geschreven en stuur
        Business-aanmeldingen er voortaan naartoe. Elke aanmelding verschijnt in #sales; de eerste
        is net verstuurd.
      </p>
    ),
  },
};

/** The Backoffice dashboard, shell and agent drawer included, at one moment of the demo's story. */
export function DashboardDemo({
  state,
  scene,
}: {
  state: DashboardDemoState;
  scene: DashboardDemoScene;
}) {
  const locale = useLocale();
  // One continuous story: each part starts where the last one left the app. Connecting ends on the
  // Integrations page; the page built next opens as a tab and stays pinned; automating returns to
  // the Overview to show its first run.
  const { demo, resultShown } = scene;
  const onIntegrations = (demo === "connect" && resultShown) || (demo === "page" && !resultShown);
  const signupsOpen = (demo === "page" && resultShown) || (demo === "automate" && !resultShown);
  const signupsPinned = (demo === "page" && resultShown) || demo === "automate";
  const recentActivity =
    scene.demo === "automate" && scene.resultShown
      ? [state.automatedRun, ...state.recentActivity]
      : state.recentActivity;
  // Where the eye should be: on the drawer while the request is typed and the agent works, then on
  // the app once the result shows. The other side is shaded.
  const focus = scene.resultShown ? "app" : scene.drawerOpen ? "drawer" : "none";
  return (
    <AppPreviewShell
      topBar={appPreviewOrganizationTopBar(state.scopeLabel)}
      destination={onIntegrations ? "Integrations" : "Dashboard"}
      tabs={
        onIntegrations
          ? [{ label: "All connections", icon: null, active: true }]
          : [
              { label: "Overview", icon: null, active: !signupsOpen },
              { label: "Activity", icon: null, active: false },
              { label: "Map", icon: null, active: false },
              ...(signupsPinned ? [{ label: "Signups", icon: null, active: signupsOpen }] : []),
            ]
      }
      tabsTrailing={
        onIntegrations ? null : (
          <TabPinMenu
            label="Add page"
            loading="Loading pages…"
            icon="layers"
            items={NO_PAGES}
            activeId={null}
            pinnedIds={[]}
            onPinnedChange={() => {}}
            empty={{ title: "No pages yet", description: null, action: null }}
          />
        )
      }
      drawer={{
        open: scene.drawerOpen,
        composer: null,
        draft: scene.draft,
        // One conversation across the story: each part's exchange stays where it was, so moving
        // to the next part adds to the thread instead of drawing it again.
        conversation: DASHBOARD_DEMOS.slice(
          0,
          DASHBOARD_DEMOS.findIndex((entry) => entry.id === scene.demo) + 1,
        ).map((entry) => (
          <AppPreviewTurn
            key={entry.id}
            request={entry.prompt[locale]}
            work={AGENT_WORK[entry.id]}
            reply={AGENT_REPLIES[locale][entry.id]}
            progress={entry.id === scene.demo ? progressOf(scene) : { kind: "answered" }}
          />
        )),
      }}
      focus={focus}
      overlay={<GoogleConsentWindow consent={scene.consent} />}
    >
      {onIntegrations ? (
        <AppPreviewConnections connections={state.connections} />
      ) : signupsOpen ? (
        <SignupsPage signups={state.signups} />
      ) : (
        <>
          <AppPreviewAttentionPanel
            attention={state.attention}
            now={state.now}
            investigating={null}
          />
          <AppPreviewRecentActivityPanel activity={recentActivity} now={state.now} />
        </>
      )}
    </AppPreviewShell>
  );
}

function progressOf(scene: DashboardDemoScene): AppPreviewTurnProgress {
  if (scene.replied) {
    return { kind: "answered" };
  }
  switch (scene.work) {
    case "done":
      return { kind: "worked" };
    case "running":
      return { kind: "working", step: scene.step };
    case "none":
      return scene.sent ? { kind: "sent" } : { kind: "unsent" };
    default:
      throw new Error("Unsupported work state.", { cause: scene.work satisfies never });
  }
}

/**
 * The provider's permission prompt, in the browser window connecting opens over the app: the
 * person confirms on Google's side what Leyway may reach. Drawn plainly, without Google's marks.
 */
function GoogleConsentWindow({ consent }: { consent: DashboardDemoScene["consent"] }) {
  const open = consent !== "closed";
  const approving = consent === "approving";
  // Always mounted, so it fades and settles in, and fades back out, instead of popping.
  return (
    <div
      aria-hidden={!open}
      className={`pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/10 transition-opacity duration-300 ease-out ${open ? "opacity-100" : "opacity-0"}`}
    >
      <div
        className={`w-[400px] overflow-hidden rounded-[10px] border border-black/10 bg-white text-[#1f1f1f] shadow-[0_8px_24px_-12px_rgba(0,0,0,0.2)] transition-[translate,scale] duration-300 ease-out ${open ? "translate-y-0 scale-100" : "translate-y-2 scale-[0.98]"}`}
      >
        <div className="flex items-center gap-space-100 border-b border-black/10 bg-[#f1f3f4] px-space-100 py-space-100">
          <span className="flex gap-space-050">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </span>
          <span className="mx-auto flex items-center gap-space-050 rounded-full bg-white px-space-100 py-space-025 text-[11px] text-black/60">
            <Icon name="lock" className="size-3" />
            accounts.google.com
          </span>
        </div>
        <div className="px-space-300 pt-space-200 pb-space-200">
          <p className="text-xs text-black/60">Sign in with Google</p>
          <p className="mt-space-100 text-xl leading-7">
            Leyway wants access to your Google Account
          </p>
          <p className="mt-space-100 inline-flex items-center gap-space-100 rounded-full border border-black/15 py-space-050 pr-space-100 pl-space-050 text-xs">
            <span className="flex size-5 items-center justify-center rounded-full bg-[#5f6368] text-[10px] font-semibold text-white">
              S
            </span>
            sam@acme.test
          </p>
          <p className="mt-space-200 text-sm">This will allow Leyway to:</p>
          <p className="mt-space-100 flex items-start gap-space-100 border-y border-black/10 py-space-100 text-sm">
            <Icon name="hard-drive" className="mt-space-025 size-4 shrink-0 text-black/60" />
            See and download all your Google Drive files
          </p>
          <div className="mt-space-200 flex justify-end gap-space-100">
            <span className="rounded-full px-space-150 py-space-100 text-sm font-medium text-[#0b57d0]">
              Cancel
            </span>
            <span
              className={`rounded-full px-space-200 py-space-100 text-sm font-medium text-white transition-[background-color,scale] duration-150 ${approving ? "scale-95 bg-[#0842a0]" : "bg-[#0b57d0]"}`}
            >
              Continue
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The page the agent writes: this week's signups by plan, as a pinned dashboard tab shows it. */
function SignupsPage({ signups }: { signups: DashboardDemoSignups }) {
  const totals = signups.plans.map((plan) =>
    signups.perDay.reduce((total, day) => total + (day.values[plan.id] ?? 0), 0),
  );
  const total = totals.reduce((sum, count) => sum + count, 0);
  return (
    <div className="bo-chat-enter flex flex-col gap-space-150">
      <Panel title="Signups this week" leading={null} footer={null}>
        <div className="grid grid-cols-4 gap-space-200 py-space-150">
          <Metric tone="info" label="Signups" value={String(total)} detail="+18% on last week" />
          {signups.plans.map((plan, index) => (
            <Metric key={plan.id} tone={null} label={plan.label} value={String(totals[index])} />
          ))}
        </div>
        {/* In the mark's colors rather than the app's, so the chart matches the landing page
            around it, softened so the bars do not outshout the screen around them. Stacked like
            the mark: violet ground at the foot, pink above it, yellow on top. */}
        <div className="[--bo-series-1:#9a7ce6] [--bo-series-2:#e889ad] [--bo-series-3:#efd27a]">
          <StackedBarChart
            ariaLabel="Signups per day by plan"
            series={signups.plans}
            buckets={signups.perDay.map((day) => ({
              id: day.day,
              label: day.day,
              values: day.values,
            }))}
          />
        </div>
      </Panel>
      <DataTable
        caption="Latest signups"
        columns={[
          { key: "company", label: "Company", align: "start" },
          { key: "plan", label: "Plan", align: "start" },
          { key: "seats", label: "Seats", align: "end" },
          { key: "when", label: "Signed up", align: "end" },
        ]}
        rows={signups.recent}
      />
    </div>
  );
}
