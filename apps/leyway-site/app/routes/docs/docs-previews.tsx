import { ChatAssistantMessage, ChatUserMessage } from "@leyway/design-system/agents/chat-message";
import { appPreviewOrganizationTopBar } from "@leyway/design-system/app-preview/app-preview-chrome";
import {
  type AppPreviewAgentWork,
  AppPreviewTurn,
  type AppPreviewTurnProgress,
} from "@leyway/design-system/app-preview/app-preview-conversation";
import { AppPreviewHighlight } from "@leyway/design-system/app-preview/app-preview-highlight";
import {
  type AppPreviewActivity,
  type AppPreviewAttention,
  AppPreviewAttentionPanel,
  type AppPreviewComingUp,
  AppPreviewComingUpPanel,
  AppPreviewRecentActivityPanel,
} from "@leyway/design-system/app-preview/app-preview-pages";
import { AppPreviewPlayer } from "@leyway/design-system/app-preview/app-preview-player";
import { AppPreviewPointer } from "@leyway/design-system/app-preview/app-preview-pointer";
import {
  type AppPreviewDrawer,
  type AppPreviewFocus,
  AppPreviewShell,
  type AppPreviewTopBar,
} from "@leyway/design-system/app-preview/app-preview-shell";
import { ScreenFrame } from "@leyway/design-system/app-preview/screen-frame";
import { DEFAULT_ASSISTANT_TINT } from "@leyway/design-system/brand/assistant-face";
import asanaUrl from "@leyway/design-system/connection-icons/asana.svg?url";
import notionUrl from "@leyway/design-system/connection-icons/notion.svg?url";
import stripeUrl from "@leyway/design-system/connection-icons/stripe.svg?url";
import { ActionItem } from "@leyway/design-system/controls/action-item";
import { IconButton } from "@leyway/design-system/controls/button";
import {
  IntegrationCatalog,
  type IntegrationCatalogItem,
} from "@leyway/design-system/controls/integration-catalog";
import type { SelectorMenuTile } from "@leyway/design-system/controls/selector-menu";
import {
  ProjectMenuItems,
  type ScopeMenuItemsGroup,
  ScopeMenuItems,
} from "@leyway/design-system/controls/workspace-menu-items";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";
import { type ReactNode, useState } from "react";

// The previews the docs place between their paragraphs. Each draws the app's own components from
// made-up data, at one fixed moment, so every reader sees the same screen. The app is English only,
// so what it shows stays English in every language: its panels, tabs, rows, and the agent's tools.
// What a person types to the agent, its replies to them, and the docs' own words around the screen
// follow the page's language.

const NOW = Date.UTC(2026, 9, 26, 14, 30);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function before(duration: number) {
  return new Date(NOW - duration);
}

function after(duration: number) {
  return new Date(NOW + duration);
}

const ACME_TOP_BAR = appPreviewOrganizationTopBar("Acme");

const DASHBOARD_TABS = [
  { label: "Overview", icon: null, active: true },
  { label: "Activity", icon: null, active: false },
  { label: "Workflows", icon: null, active: false },
  { label: "Map", icon: null, active: false },
];

const CLOSED_DRAWER: AppPreviewDrawer = {
  open: false,
  draft: "",
  conversation: null,
  composer: null,
};

const PREVIEW_COPY: Record<Locale, { enlarge: string; shrink: string }> = {
  en: { enlarge: "Enlarge preview", shrink: "Shrink preview" },
  nl: { enlarge: "Preview vergroten", shrink: "Preview verkleinen" },
};

/**
 * A preview between the docs' paragraphs, captioned underneath, which the reader can enlarge in
 * place: it widens past the text column, up to the screen's own size (docs-page.css), so a story
 * keeps playing where it is.
 */
function DocsPreview({ caption, children }: { caption: string; children: ReactNode }) {
  const copy = PREVIEW_COPY[useLocale()];
  const [enlarged, setEnlarged] = useState(false);
  return (
    <div className="docs-preview" data-enlarged={enlarged || undefined}>
      <div className="docs-preview-screen group/preview @container relative">
        {children}
        {/* Above the screen's shades and gloss, which lie at z-30 and up. Where the pointer can
            hover, it shows only while over the preview or focused; on touch screens it always
            shows, since there is no hover to reveal it. It sits in the screen's corner, its top-right
            rounded like the screen's (screen-frame.tsx), and covers exactly the top bar's last cell,
            a square as tall as the bar: 51.2px (h-16 at 3.2px) of the 1000px screen, in container
            widths so it scales with it. */}
        <IconButton
          label={enlarged ? copy.shrink : copy.enlarge}
          onClick={() => {
            setEnlarged(!enlarged);
          }}
          className="docs-preview-toggle absolute top-0 right-0 z-50 size-[5.12cqw] rounded-none rounded-tr-[1cqw] rounded-bl-[0.4cqw] border-b border-l border-(--bo-border) bg-(--bo-panel) transition-opacity duration-150 [@media(hover:hover)]:not-focus-visible:not-group-hover/preview:opacity-0"
        >
          <Icon name={enlarged ? "minimize-2" : "maximize-2"} className="size-[max(16px,2cqw)]" />
        </IconButton>
      </div>
      <p className="docs-preview-caption">{caption}</p>
    </div>
  );
}

/** A still screen of the app. `label` is what the screen shows, in words. */
function DocsScreen({
  label,
  caption,
  children,
}: {
  label: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <DocsPreview caption={caption}>
      <ScreenFrame label={label} gloss={false} bar={null}>
        {children}
      </ScreenFrame>
    </DocsPreview>
  );
}

/** Wraps `children` in a highlight when `on`, so a preview can point at one of its parts. */
function Highlighted({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <AppPreviewHighlight>{children}</AppPreviewHighlight> : children;
}

/** Which of the elapsed time's beats has started, given when each starts, in order. */
function beatAt(elapsed: number, starts: readonly number[]) {
  return Math.max(0, starts.filter((start) => elapsed >= start).length - 1);
}

/** How much of `text` is typed `elapsed` ms in, typing from `from` until `to`. */
function typedAt(text: string, elapsed: number, from: number, to: number) {
  const share = Math.min(1, Math.max(0, (elapsed - from) / (to - from)));
  return text.slice(0, Math.round(text.length * share));
}

// The Introduction's example: a process described in a sentence, which the agent writes as a
// workflow whose run then waits for the person.

const WELCOME_WORK: AppPreviewAgentWork = {
  headline: "Writing welcome-customer.workflow.js",
  steps: [
    { icon: "search", title: "Find Stripe events", detail: null, durationMs: 400 },
    { icon: "link", title: "Check HubSpot and Slack", detail: null, durationMs: 600 },
    {
      icon: "file-text",
      title: "Write workflow",
      detail: "welcome-customer.workflow.js",
      durationMs: 2100,
    },
    {
      icon: "corner-down-right",
      title: "Route customer.created",
      detail: null,
      durationMs: 200,
    },
  ],
};

const INTRO_COPY: Record<
  Locale,
  {
    request: string;
    reply: ReactNode;
    chapters: readonly [string, string, string];
    label: string;
    caption: string;
  }
> = {
  en: {
    request:
      "When someone becomes a customer in Stripe, add them to HubSpot, write them a welcome email, and tell #sales. Let me check the email before it goes out.",
    reply: (
      <p>
        I wrote <code className="font-mono text-[12px]">welcome-customer</code>. The model only
        writes the email; the run waits for you before it goes out.
      </p>
    ),
    chapters: ["Describe it", "The agent writes it", "It runs, and asks you"],
    label:
      "Someone asks the agent to welcome every new Stripe customer and to check the email first. The agent writes the welcome-customer workflow, and its first run shows on the dashboard, waiting for their approval.",
    caption: "From a sentence to a workflow. Choose a step on the timeline to replay it.",
  },
  nl: {
    request:
      "Als iemand klant wordt in Stripe, zet ze dan in HubSpot, schrijf ze een welkomstmail en laat het #sales weten. Laat me de mail eerst checken voordat hij verstuurd wordt.",
    reply: (
      <p>
        Ik heb <code className="font-mono text-[12px]">welcome-customer</code> geschreven. Het model
        schrijft alleen de mail; de run wacht op jou voordat die verstuurd wordt.
      </p>
    ),
    chapters: ["Beschrijf het", "De agent schrijft het", "Het draait, en vraagt het jou"],
    label:
      "Iemand vraagt de agent om elke nieuwe Stripe-klant te verwelkomen en de mail eerst te laten checken. De agent schrijft de workflow welcome-customer, en de eerste run verschijnt op het dashboard, wachtend op goedkeuring.",
    caption:
      "Van een zin naar een workflow. Kies een stap op de tijdlijn om die opnieuw af te spelen.",
  },
};

const WELCOME_WAITING: AppPreviewAttention = {
  kind: "awaiting-input",
  workflow: "welcome-customer",
  updatedAt: before(1 * MINUTE),
};

const WELCOME_RUN: AppPreviewActivity = {
  id: "welcome-customer",
  title: "welcome-customer",
  trigger: "Stripe · Customer created · Northwind",
  icon: "share-2",
  outcome: { kind: "waiting" },
  occurredAt: before(1 * MINUTE),
};

const EARLIER_ACTIVITY: readonly AppPreviewActivity[] = [
  {
    id: "pull-request",
    title: "pull-request-review",
    trigger: "GitHub · Pull request opened · acme/web#482",
    icon: "share-2",
    outcome: { kind: "settled", duration: "48.2s" },
    occurredAt: before(12 * MINUTE),
  },
  {
    id: "digest",
    title: "publish-digest",
    trigger: "On schedule · Morning digest",
    icon: "share-2",
    outcome: { kind: "settled", duration: "11.8s" },
    occurredAt: before(6 * HOUR + 30 * MINUTE),
  },
];

const INTRO_CHAPTERS = [
  { icon: "message-square", durationMs: 6000 },
  { icon: "file-text", durationMs: 6000 },
  { icon: "check-circle", durationMs: 5500 },
] as const;

// When the request is typed and sent in the first chapter, and when each of the agent's steps
// starts in the second, which ends on the reply.
const INTRO_TYPING = { from: 800, to: 4000, sent: 4600 };
const INTRO_STEP_STARTS = [0, 600, 1400, 3800];
const INTRO_REPLIED = 4600;

type IntroScene = { chapter: number; draft: string; progress: AppPreviewTurnProgress };

/** What the Introduction's story shows `elapsed` ms into `chapter`, as `request` is typed and sent. */
function introSceneAt(request: string, chapter: number, elapsed: number): IntroScene {
  switch (chapter) {
    case 0:
      return elapsed < INTRO_TYPING.sent
        ? {
            chapter,
            draft: typedAt(request, elapsed, INTRO_TYPING.from, INTRO_TYPING.to),
            progress: { kind: "unsent" },
          }
        : { chapter, draft: "", progress: { kind: "sent" } };
    case 1:
      return {
        chapter,
        draft: "",
        progress:
          elapsed >= INTRO_REPLIED
            ? { kind: "answered" }
            : { kind: "working", step: beatAt(elapsed, INTRO_STEP_STARTS) },
      };
    default:
      return { chapter, draft: "", progress: { kind: "answered" } };
  }
}

function sameIntroScene(a: IntroScene, b: IntroScene) {
  return (
    a.chapter === b.chapter &&
    a.draft === b.draft &&
    a.progress.kind === b.progress.kind &&
    (a.progress.kind !== "working" ||
      (b.progress.kind === "working" && a.progress.step === b.progress.step))
  );
}

function IntroScreen({ scene }: { scene: IntroScene }) {
  const copy = INTRO_COPY[useLocale()];
  const ran = scene.chapter === 2;
  return (
    <AppPreviewShell
      topBar={ACME_TOP_BAR}
      destination="Dashboard"
      tabs={DASHBOARD_TABS}
      tabsTrailing={null}
      drawer={{
        open: true,
        composer: null,
        draft: scene.draft,
        conversation: (
          <AppPreviewTurn
            request={copy.request}
            work={WELCOME_WORK}
            reply={copy.reply}
            progress={scene.progress}
          />
        ),
      }}
      focus={ran ? "app" : "drawer"}
      overlay={null}
    >
      <Highlighted on={ran}>
        <AppPreviewAttentionPanel
          attention={ran ? [WELCOME_WAITING] : []}
          now={NOW}
          investigating={null}
        />
      </Highlighted>
      <AppPreviewRecentActivityPanel
        activity={ran ? [WELCOME_RUN, ...EARLIER_ACTIVITY] : EARLIER_ACTIVITY}
        now={NOW}
      />
    </AppPreviewShell>
  );
}

/** The Introduction's story: a process described to the agent becomes a workflow that runs. */
export function RequestToWorkflowPreview() {
  const copy = INTRO_COPY[useLocale()];
  return (
    <DocsPreview caption={copy.caption}>
      <AppPreviewPlayer
        gloss={false}
        playButtonWidth="square"
        label={copy.label}
        chapters={INTRO_CHAPTERS.map((chapter, index) => ({
          ...chapter,
          title: copy.chapters[index],
        }))}
        sceneAt={(chapter, elapsed) => introSceneAt(copy.request, chapter, elapsed)}
        sameScene={sameIntroScene}
        render={(scene) => <IntroScreen scene={scene} />}
      />
    </DocsPreview>
  );
}

// The Dashboard page's scope: one of each thing that needs attention, and what is coming up.

const ATTENTION: readonly AppPreviewAttention[] = [
  WELCOME_WAITING,
  {
    kind: "failing-workflow",
    workflow: "sync-invoices",
    error: "HubSpot rejected the request: 429 Too Many Requests",
    erroredRuns: 3,
    updatedAt: before(18 * MINUTE),
  },
  {
    kind: "connection-unavailable",
    displayName: "Google Drive",
    kindLabel: "OAuth",
    changedAt: before(2 * HOUR),
  },
];

const COMING_UP: readonly AppPreviewComingUp[] = [
  {
    kind: "schedule",
    name: "weekly-numbers",
    cadence: "Every Monday at 09:00",
    at: after(2 * HOUR + 30 * MINUTE),
  },
  {
    kind: "waiting",
    workflow: "chase-payment",
    detail: "2 runs waiting for stripe.invoice.paid",
    updatedAt: before(3 * HOUR),
  },
];

const ACTIVITY: readonly AppPreviewActivity[] = [WELCOME_RUN, ...EARLIER_ACTIVITY.slice(0, 1)];

/** The parts of the Overview a docs page can point at. */
export type OverviewPart = "attention" | "coming-up" | "activity" | "none";

const OVERVIEW_COPY: Record<Locale, { label: string; highlighted: (panel: string) => string }> = {
  en: {
    label:
      "The dashboard's Overview tab: Needs attention lists a run waiting for input, a failing workflow, and an unavailable connection; Coming up lists a schedule and runs waiting for an event; Recent activity lists the latest runs.",
    highlighted: (panel) => `The ${panel} panel is highlighted.`,
  },
  nl: {
    label:
      "Het tabblad Overview van het dashboard: Needs attention toont een run die op invoer wacht, een falende workflow en een onbeschikbare koppeling; Coming up toont een planning en runs die op een gebeurtenis wachten; Recent activity toont de laatste runs.",
    highlighted: (panel) => `Het paneel ${panel} is uitgelicht.`,
  },
};

/**
 * The dashboard's Overview tab, with `highlight` pointing at one of its panels. The highlight's tag
 * names the panel as the app does, in English, so it matches the screen.
 */
export function DashboardOverviewPreview({
  highlight,
  caption,
}: {
  highlight: OverviewPart;
  caption: string;
}) {
  const copy = OVERVIEW_COPY[useLocale()];
  return (
    <DocsScreen
      label={`${copy.label}${highlight === "none" ? "" : ` ${copy.highlighted(OVERVIEW_PART_NAMES[highlight])}`}`}
      caption={caption}
    >
      <AppPreviewShell
        topBar={ACME_TOP_BAR}
        destination="Dashboard"
        tabs={DASHBOARD_TABS}
        tabsTrailing={null}
        drawer={CLOSED_DRAWER}
        focus="none"
        overlay={null}
      >
        <Highlighted on={highlight === "attention"}>
          <AppPreviewAttentionPanel attention={ATTENTION} now={NOW} investigating={null} />
        </Highlighted>
        <Highlighted on={highlight === "coming-up"}>
          <AppPreviewComingUpPanel entries={COMING_UP} now={NOW} />
        </Highlighted>
        <Highlighted on={highlight === "activity"}>
          <AppPreviewRecentActivityPanel activity={ACTIVITY} now={NOW} />
        </Highlighted>
      </AppPreviewShell>
    </DocsScreen>
  );
}

const OVERVIEW_PART_NAMES: Record<Exclude<OverviewPart, "none">, string> = {
  attention: "Needs attention",
  "coming-up": "Coming up",
  activity: "Recent activity",
};

// The Dashboard page's story: a failing workflow, handed to the agent with Investigate. The app
// writes the request Investigate opens with, in English, so the conversation stays English.

const INVESTIGATE_REQUEST =
  'The workflow sync-invoices failed 3 times since it last completed. It failed with "HubSpot rejected the request: 429 Too Many Requests". Investigate why it fails and tell me how to fix it.';

const INVESTIGATE_WORK: AppPreviewAgentWork = {
  headline: "Investigating sync-invoices",
  steps: [
    { icon: "list", title: "Read failed runs", detail: "3 runs", durationMs: 500 },
    {
      icon: "file-text",
      title: "Read workflow",
      detail: "sync-invoices.workflow.js",
      durationMs: 300,
    },
    { icon: "edit-3", title: "Batch HubSpot updates", detail: null, durationMs: 1700 },
  ],
};

const INVESTIGATE_REPLY = (
  <p>
    Each invoice made its own HubSpot call, so a busy morning hit HubSpot&rsquo;s rate limit. I
    changed <code className="font-mono text-[12px]">sync-invoices</code> to send them in batches of
    100, so the next run stays under the limit.
  </p>
);

const INVESTIGATE_CHAPTERS = [
  { icon: "alert-triangle", durationMs: 3500 },
  { icon: "search", durationMs: 7000 },
  { icon: "check", durationMs: 4500 },
] as const;

const INVESTIGATE_COPY: Record<
  Locale,
  {
    chapters: readonly [string, string, string];
    label: string;
    caption: string;
  }
> = {
  en: {
    chapters: ["Spot the problem", "Investigate", "Back to healthy"],
    label:
      "The sync-invoices workflow is failing. Investigate opens the assistant with a request describing the failure; the agent reads the failed runs and batches the HubSpot calls, and the workflow leaves Needs attention.",
    caption:
      "Investigate hands a problem to the assistant, with what Leyway already knows about it.",
  },
  nl: {
    chapters: ["Zie het probleem", "Laat het onderzoeken", "Weer gezond"],
    label:
      "De workflow sync-invoices faalt. Investigate opent de assistent met een verzoek dat de fout beschrijft; de agent leest de mislukte runs en bundelt de HubSpot-aanroepen, en de workflow verdwijnt uit Needs attention.",
    caption:
      "Investigate geeft een probleem door aan de assistent, met wat Leyway er al over weet.",
  },
};

// When the pointer, on Investigate since the first chapter began, presses it.
const INVESTIGATE_PRESSED = 2400;
const INVESTIGATE_SENT = 1800;
const INVESTIGATE_WORK_STARTS = 2400;
const INVESTIGATE_STEP_STARTS = [INVESTIGATE_WORK_STARTS, 3000, 3600];
const INVESTIGATE_REPLIED = 6000;

type InvestigateScene = {
  chapter: number;
  pressed: boolean;
  drawer: "closed" | "draft" | "open";
  progress: AppPreviewTurnProgress;
};

function investigateSceneAt(chapter: number, elapsed: number): InvestigateScene {
  switch (chapter) {
    case 0:
      return {
        chapter,
        pressed: elapsed >= INVESTIGATE_PRESSED,
        drawer: "closed",
        progress: { kind: "unsent" },
      };
    case 1:
      if (elapsed < INVESTIGATE_SENT) {
        return { chapter, pressed: false, drawer: "draft", progress: { kind: "unsent" } };
      }
      return {
        chapter,
        pressed: false,
        drawer: "open",
        progress:
          elapsed >= INVESTIGATE_REPLIED
            ? { kind: "answered" }
            : elapsed >= INVESTIGATE_WORK_STARTS
              ? { kind: "working", step: beatAt(elapsed, INVESTIGATE_STEP_STARTS) }
              : { kind: "sent" },
      };
    default:
      return { chapter, pressed: false, drawer: "open", progress: { kind: "answered" } };
  }
}

function sameInvestigateScene(a: InvestigateScene, b: InvestigateScene) {
  return (
    a.chapter === b.chapter &&
    a.pressed === b.pressed &&
    a.drawer === b.drawer &&
    a.progress.kind === b.progress.kind &&
    (a.progress.kind !== "working" ||
      (b.progress.kind === "working" && a.progress.step === b.progress.step))
  );
}

function InvestigateScreen({ scene }: { scene: InvestigateScene }) {
  const healthy = scene.chapter === 2;
  // Once fixed, the failing workflow leaves Needs attention.
  const attention = healthy
    ? ATTENTION.filter((item) => item.kind !== "failing-workflow")
    : ATTENTION;
  const focus: AppPreviewFocus = scene.chapter === 1 ? "drawer" : healthy ? "app" : "none";
  return (
    <AppPreviewShell
      topBar={ACME_TOP_BAR}
      destination="Dashboard"
      tabs={DASHBOARD_TABS}
      tabsTrailing={null}
      drawer={{
        open: scene.drawer !== "closed",
        // Investigate opens the assistant with the request written out, for the person to add
        // what they know before sending it.
        composer: null,
        draft: scene.drawer === "draft" ? INVESTIGATE_REQUEST : "",
        conversation: (
          <AppPreviewTurn
            request={INVESTIGATE_REQUEST}
            work={INVESTIGATE_WORK}
            reply={INVESTIGATE_REPLY}
            progress={scene.progress}
          />
        ),
      }}
      focus={focus}
      overlay={null}
    >
      {/* First the pointer on Investigate, highlighted, so the reader sees it is a button to
          press; at the end the panel, healthy again. */}
      <Highlighted on={healthy}>
        <AppPreviewAttentionPanel
          attention={attention}
          now={NOW}
          investigating={
            scene.chapter === 0 ? { workflow: "sync-invoices", pressed: scene.pressed } : null
          }
        />
      </Highlighted>
      <AppPreviewComingUpPanel entries={COMING_UP} now={NOW} />
    </AppPreviewShell>
  );
}

/** A failing workflow handed to the agent from the dashboard, investigated, and fixed. */
export function InvestigatePreview() {
  const copy = INVESTIGATE_COPY[useLocale()];
  return (
    <DocsPreview caption={copy.caption}>
      <AppPreviewPlayer
        gloss={false}
        playButtonWidth="square"
        label={copy.label}
        chapters={INVESTIGATE_CHAPTERS.map((chapter, index) => ({
          ...chapter,
          title: copy.chapters[index],
        }))}
        sceneAt={investigateSceneAt}
        sameScene={sameInvestigateScene}
        render={(scene) => <InvestigateScreen scene={scene} />}
      />
    </DocsPreview>
  );
}

// The Scopes page's examples: the app's scope and project menus, as they list made-up people's
// workspaces. A person's first organization carries the app's primary color; every other
// workspace has its own hue.

type PreviewOrganization = { name: string; slug: string; first: boolean };

function previewOrganization(name: string, first: boolean): PreviewOrganization {
  return { name, slug: name.toLowerCase().replaceAll(" ", "-"), first };
}

function organizationTile(organization: PreviewOrganization): SelectorMenuTile {
  return {
    mark: { kind: "letter", letter: organization.name.charAt(0) },
    // Seeded as the app seeds it, by the scope's id, so the previews show the app's hues.
    color: organization.first
      ? { kind: "primary" }
      : { kind: "seeded", seed: `org:org-${organization.slug}` },
  };
}

/** Someone signed in to the app: their own workspace and the scope menu's groups after it. */
type PreviewPerson = {
  email: string;
  groups: readonly { label: string; organizations: readonly PreviewOrganization[] }[];
  /** The organizations whose members' workspaces they open. */
  administers: readonly PreviewOrganization[];
};

// A still's menu does nothing when chosen; it only shows what the app's would.
const PREVIEW_SIGN_OUT = { onClick: () => undefined, signingOut: false, error: null };
const PREVIEW_PATHNAME = "/backoffice/dashboard";

function previewScopeMenuGroups(
  person: PreviewPerson,
  current: PreviewOrganization,
): ScopeMenuItemsGroup[] {
  const option = (organization: PreviewOrganization) => ({
    key: organization.slug,
    to: PREVIEW_PATHNAME,
    tile: organizationTile(organization),
    label: organization.name,
    description: null,
    current: organization === current,
    warm: null,
  });
  return [
    {
      key: "personal",
      label: "Personal",
      options: [
        {
          key: "personal",
          to: PREVIEW_PATHNAME,
          tile: {
            mark: { kind: "icon", icon: "user" },
            color: { kind: "seeded", seed: `user:user-${person.email}` },
          },
          label: person.email,
          description: null,
          current: false,
          warm: null,
        },
      ],
      more: null,
    },
    ...person.groups.map((group) => ({
      key: group.label,
      label: group.label,
      options: group.organizations.map(option),
      more: null,
    })),
    {
      key: "member-workspaces",
      label: "Member workspaces",
      options: person.administers.map((organization) => ({
        key: organization.slug,
        to: PREVIEW_PATHNAME,
        tile: {
          mark: { kind: "icon", icon: "users" },
          color: organizationTile(organization).color,
        },
        label: `${organization.name} members`,
        description: "Open a member's personal workspace",
        current: false,
        warm: null,
      })),
      more: null,
    },
  ];
}

/** The top bar in `organization`, or in its `project`, its menus listing what `person` sees there. */
function previewTopBar(
  person: PreviewPerson,
  organization: PreviewOrganization,
  project: string | null,
  projects: readonly string[],
  open: AppPreviewTopBar["open"],
): AppPreviewTopBar {
  return {
    scope: {
      label: "Organization",
      value: organization.name,
      tile: organizationTile(organization),
      menu: (
        <ScopeMenuItems
          groups={previewScopeMenuGroups(person, organization)}
          signOut={PREVIEW_SIGN_OUT}
        />
      ),
    },
    project: {
      value: project,
      menu: (
        <ProjectMenuItems
          switches={[
            ...(project === null
              ? []
              : [
                  {
                    key: "no-project",
                    to: PREVIEW_PATHNAME,
                    label: "No project",
                    description: "Return to the organization scope",
                    current: false,
                  },
                ]),
            ...projects.map((slug) => ({
              key: slug,
              to: PREVIEW_PATHNAME,
              label: slug,
              description: "Project scope",
              current: slug === project,
            })),
          ]}
          create={{ to: PREVIEW_PATHNAME, label: "New project" }}
          loading={false}
          error={null}
        />
      ),
    },
    open,
  };
}

// Noor is an admin of Acme, their first organization, and a member of Lumen Labs, which has
// projects.

const ACME = previewOrganization("Acme", true);
const LUMEN = previewOrganization("Lumen Labs", false);
const NOOR: PreviewPerson = {
  email: "noor@acme.com",
  groups: [{ label: "Organizations", organizations: [ACME, LUMEN] }],
  administers: [ACME],
};
const LUMEN_PROJECTS = ["Website", "Wholesale"];

const LUMEN_ACTIVITY: readonly AppPreviewActivity[] = [
  {
    id: "restock",
    title: "restock-alert",
    trigger: "Shopify · Inventory low · Linen tote",
    icon: "share-2",
    outcome: { kind: "settled", duration: "3.1s" },
    occurredAt: before(25 * MINUTE),
  },
  {
    id: "wholesale-order",
    title: "wholesale-order",
    trigger: "Email · Order from Harbor & Co",
    icon: "share-2",
    outcome: { kind: "settled", duration: "21.4s" },
    occurredAt: before(3 * HOUR),
  },
];

const WEBSITE_ACTIVITY: readonly AppPreviewActivity[] = [
  {
    id: "contact-form",
    title: "answer-contact-form",
    trigger: "Website · Contact form sent",
    icon: "share-2",
    outcome: { kind: "settled", duration: "9.6s" },
    occurredAt: before(40 * MINUTE),
  },
  {
    id: "weekly-post",
    title: "publish-weekly-post",
    trigger: "On schedule · Weekly post",
    icon: "share-2",
    outcome: { kind: "settled", duration: "14.2s" },
    occurredAt: before(2 * HOUR),
  },
];

// When, in each chapter, the menu opens, the pointer arrives on the option, presses it, and the
// menu closes on the chosen scope.
const MENU_OPENS = 700;
const POINTER_ARRIVES = 1700;
const POINTER_PRESSES = 3200;
const CHOSEN = 3700;

const SWITCH_CHAPTERS = [
  { icon: "layers", durationMs: 5500 },
  { icon: "folder", durationMs: 5500 },
] as const;

type SwitchScene = {
  organization: "acme" | "lumen";
  project: string | null;
  open: AppPreviewTopBar["open"];
};

/** In the first chapter Noor switches from Acme to Lumen Labs; in the second, to its Website. */
function switchSceneAt(chapter: number, elapsed: number): SwitchScene {
  const choosingScope = chapter === 0;
  if (elapsed >= CHOSEN) {
    return { organization: "lumen", project: choosingScope ? null : "Website", open: null };
  }
  const start = {
    organization: choosingScope ? ("acme" as const) : ("lumen" as const),
    project: null,
  };
  if (elapsed < MENU_OPENS) {
    return { ...start, open: null };
  }
  return {
    ...start,
    open: {
      menu: choosingScope ? "scope" : "project",
      pointer:
        elapsed >= POINTER_ARRIVES
          ? { label: choosingScope ? LUMEN.name : "Website", pressed: elapsed >= POINTER_PRESSES }
          : null,
    },
  };
}

function sameSwitchScene(a: SwitchScene, b: SwitchScene) {
  return (
    a.organization === b.organization &&
    a.project === b.project &&
    a.open?.menu === b.open?.menu &&
    a.open?.pointer?.label === b.open?.pointer?.label &&
    a.open?.pointer?.pressed === b.open?.pointer?.pressed
  );
}

function SwitchScreen({ scene }: { scene: SwitchScene }) {
  return (
    <AppPreviewShell
      topBar={previewTopBar(
        NOOR,
        scene.organization === "acme" ? ACME : LUMEN,
        scene.project,
        scene.organization === "lumen" ? LUMEN_PROJECTS : [],
        scene.open,
      )}
      destination="Dashboard"
      tabs={DASHBOARD_TABS}
      tabsTrailing={null}
      drawer={CLOSED_DRAWER}
      focus="none"
      overlay={null}
    >
      {scene.organization === "acme" ? (
        <>
          <AppPreviewAttentionPanel attention={ATTENTION} now={NOW} investigating={null} />
          <AppPreviewRecentActivityPanel activity={ACTIVITY} now={NOW} />
        </>
      ) : (
        <>
          <AppPreviewAttentionPanel attention={[]} now={NOW} investigating={null} />
          <AppPreviewRecentActivityPanel
            activity={scene.project ? WEBSITE_ACTIVITY : LUMEN_ACTIVITY}
            now={NOW}
          />
        </>
      )}
    </AppPreviewShell>
  );
}

const SWITCH_COPY: Record<
  Locale,
  { chapters: readonly [string, string]; label: string; caption: string }
> = {
  en: {
    chapters: ["Choose a scope", "Choose a project"],
    label:
      "On Acme's dashboard, the scope menu opens: Personal lists noor@acme.com, Organizations lists Acme and Lumen Labs, and Member workspaces leads to Acme's members. Choosing Lumen Labs shows Lumen Labs' dashboard. Then the Project menu opens on Website and Wholesale, and choosing Website shows that project's dashboard.",
    caption:
      "The scope menu switches organizations, and the Project menu beside it switches projects. You stay in the same section, here the dashboard.",
  },
  nl: {
    chapters: ["Kies een scope", "Kies een project"],
    label:
      "Op het dashboard van Acme opent het scopemenu: Personal toont noor@acme.com, Organizations toont Acme en Lumen Labs, en Member workspaces leidt naar de leden van Acme. Na het kiezen van Lumen Labs verschijnt het dashboard van Lumen Labs. Daarna opent het menu Project met Website en Wholesale, en na het kiezen van Website verschijnt het dashboard van dat project.",
    caption:
      "Het scopemenu wisselt van organisatie, en het menu Project ernaast wisselt van project. Je blijft in hetzelfde onderdeel, hier het dashboard.",
  },
};

/** Switching from one organization to another, and then into one of its projects. */
export function ScopeSwitchPreview() {
  const copy = SWITCH_COPY[useLocale()];
  return (
    <DocsPreview caption={copy.caption}>
      <AppPreviewPlayer
        gloss={false}
        playButtonWidth="square"
        label={copy.label}
        chapters={SWITCH_CHAPTERS.map((chapter, index) => ({
          ...chapter,
          title: copy.chapters[index],
        }))}
        sceneAt={switchSceneAt}
        sameScene={sameSwitchScene}
        render={(scene) => <SwitchScreen scene={scene} />}
      />
    </DocsPreview>
  );
}

// Sam is an admin of Brightside, an agency that manages Acme and Lumen Labs. Its admins act as
// admins in the organizations it manages.

// Brightside is Sam's first organization; the ones it manages are not theirs.
const BRIGHTSIDE = previewOrganization("Brightside", true);
const MANAGED_ACME = previewOrganization("Acme", false);
const SAM: PreviewPerson = {
  email: "sam@brightside.agency",
  groups: [
    { label: "Organizations", organizations: [BRIGHTSIDE] },
    { label: "Managed by Brightside", organizations: [MANAGED_ACME, LUMEN] },
  ],
  administers: [BRIGHTSIDE, MANAGED_ACME, LUMEN],
};

const MANAGED_COPY: Record<Locale, { label: string; caption: string }> = {
  en: {
    label:
      "The scope menu of an admin of Brightside, an agency. Organizations lists Brightside; Managed by Brightside lists Acme and Lumen Labs; Member workspaces leads to the members of all three.",
    caption:
      "An agency's admins reach the organizations the agency manages, and their members' workspaces, from the scope menu.",
  },
  nl: {
    label:
      "Het scopemenu van een admin van Brightside, een bureau. Organizations toont Brightside; Managed by Brightside toont Acme en Lumen Labs; Member workspaces leidt naar de leden van alle drie.",
    caption:
      "De admins van een bureau bereiken de organisaties die het bureau beheert, en de workspaces van hun leden, vanuit het scopemenu.",
  },
};

/** The scope menu of someone in an agency, open on the organizations the agency manages. */
export function ManagedScopeMenuPreview() {
  const copy = MANAGED_COPY[useLocale()];
  return (
    <DocsScreen label={copy.label} caption={copy.caption}>
      <AppPreviewShell
        topBar={previewTopBar(SAM, BRIGHTSIDE, null, [], {
          menu: "scope",
          pointer: null,
        })}
        destination="Dashboard"
        tabs={DASHBOARD_TABS}
        tabsTrailing={null}
        drawer={CLOSED_DRAWER}
        focus="none"
        overlay={null}
      >
        <AppPreviewAttentionPanel attention={[]} now={NOW} investigating={null} />
        <AppPreviewRecentActivityPanel activity={EARLIER_ACTIVITY} now={NOW} />
      </AppPreviewShell>
    </DocsScreen>
  );
}

// The Integrations page's example: Acme connects its Stripe account. Stripe signs in with a key
// rather than OAuth here, so the assistant sets it up, and the card then offers a workflow on it.

const CONFIGURED = { id: "configured", label: "Configured" };
const POPULAR = { id: "popular", label: "Popular" };
const DEVELOPER_TOOLS = { id: "developer_tools", label: "Developer Tools" };
const FINANCE = { id: "finance", label: "Finance" };
const PRODUCTIVITY = { id: "productivity", label: "Productivity" };

// A few of Acme's sources, their descriptions cut short to fit the screen's narrow cards. The
// services Leyway connects itself lead as Popular; the rest follow by category, alphabetically. The
// screen shows little of a long catalog, so Stripe's Finance comes right after Popular, and its open
// card stays in view.
const OTHER_SOURCES: readonly IntegrationCatalogItem[] = [
  {
    id: "webhook",
    label: "Inbound webhook",
    description: "Receives webhooks.",
    icon: { kind: "symbol", name: "zap" },
    categories: [POPULAR, DEVELOPER_TOOLS],
    attention: null,
    to: "#webhook",
  },
  {
    id: "mcp",
    label: "MCP server",
    description: "Remote MCP tools.",
    icon: { kind: "symbol", name: "cpu" },
    categories: [POPULAR, DEVELOPER_TOOLS],
    attention: null,
    to: "#mcp",
  },
  {
    id: "asana",
    label: "Asana",
    description: "Tasks and projects.",
    icon: { kind: "image", url: asanaUrl },
    categories: [PRODUCTIVITY],
    attention: null,
    to: "#asana",
  },
  {
    id: "notion",
    label: "Notion",
    description: "Docs and wikis.",
    icon: { kind: "image", url: notionUrl },
    categories: [PRODUCTIVITY],
    attention: null,
    to: "#notion",
  },
];

function stripeSource(connected: boolean): IntegrationCatalogItem {
  return {
    id: "stripe",
    label: "Stripe",
    description: "Payments.",
    icon: { kind: "image", url: stripeUrl },
    // Once connected, it moves up into Configured, as the app's catalog lists it.
    categories: connected ? [CONFIGURED, FINANCE] : [FINANCE],
    attention: null,
    to: "#stripe",
  };
}

const STRIPE_REQUEST =
  "Help me connect Stripe in this scope. Follow the configuring-integrations skill and choose the most appropriate way to connect it, then tell me which you chose and why.";

const STRIPE_WORK: AppPreviewAgentWork = {
  headline: "Connecting Stripe",
  steps: [
    {
      icon: "search",
      title: "Read Stripe's API docs",
      detail: "Authentication",
      durationMs: 1200,
    },
    { icon: "key", title: "Ask for a restricted key", detail: "Setup form", durationMs: 9400 },
    { icon: "link", title: "Connect api#stripe", detail: null, durationMs: 300 },
    { icon: "check", title: "Verify access", detail: "GET /v1/balance", durationMs: 500 },
  ],
};

// Create a workflow names the connection and leaves the rest to the agent, which asks first. The
// app's request goes on to the skill the agent follows; the preview shows how it starts.
const WORKFLOW_REQUEST =
  "I just connected Stripe (connection api#stripe) and want to build a workflow with it. Before building anything, ask me what it should do and how often it should run.";

const CONNECT_COPY: Record<
  Locale,
  {
    reply: ReactNode;
    workflowReply: ReactNode;
    chapters: readonly [string, string, string];
    label: string;
    caption: string;
  }
> = {
  en: {
    reply: (
      <p>
        Stripe is connected through its API, at{" "}
        <code className="font-mono text-[12px]">api#stripe</code>, with the restricted key you
        created. I chose the API because your workflows can call it directly.
      </p>
    ),
    workflowReply: (
      <p>
        Happy to. What should it do with Stripe, for example remind customers about unpaid invoices?
        Stripe can't tell me about new activity, so it runs on a schedule: I'd suggest every weekday
        at 9:00, Amsterdam time.
      </p>
    ),
    chapters: ["Choose a source", "The assistant connects it", "Create a workflow"],
    label:
      "On Acme's Integrations page, Stripe's card opens and offers Connect. The assistant opens beside the page, reads Stripe's API docs, asks for a restricted key, connects Stripe through its API, and verifies access. Stripe then moves to Configured, where its card lists the API connection and offers Create a workflow. Choosing it asks the assistant for a workflow on Stripe, and the assistant asks what it should do and suggests a schedule.",
    caption:
      "Connect hands the setup to the assistant, which asks only for what you have. Once connected, the card offers a workflow.",
  },
  nl: {
    reply: (
      <p>
        Stripe is gekoppeld via de API, op <code className="font-mono text-[12px]">api#stripe</code>
        , met de beperkte sleutel die je aanmaakte. Ik koos de API omdat je workflows die direct
        kunnen aanroepen.
      </p>
    ),
    workflowReply: (
      <p>
        Graag. Wat moet hij met Stripe doen, bijvoorbeeld klanten herinneren aan onbetaalde
        facturen? Stripe kan me niet laten weten dat er iets nieuws is, dus hij draait op een
        schema: ik stel elke werkdag om 9:00 voor, Amsterdamse tijd.
      </p>
    ),
    chapters: ["Kies een bron", "De assistent koppelt hem", "Maak een workflow"],
    label:
      "Op de pagina Integrations van Acme opent de kaart van Stripe en biedt Connect aan. De assistent opent naast de pagina, leest de API-documentatie van Stripe, vraagt om een beperkte sleutel, koppelt Stripe via de API en controleert de toegang. Stripe verhuist dan naar Configured, waar de kaart de API-koppeling toont en Create a workflow aanbiedt. Dat vraagt de assistent om een workflow met Stripe, en de assistent vraagt wat hij moet doen en stelt een schema voor.",
    caption:
      "Connect geeft het opzetten aan de assistent, die alleen vraagt wat jij hebt. Eenmaal gekoppeld biedt de kaart een workflow aan.",
  },
};

const CONNECT_CHAPTERS = [
  { icon: "grid", durationMs: 5000 },
  { icon: "message-square", durationMs: 8000 },
  { icon: "share-2", durationMs: 8000 },
] as const;

// In the first chapter, when Stripe's card opens, the pointer arrives on Connect, and presses it.
// In the second, when each of the agent's steps starts, and when it replies. In the third, when the
// pointer arrives on Create a workflow, presses it, the request shows in the drawer, and the agent
// answers.
const CARD_OPENS = 1000;
const CONNECT_POINTER = 2200;
const CONNECT_PRESSED = 3800;
const CONNECT_STEP_STARTS = [600, 1800, 3600, 4400];
const CONNECT_REPLIED = 5200;
const WORKFLOW_POINTER = 1000;
const WORKFLOW_PRESSED = 2600;
const WORKFLOW_ASKED = 3000;
const WORKFLOW_ANSWERED = 4600;

type ConnectScene = {
  chapter: number;
  /** Whether Stripe's card is open, which the first chapter starts without. */
  open: boolean;
  /** Whether Stripe is connected, and its card lists the connection. */
  connected: boolean;
  /** Where the pointer rests, on the open card's button, and whether it presses it. */
  pointer: { pressed: boolean } | null;
  progress: AppPreviewTurnProgress;
  /** How far Create a workflow's request has come, after the connecting turn. */
  workflow: "unsent" | "sent" | "answered";
};

function connectSceneAt(chapter: number, elapsed: number): ConnectScene {
  switch (chapter) {
    case 0:
      return {
        chapter,
        open: elapsed >= CARD_OPENS,
        connected: false,
        pointer: elapsed >= CONNECT_POINTER ? { pressed: elapsed >= CONNECT_PRESSED } : null,
        progress: { kind: "unsent" },
        workflow: "unsent",
      };
    case 1: {
      const replied = elapsed >= CONNECT_REPLIED;
      return {
        chapter,
        open: true,
        // The catalog reads the connection as soon as the agent saves it.
        connected: replied,
        pointer: null,
        progress: replied
          ? { kind: "answered" }
          : elapsed >= CONNECT_STEP_STARTS[0]
            ? { kind: "working", step: beatAt(elapsed, CONNECT_STEP_STARTS) }
            : { kind: "sent" },
        workflow: "unsent",
      };
    }
    default:
      return {
        chapter,
        open: true,
        connected: true,
        // The pointer leaves once the request is sent.
        pointer:
          elapsed >= WORKFLOW_POINTER && elapsed < WORKFLOW_ASKED
            ? { pressed: elapsed >= WORKFLOW_PRESSED }
            : null,
        progress: { kind: "answered" },
        workflow:
          elapsed >= WORKFLOW_ANSWERED ? "answered" : elapsed >= WORKFLOW_ASKED ? "sent" : "unsent",
      };
  }
}

function sameConnectScene(a: ConnectScene, b: ConnectScene) {
  return (
    a.chapter === b.chapter &&
    a.open === b.open &&
    a.connected === b.connected &&
    a.pointer?.pressed === b.pointer?.pressed &&
    a.workflow === b.workflow &&
    a.progress.kind === b.progress.kind &&
    (a.progress.kind !== "working" ||
      (b.progress.kind === "working" && a.progress.step === b.progress.step))
  );
}

/** The button the open card offers, with the pointer on it when the scene has one. */
function PointedAction({
  icon,
  pointer,
  children,
}: {
  icon: "message-square" | "share-2";
  pointer: ConnectScene["pointer"];
  children: ReactNode;
}) {
  return (
    <div className="relative">
      <ActionItem icon={icon} emphasis="primary">
        {children}
      </ActionItem>
      {pointer ? <AppPreviewPointer pressed={pointer.pressed} /> : null}
    </div>
  );
}

/** Stripe's open card, as the app's Connect page shows it before and after it is connected. */
function StripeCard({ scene }: { scene: ConnectScene }) {
  if (!scene.connected) {
    return (
      <div className="flex flex-col gap-space-100">
        <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          Needs details only you have, like a token. Your agent sets it up with you.
        </p>
        <PointedAction icon="message-square" pointer={scene.pointer}>
          Connect
        </PointedAction>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-space-200">
      <section aria-label="Connected through" className="flex flex-col gap-space-100">
        <h3 className="text-xs font-semibold text-[var(--bo-fg)]">Connected through</h3>
        <div className="flex flex-col gap-space-050">
          <h4 className="text-xs text-[var(--bo-muted)]">API</h4>
          <p className="flex min-w-0 items-baseline gap-space-100 text-xs leading-5">
            <span className="truncate font-semibold text-[var(--bo-fg)]">Stripe</span>
            <span className="truncate font-mono text-[11px] text-[var(--bo-muted)]">
              api#stripe
            </span>
          </p>
        </div>
      </section>
      <div className="flex flex-col gap-space-100">
        <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          Your agents can use Stripe now. Next, put it to work in a workflow.
        </p>
        <PointedAction icon="share-2" pointer={scene.pointer}>
          Create a workflow
        </PointedAction>
      </div>
    </div>
  );
}

function ConnectScreen({ scene }: { scene: ConnectScene }) {
  const copy = CONNECT_COPY[useLocale()];
  return (
    <AppPreviewShell
      topBar={ACME_TOP_BAR}
      destination="Integrations"
      tabs={[{ label: "Integrations", icon: null, active: true }]}
      tabsTrailing={null}
      drawer={{
        open: scene.chapter > 0,
        composer: null,
        draft: "",
        conversation: (
          <>
            <AppPreviewTurn
              request={STRIPE_REQUEST}
              work={STRIPE_WORK}
              reply={copy.reply}
              progress={scene.progress}
            />
            {scene.workflow === "unsent" ? null : (
              <ChatUserMessage time={null} attachments={null}>
                <p>{WORKFLOW_REQUEST}</p>
              </ChatUserMessage>
            )}
            {scene.workflow === "answered" ? (
              <ChatAssistantMessage
                tint={DEFAULT_ASSISTANT_TINT}
                running={false}
                author={{ name: "Assistant", time: null }}
                footer={null}
              >
                {copy.workflowReply}
              </ChatAssistantMessage>
            ) : null}
          </>
        ),
      }}
      // The drawer while the agent works on a request, the page while the card is what to look at.
      focus={
        scene.chapter === 1 || scene.workflow !== "unsent"
          ? "drawer"
          : scene.chapter === 2
            ? "app"
            : "none"
      }
      overlay={null}
    >
      <IntegrationCatalog
        empty={null}
        label="Integrations to connect"
        itemNoun={{ one: "integration", other: "integrations" }}
        searchExamples="like Gmail or Linear"
        items={[...OTHER_SOURCES, stripeSource(scene.connected)]}
        leadingCategoryIds={[CONFIGURED.id, POPULAR.id]}
        setApartCategoryId={CONFIGURED.id}
        toolbarBleed={null}
        expanded={
          scene.open
            ? {
                id: "stripe",
                content: <StripeCard scene={scene} />,
                action: scene.connected ? (
                  <IconButton label="Stripe settings">
                    <Icon name="settings" className="size-4" />
                  </IconButton>
                ) : null,
              }
            : null
        }
        // The preview opens Stripe's card as it plays, which must not scroll the docs.
        scrollsToExpanded={false}
        complete
        footer={null}
      />
    </AppPreviewShell>
  );
}

/** Acme connecting Stripe: from its card, through the assistant, to a workflow on it. */
export function IntegrationsConnectPreview() {
  const copy = CONNECT_COPY[useLocale()];
  return (
    <DocsPreview caption={copy.caption}>
      <AppPreviewPlayer
        gloss={false}
        playButtonWidth="square"
        label={copy.label}
        chapters={CONNECT_CHAPTERS.map((chapter, index) => ({
          ...chapter,
          title: copy.chapters[index],
        }))}
        sceneAt={connectSceneAt}
        sameScene={sameConnectScene}
        render={(scene) => <ConnectScreen scene={scene} />}
      />
    </DocsPreview>
  );
}
