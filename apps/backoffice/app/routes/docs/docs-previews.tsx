import {
  type AppPreviewAgentWork,
  AppPreviewTurn,
  type AppPreviewTurnProgress,
} from "@fragno-private/design-system/app-preview/app-preview-conversation";
import { AppPreviewHighlight } from "@fragno-private/design-system/app-preview/app-preview-highlight";
import {
  type AppPreviewActivity,
  type AppPreviewAttention,
  AppPreviewAttentionPanel,
  type AppPreviewComingUp,
  AppPreviewComingUpPanel,
  AppPreviewRecentActivityPanel,
} from "@fragno-private/design-system/app-preview/app-preview-pages";
import { AppPreviewPlayer } from "@fragno-private/design-system/app-preview/app-preview-player";
import {
  type AppPreviewDrawer,
  type AppPreviewFocus,
  AppPreviewShell,
  type AppPreviewTopBar,
  appPreviewOrganizationTopBar,
} from "@fragno-private/design-system/app-preview/app-preview-shell";
import { ScreenFrame } from "@fragno-private/design-system/app-preview/screen-frame";
import { IconButton } from "@fragno-private/design-system/controls/button";
import { type Locale, useLocale } from "@fragno-private/design-system/i18n/locale";
import { Icon } from "@fragno-private/design-system/icon";
import { type ReactNode, useState } from "react";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { BackofficeProjectMenuItems } from "@/components/backoffice/project-menu";
import { BackofficeScopeMenuItems, scopeMenuTrigger } from "@/components/backoffice/scope-menu";
import type {
  BackofficeMeData,
  Organization,
  OrganizationMembership,
} from "@/fragno/auth/contracts";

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
  { label: "Overview", active: true },
  { label: "Activity", active: false },
  { label: "Workflows", active: false },
  { label: "Map", active: false },
];

const CLOSED_DRAWER: AppPreviewDrawer = { open: false, draft: "", conversation: null };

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

// The Scopes page's examples: the app's own scope and project menus, drawn from made-up people.

const PREVIEW_DATE = new Date(NOW);

function previewOrganization(name: string): Organization {
  const slug = name.toLowerCase().replaceAll(" ", "-");
  return {
    id: `org-${slug}`,
    name,
    slug,
    createdBy: "preview",
    jurisdiction: null,
    createdAt: PREVIEW_DATE,
    updatedAt: PREVIEW_DATE,
  };
}

/** Someone signed in to the app, with their memberships, first organization first. */
function previewPerson(email: string, organizations: OrganizationMembership[]): BackofficeMeData {
  const id = `user-${email}`;
  return {
    user: {
      id,
      name: email,
      email,
      emailVerified: true,
      role: "user",
      banned: false,
      onboardedAt: PREVIEW_DATE,
      personalScope: { kind: "user", userId: id, jurisdiction: null },
      createdAt: PREVIEW_DATE,
      updatedAt: PREVIEW_DATE,
    },
    organizations,
    activeOrganizationId: organizations[0]?.organization.id ?? null,
    activeOrganization: organizations[0] ?? null,
  };
}

// A still's menu does nothing when chosen; it only shows what the app's would.
const PREVIEW_SIGN_OUT = { onClick: () => undefined, signingOut: false, error: null };
const PREVIEW_PATHNAME = "/backoffice/dashboard";

/** The top bar in `scope`, its menus listing what `person` sees there. */
function previewTopBar(
  person: BackofficeMeData,
  scope: BackofficeResolvedScope<Organization>,
  projects: readonly string[],
  open: AppPreviewTopBar["open"],
): AppPreviewTopBar {
  const owner = scope.kind === "project" ? scope.owner : scope;
  const currentProject =
    scope.kind === "project" ? { slug: scope.project.slug, label: scope.project.slug } : null;
  return {
    scope: {
      ...scopeMenuTrigger(scope, person, null),
      menu: (
        <BackofficeScopeMenuItems
          me={person}
          administeredMember={null}
          currentScope={scope}
          pathname={PREVIEW_PATHNAME}
          signOut={PREVIEW_SIGN_OUT}
        />
      ),
    },
    project: {
      value: currentProject?.label ?? null,
      menu:
        owner.kind === "org" ? (
          <BackofficeProjectMenuItems
            pathname={PREVIEW_PATHNAME}
            owner={{ kind: "org", orgSlug: owner.organization.slug }}
            currentProject={currentProject}
            projects={projects.map((project) => ({ slug: project, label: project }))}
            projectsError={null}
            projectsLoading={false}
          />
        ) : null,
    },
    open,
  };
}

// Noor is an admin of Acme, their first organization, and a member of Lumen Labs, which has
// projects.

const ACME = previewOrganization("Acme");
const LUMEN = previewOrganization("Lumen Labs");
const NOOR = previewPerson("noor@acme.com", [
  { organization: ACME, roles: ["admin"], through: { kind: "membership" } },
  { organization: LUMEN, roles: ["member"], through: { kind: "membership" } },
]);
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

function switchScope(scene: SwitchScene): BackofficeResolvedScope<Organization> {
  const organization = {
    kind: "org" as const,
    organization: scene.organization === "acme" ? ACME : LUMEN,
  };
  return scene.project === null
    ? organization
    : {
        kind: "project",
        owner: organization,
        project: { id: `project-${scene.project}`, slug: scene.project },
      };
}

function SwitchScreen({ scene }: { scene: SwitchScene }) {
  return (
    <AppPreviewShell
      topBar={previewTopBar(
        NOOR,
        switchScope(scene),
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

const BRIGHTSIDE = previewOrganization("Brightside");
const MANAGED_BY_BRIGHTSIDE = {
  kind: "managing-organization" as const,
  organization: { id: BRIGHTSIDE.id, name: BRIGHTSIDE.name, slug: BRIGHTSIDE.slug },
};
const SAM = previewPerson("sam@brightside.agency", [
  { organization: BRIGHTSIDE, roles: ["admin"], through: { kind: "membership" } },
  { organization: ACME, roles: ["admin"], through: MANAGED_BY_BRIGHTSIDE },
  { organization: LUMEN, roles: ["admin"], through: MANAGED_BY_BRIGHTSIDE },
]);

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
        topBar={previewTopBar(SAM, { kind: "org", organization: BRIGHTSIDE }, [], {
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
