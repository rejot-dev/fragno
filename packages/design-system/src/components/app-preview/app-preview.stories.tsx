import type { ReactNode } from "react";

import { appPreviewOrganizationTopBar } from "./app-preview-chrome";
import { type AppPreviewAgentWork, AppPreviewTurn } from "./app-preview-conversation";
import { AppPreviewHighlight } from "./app-preview-highlight";
import {
  type AppPreviewAttention,
  AppPreviewAttentionPanel,
  AppPreviewComingUpPanel,
  AppPreviewConnections,
  AppPreviewRecentActivityPanel,
} from "./app-preview-pages";
import { AppPreviewPlayer } from "./app-preview-player";
import { AppPreviewShell } from "./app-preview-shell";
import { ScreenFrame } from "./screen-frame";

export default { title: "App preview" };

const NOW = Date.UTC(2026, 9, 26, 14, 30);
const MINUTE = 60_000;

const TABS = [
  { label: "Overview", icon: null, active: true },
  { label: "Activity", icon: null, active: false },
  { label: "Workflows", icon: null, active: false },
  { label: "Map", icon: null, active: false },
];

const ATTENTION: readonly AppPreviewAttention[] = [
  { kind: "awaiting-input", workflow: "welcome-customer", updatedAt: new Date(NOW - MINUTE) },
  {
    kind: "failing-workflow",
    workflow: "sync-invoices",
    error: "HubSpot rejected the request: 429 Too Many Requests",
    erroredRuns: 3,
    updatedAt: new Date(NOW - 18 * MINUTE),
  },
  {
    kind: "connection-unavailable",
    displayName: "Google Drive",
    kindLabel: "OAuth",
    changedAt: new Date(NOW - 120 * MINUTE),
  },
];

const WORK: AppPreviewAgentWork = {
  headline: "Writing welcome-customer.workflow.js",
  steps: [
    { icon: "search", title: "Find Stripe events", detail: null, durationMs: 400 },
    {
      icon: "file-text",
      title: "Write workflow",
      detail: "welcome-customer.workflow.js",
      durationMs: 2100,
    },
  ],
};

const REQUEST = "When someone becomes a customer in Stripe, write them a welcome email.";

// Previews scale to their container, so stories give them a docs column's width.
function Column({ children }: { children: ReactNode }) {
  return <div className="max-w-3xl">{children}</div>;
}

function Overview({ highlighted }: { highlighted: boolean }) {
  const attention = (
    <AppPreviewAttentionPanel attention={ATTENTION} now={NOW} investigating={null} />
  );
  return (
    <AppPreviewShell
      topBar={appPreviewOrganizationTopBar("Acme")}
      destination="Dashboard"
      tabs={TABS}
      tabsTrailing={null}
      drawer={{ open: false, draft: "", conversation: null, composer: null }}
      focus="none"
      overlay={null}
    >
      {highlighted ? <AppPreviewHighlight>{attention}</AppPreviewHighlight> : attention}
      <AppPreviewComingUpPanel
        entries={[
          {
            kind: "schedule",
            name: "weekly-numbers",
            cadence: "Every Monday at 09:00",
            at: new Date(NOW + 150 * MINUTE),
          },
        ]}
        now={NOW}
      />
      <AppPreviewRecentActivityPanel activity={[]} now={NOW} />
    </AppPreviewShell>
  );
}

export function Dashboard() {
  return (
    <Column>
      <ScreenFrame label="The dashboard's Overview tab." gloss={false} bar={null}>
        <Overview highlighted={false} />
      </ScreenFrame>
    </Column>
  );
}

export function Highlight() {
  return (
    <Column>
      <ScreenFrame
        label="The Overview tab, its Needs attention panel highlighted."
        gloss={false}
        bar={null}
      >
        <Overview highlighted />
      </ScreenFrame>
    </Column>
  );
}

export function AgentDrawer() {
  return (
    <Column>
      <ScreenFrame
        label="The agent drawer, open beside the Integrations page."
        gloss={false}
        bar={null}
      >
        <AppPreviewShell
          topBar={appPreviewOrganizationTopBar("Acme")}
          destination="Integrations"
          tabs={[{ label: "All connections", icon: null, active: true }]}
          tabsTrailing={null}
          drawer={{
            open: true,
            composer: null,
            draft: "Also tell #sales",
            conversation: (
              <AppPreviewTurn
                request={REQUEST}
                work={WORK}
                reply={<p>I wrote welcome-customer.</p>}
                progress={{ kind: "answered" }}
              />
            ),
          }}
          focus="drawer"
          overlay={null}
        >
          <AppPreviewConnections
            connections={[
              { id: "stripe", displayName: "Stripe", authLabel: "API key", changed: "Oct 23" },
              { id: "slack", displayName: "Slack", authLabel: "OAuth", changed: "Oct 21" },
            ]}
          />
        </AppPreviewShell>
      </ScreenFrame>
    </Column>
  );
}

type Scene = { chapter: number; step: number };

export function Player() {
  return (
    <Column>
      <AppPreviewPlayer
        gloss={false}
        playButtonWidth="square"
        label="The agent writes a workflow, then the Overview shows its run."
        chapters={[
          { title: "The agent works", icon: "file-text", durationMs: 4000 },
          { title: "The run waits", icon: "check-circle", durationMs: 3000 },
        ]}
        sceneAt={(chapter, elapsed): Scene => ({ chapter, step: elapsed < 2000 ? 0 : 1 })}
        sameScene={(a, b) => a.chapter === b.chapter && a.step === b.step}
        render={(scene) => (
          <AppPreviewShell
            topBar={appPreviewOrganizationTopBar("Acme")}
            destination="Dashboard"
            tabs={TABS}
            tabsTrailing={null}
            drawer={{
              open: true,
              composer: null,
              draft: "",
              conversation: (
                <AppPreviewTurn
                  request={REQUEST}
                  work={WORK}
                  reply={<p>I wrote welcome-customer.</p>}
                  progress={
                    scene.chapter === 0
                      ? { kind: "working", step: scene.step }
                      : { kind: "answered" }
                  }
                />
              ),
            }}
            focus={scene.chapter === 0 ? "drawer" : "app"}
            overlay={null}
          >
            <AppPreviewAttentionPanel
              attention={scene.chapter === 0 ? [] : ATTENTION.slice(0, 1)}
              now={NOW}
              investigating={null}
            />
          </AppPreviewShell>
        )}
      />
    </Column>
  );
}
