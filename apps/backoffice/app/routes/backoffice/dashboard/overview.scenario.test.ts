import { afterAll, assert, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";

import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";
import {
  pageDataPath,
  pageValuePath,
  type PageDefinition,
} from "@fragno-private/backoffice-ui/pages/definition";
import { pageRows, pageValue, type PageData } from "@fragno-private/backoffice-ui/pages/rows";
import { BackofficeUiStoreRenderer } from "@fragno-private/backoffice-ui/renderer";
import type {
  AutomationAuthorityMode,
  AutomationGrantedConnection,
  AutomationRouteCreateInput,
  AutomationRouteGrant,
} from "@leyway/api/v0/automation";
import type { AutomationEvent } from "@leyway/api/v0/events";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { layoutUniverse } from "@leyway/design-system/orchestration/orchestration-universe-model";
import Database from "better-sqlite3";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { createStateStore } from "@json-render/react";

import { loadPage } from "@/artifacts/pages/build.server";
import { checkPageSource } from "@/artifacts/pages/page-source.test-support";
import {
  createBackofficeSystemExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { createNodeBackofficeDurableHooks } from "@/backoffice-runtime/node/node-durable-hooks";
import { GENERAL_SKILL_CONTENT } from "@/files/content/skills";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import {
  queryAutomationReplica,
  readAutomationPageQuery,
  readAutomationReplica,
} from "@/fragno/automation/lofi/testing";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { currentWorkflowWaits } from "@/fragno/automation/workflow-waits";
import { piAgentActor } from "@/fragno/pi/agent/pi-agent-actor";

import { ApiObject } from "../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../workers/app-installations-object";
import { AppsObject } from "../../../../workers/apps-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { BillingObject } from "../../../../workers/billing-object";
import { CodemodeObject } from "../../../../workers/codemode-object";
import { GitHubObject } from "../../../../workers/github-object";
import { GitHubWebhookRouterObject } from "../../../../workers/github-webhook-router-object";
import { McpObject } from "../../../../workers/mcp-object";
import { OtpObject } from "../../../../workers/otp-object";
import { ProjectConnectorObject } from "../../../../workers/project-connector-object";
import { ResendObject } from "../../../../workers/resend-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";
import { piAgentListings, piAgentQueueStatus } from "../agents/agent-activity";
import type { AutomationWorkflowRun } from "../automations/script-view/workflow-run-presentation";
import { projectEventTraceList, type EventTraceSummary } from "./event-traces";
import { orchestrationInletDetail, projectOrchestrationGraph } from "./orchestration-graph";
import { projectOrchestrationUniverse } from "./orchestration-universe";
import {
  agentInteractionsSince,
  dashboardBucketStarts,
  dashboardInteractionsOf,
  projectBackofficeDashboard,
  type DashboardInteractionsOf,
} from "./overview";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  GITHUB: (input) => new GitHubObject(input),
  GITHUB_WEBHOOK_ROUTER: (input) => new GitHubWebhookRouterObject(input),
  MCP: (input) => new McpObject(input),
  OTP: (input) => new OtpObject(input),
  PROJECT_CONNECTOR: (input) => new ProjectConnectorObject(input),
  RESEND: (input) => new ResendObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

// Building the home page runs its source, which needs a compiler that bundles saved modules.
let codemodeServer: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  codemodeServer = await createCodemodeTestServer();
});
afterAll(async () => {
  await codemodeServer?.close();
});

const orgId = "org-1";
const scope = { kind: "org" as const, orgId, jurisdiction: null };
const DAY_MS = 24 * 60 * 60 * 1000;
const SCHEDULED_AT = "2030-01-01T00:00:00.000Z";

const workflows = {
  "automations/ship-order.workflow.js": `export default defineWorkflow({ name: "ship-order" }, async (event, step) => {
  await step.do("ship", async () => "shipped");
  return "shipped";
});`,
  "automations/charge-card.workflow.js": `export default defineWorkflow({ name: "charge-card" }, async (event, step) => {
  await step.do("charge", { retries: { limit: 0, delay: 0 } }, async () => {
    throw new Error("card declined");
  });
});`,
  "automations/approve-refund.workflow.js": `export default defineWorkflow({ name: "approve-refund" }, async (event, step) => {
  await step.do("ask for approval", async () => ({
    $ui: {
      version: 1,
      state: {},
      spec: {
        root: "question",
        elements: { question: { type: "Text", props: { text: "Approve the refund?" }, children: [] } },
      },
    },
  }));
  await step.waitForEvent("approval", { type: "refund-approved", timeout: "7 days" });
});`,
  "automations/sync-ledger.workflow.js": `export default defineWorkflow({ name: "sync-ledger" }, async (event, step) => {
  await step.do("sync", { retries: { limit: 0, delay: 0 } }, async () => {
    if (event.payload.offline) {
      throw new Error("ledger offline");
    }
  });
});`,
  "automations/await-shipment.workflow.js": `export default defineWorkflow({ name: "await-shipment" }, async (event, step) => {
  await step.waitForEvent("shipment", { type: "shipped", timeout: "7 days" });
});`,
};

/** Asks six questions in one go, then waits for the answers to the last. */
const SURVEY_WORKFLOW = `export default defineWorkflow({ name: "survey" }, async (event, step) => {
  for (const question of [1, 2, 3, 4, 5, 6]) {
    await step.do(\`question \${question}\`, async () => ({
      $ui: {
        version: 1,
        state: {},
        spec: {
          root: "question",
          elements: { question: { type: "Text", props: { text: \`Question \${question}\` }, children: [] } },
        },
      },
    }));
  }
  await step.waitForEvent("answers", { type: "survey-answered", timeout: "7 days" });
});`;

/** Events carry the time they happened, so the scenario stamps them against its own clock. */
function event(
  id: string,
  source: string,
  eventType: string,
  occurredAt: number,
  { payload, subject }: Pick<AutomationEvent, "payload" | "subject"> = {
    payload: { id },
    subject: { scope: { kind: "org", orgId, jurisdiction: null } },
  },
): AutomationEvent {
  return {
    id,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope,
    source,
    eventType,
    occurredAt: new Date(occurredAt).toISOString(),
    sequence: null,
    payload,
    actors: createBackofficeSystemExecution(scope).actors,
    subject,
    causation: { kind: "origin" },
  };
}

/** Acting as an agent's turn does, which lets the runs it starts reply to the agent. */
function agentExecution(agentName: string): BackofficeExecutionContext {
  const execution = createBackofficeSystemExecution(scope);
  const { actors } = execution;
  return {
    ...execution,
    actors: { ...actors, delegation: [...actors.delegation, piAgentActor(scope, agentName)] },
  };
}

function connectionEvent(
  id: string,
  state: "ready" | "unavailable",
  connectionId: string,
  at: number,
  name = connectionId,
) {
  const service = connectionId.split("#", 1)[0];
  return event(id, "integrations", `connection.${state}`, at, {
    payload: { connectionId, service, name, authMethod: null },
    subject: { scope, service, connectionId },
  });
}

type PiEventType =
  | "turn.completed"
  | "turn.aborted"
  | "agent.created"
  | "agent.updated"
  | "agent.deleted"
  | "agent.stopped";

/** Each `pi` event with the smallest payload its catalog entry accepts. */
function piEvent(
  id: string,
  eventType: PiEventType,
  agentName: string,
  at: number,
  description = "Reviews changes.",
) {
  const definition = {
    agentName,
    description,
    model: null,
    thinkingLevel: "low",
    permissions: [],
    instructions: "Review carefully.",
    skills: [],
    disabledSkills: [],
    category: null,
  };
  // The queue each turn's settling left, below the revisions of the queue events that follow.
  const queue = { revision: 0, running: 0, queued: 0, steering: 0 };
  const payloads: Record<PiEventType, Record<string, unknown>> = {
    "turn.completed": { agentName, queue, answerEntryId: 1 },
    "turn.aborted": { agentName, queue },
    "agent.created": { agentName, definition },
    "agent.updated": { agentName, definition },
    "agent.deleted": { agentName, definition },
    "agent.stopped": { agentName },
  };
  const isTurn = eventType.startsWith("turn.");
  return event(id, "pi", eventType, at, {
    payload: payloads[eventType],
    subject: {
      scope: { kind: "org", orgId, jurisdiction: null },
      agentName,
      ...(isTurn ? { requestId: id } : {}),
    },
  });
}

/** A turn or queue event about one request, whose ID differs from the request's. */
function requestEvent(
  id: string,
  eventType: "turn.started" | "queue.added" | "queue.dispatched",
  requestId: string,
  at: number,
  payload: Record<string, unknown>,
) {
  return event(id, "pi", eventType, at, {
    payload: { agentName: "assistant", ...payload },
    subject: {
      scope: { kind: "org", orgId, jurisdiction: null },
      agentName: "assistant",
      requestId,
    },
  });
}

const HOME_PAGE_PATH = "/workspace/home.page.js";
const HOME_PAGE_SOURCE = String(
  GENERAL_SKILL_CONTENT["skills/building-pages/examples/home.page.js"],
);

type SpecElement = {
  type: string;
  props: Record<string, unknown>;
  children?: string[];
  repeat?: { statePath: unknown };
};

/**
 * The rows of each section's top-level lists and charts, by section label, in layout order;
 * lists nested in a row read that row's fields.
 */
function sectionQueries({ spec, queries }: PageDefinition): Record<string, string[]> {
  const elements = spec.elements as Record<string, SpecElement>;
  const queryAt = (path: unknown) =>
    Object.keys(queries).find((name) => pageDataPath(name) === path);
  const sections: Record<string, string[]> = {};
  const visit = (id: string, section: string) => {
    const element = elements[id];
    const label =
      element.type === "Panel" || element.type === "PanelTable"
        ? String(element.props.title)
        : section;
    const rows = element.props.rows as { $state?: unknown } | undefined;
    const query = queryAt(element.repeat?.statePath) ?? queryAt(rows?.$state);
    if (query !== undefined) {
      (sections[label] ??= []).push(query);
      return;
    }
    for (const child of element.children ?? []) {
      visit(child, label);
    }
  };
  visit(spec.root, "");
  return sections;
}

type HomePageRows = {
  "Needs attention": [
    { workflow: string; step: string; instanceId: string }[],
    { workflow: string; errored: number; error: string }[],
    { id: string }[],
  ];
  "Coming up": [
    { name: string; at: string }[],
    { workflow: string; runs: number; waits: { eventType: string }[] }[],
  ];
  Agents: [
    {
      agentName: string;
      description: string;
      latestKind: string | null;
      queue: string;
      hourly: { turns: number }[];
    }[],
  ];
};

/** Saves the example home page and builds it as its route does. */
async function buildHomePage(ctx: BackofficeScenarioContext): Promise<PageDefinition> {
  assert.deepEqual(checkPageSource(HOME_PAGE_PATH, HOME_PAGE_SOURCE), []);
  await ctx.runCodemode({
    scope,
    code: `async () => await state.writeFile({ path: ${JSON.stringify(HOME_PAGE_PATH)}, content: ${JSON.stringify(HOME_PAGE_SOURCE)} })`,
  });
  const { page: loaded } = await loadPage({
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution: createBackofficeSystemExecution(scope),
    sourcePath: HOME_PAGE_PATH,
  });
  assert(loaded.kind === "ready", JSON.stringify(loaded));
  return loaded.definition;
}

/**
 * Renders the home page and reads each section the way readDashboard reads the dashboard, so the
 * two compare where the page covers the dashboard.
 */
async function readHomePage(ctx: BackofficeScenarioContext, definition: PageDefinition) {
  const handle = ctx.lofi.automations.forOrg(orgId);
  await handle.drain();
  const now = ctx.runtime.now();
  const store = createStateStore({});
  const data: Record<string, PageData[]> = {};
  for (const [name, query] of Object.entries(definition.queries)) {
    data[name] = pageRows(query, await readAutomationPageQuery(handle.replica, query, now));
    store.set(pageDataPath(name), data[name]);
    for (const [valueName, value] of Object.entries(definition.values)) {
      if (value.query === name) {
        store.set(pageValuePath(valueName), pageValue(value, data[name]));
      }
    }
  }
  const markup = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(BackofficeUiStoreRenderer, {
        spec: definition.spec,
        store,
        now,
        links: () => "/",
        // The widgets are the dashboard's own components, so markers show where the page puts them.
        widgets: {
          orchestration: () => createElement("i", { "data-widget": "orchestration" }),
          workflowResponse: ({ instanceId }) => createElement("i", { "data-respond": instanceId }),
        },
      }),
    ),
  );
  assert.notInclude(markup, "cannot show its data");

  // The page's queries declare these columns, which pageRows decodes.
  const sections = Object.fromEntries(
    Object.entries(sectionQueries(definition)).map(([label, queries]) => [
      label,
      queries.map((query) => data[query]),
    ]),
  ) as unknown as HomePageRows;
  const [awaitingInput, failing, unavailable] = sections["Needs attention"];
  const [schedules, waiting] = sections["Coming up"];
  const responses = new Set([...markup.matchAll(/data-respond="([^"]+)"/g)].map(([, id]) => id));
  return {
    attention: [
      ...awaitingInput.map(
        ({ workflow, step, instanceId }) =>
          `input: ${workflow} (${step})${responses.has(instanceId) ? "" : " without a form"}`,
      ),
      ...failing.map(
        ({ workflow, errored, error }) => `failing: ${workflow} ×${errored} (${error})`,
      ),
      ...unavailable.map(({ id }) => `unavailable: ${id}`),
    ],
    agents: sections.Agents[0].map(({ agentName, description, latestKind, queue, hourly }) => {
      const turns = hourly.reduce((total, hour) => total + hour.turns, 0);
      const recorded =
        latestKind === null
          ? "no activity"
          : `${latestKind}, ${turns} turns in ${hourly.length} hours`;
      return `${agentName} (${description.slice(0, 20)}): ${recorded}${queue ? `; ${queue}` : ""}`;
    }),
    // The page shows cron expressions as they are, so only when each schedule fires compares.
    schedules: schedules.map(({ name, at }) => `${name} at ${at}`),
    waiting: waiting.map(
      ({ workflow, runs, waits }) =>
        `${workflow}: ${runs} for ${waits.map(({ eventType }) => eventType).join(", ")}`,
    ),
  };
}

/**
 * The example home page shows what the overview shows, except what automations did lately, which
 * the Activity tab projects from traces, and the runs per day and hour and the integrations, which
 * only the dashboard counts. Its response forms are the dashboard's own, so the page only has to place them. Building the page records Codemode events, so both read the scope after
 * the build.
 */
async function assertHomePageMatchesDashboard(ctx: BackofficeScenarioContext) {
  const definition = await buildHomePage(ctx);
  const {
    conversations: _conversations,
    activity: _activity,
    interactions: _interactions,
    integrations: _integrations,
    finishedRuns: _finishedRuns,
    runHours: _runHours,
    runDays: _runDays,
    schedules,
    ...dashboard
  } = await readDashboard(ctx);
  assert.deepEqual(await readHomePage(ctx, definition), {
    ...dashboard,
    schedules: schedules.map((schedule) => schedule.replace(/^(.*): .* at /, "$1 at ")),
  });
}

function sum(
  buckets: readonly { succeeded: number; failed: number }[],
  outcome: "succeeded" | "failed",
): number {
  return buckets.reduce((total, bucket) => total + bucket[outcome], 0);
}

/** The interactions the overview counts from the scope's replica, as `of` has them counted. */
async function readInteractions(ctx: BackofficeScenarioContext, of: DashboardInteractionsOf) {
  const replica = ctx.lofi.automations.forOrg(orgId);
  await replica.drain();
  const now = ctx.runtime.now();
  const overview = await readAutomationReplica(replica.replica, "dashboardOverview", {
    since: dashboardBucketStarts(now)[0] ?? now,
    interactionsSince: agentInteractionsSince(now),
  });
  return projectBackofficeDashboard({ now, ...overview, interactionsOf: of }).interactions;
}

/**
 * Reads the overview the way the page does, from the scope's Automations replica, and the Activity
 * tab's list of what each origin set in motion.
 */
async function readDashboard(ctx: BackofficeScenarioContext) {
  const replica = ctx.lofi.automations.forOrg(orgId);
  await replica.drain();
  const now = ctx.runtime.now();
  const since = dashboardBucketStarts(now)[0] ?? now;
  const [overview, traces] = await Promise.all([
    readAutomationReplica(replica.replica, "dashboardOverview", {
      since,
      interactionsSince: agentInteractionsSince(now),
    }),
    readAutomationReplica(replica.replica, "eventTraceSummaries", {
      limit: 100,
      origins: "all",
      workflowScript: null,
    }),
  ]);
  const { agents, agentTurns } = overview;
  const dashboard = projectBackofficeDashboard({
    now,
    ...overview,
    interactionsOf: dashboardInteractionsOf(scope),
  });

  return {
    attention: dashboard.attention.map((item) => {
      switch (item.kind) {
        case "awaiting-input":
          return `input: ${item.workflow} (${item.generatedUi.step.name})`;
        case "failing-workflow":
          return `failing: ${item.workflow} ×${item.erroredRuns} (${item.error})`;
        case "connection-unavailable":
          return `unavailable: ${item.connection.connectionId}`;
      }
      throw new Error("Unsupported dashboard attention item.");
    }),
    // The conversation each run waiting for input leads to.
    conversations: dashboard.attention.flatMap((item) =>
      item.kind === "awaiting-input"
        ? [`${item.workflow}: ${item.run.codemode?.agentName ?? "no conversation"}`]
        : [],
    ),
    agents: piAgentListings(agents, agentTurns, dashboard.bucketStarts).map((agent) => {
      const turns = agent.turnsPerBucket.reduce((total, count) => total + count, 0);
      const recorded =
        agent.latestKind === null
          ? "no activity"
          : `${agent.latestKind}, ${turns} turns in ${agent.turnsPerBucket.filter((count) => count > 0).length} hours`;
      const queue = piAgentQueueStatus(agent);
      return `${agent.agentName} (${agent.definition.description.slice(0, 20)}): ${recorded}${queue ? `; ${queue.label}` : ""}`;
    }),
    // Only the days runs finished on, by how many days ago, so a run reads the same whatever the
    // test's time zone.
    // Runs a minute apart on the real clock may straddle midnight or an hour, so scenarios that
    // run on it read the total over the days rather than which bucket each landed in.
    interactions: `${dashboard.interactions.thisWeek} this week, ${dashboard.interactions.lastWeek} the week before`,
    integrations: `${dashboard.integrations.total} connected, ${dashboard.integrations.ready} ready, ${dashboard.integrations.connectedThisWeek} new this week`,
    finishedRuns: `${sum(dashboard.runDays, "succeeded")} succeeded, ${sum(dashboard.runDays, "failed")} failed`,
    // Today's hours that runs finished in, by how many hours before the current one.
    runHours: dashboard.runHours.flatMap(({ succeeded, failed }, index, hours) => {
      const current = hours.map((hour) => hour.start <= now).lastIndexOf(true);
      return succeeded + failed === 0
        ? []
        : [`${current - index} hours ago: ${succeeded} succeeded, ${failed} failed`];
    }),
    runDays: dashboard.runDays.flatMap(({ succeeded, failed }, index, days) =>
      succeeded + failed === 0
        ? []
        : [`${days.length - 1 - index} days ago: ${succeeded} succeeded, ${failed} failed`],
    ),
    schedules: dashboard.schedules.map(
      ({ name, cadence, at }) => `${name}: ${cadence} at ${at.toISOString()}`,
    ),
    waiting: dashboard.waiting.map(
      ({ workflow, runCount, waitingFor }) =>
        `${workflow}: ${runCount} for ${waitingFor.join(", ")}`,
    ),
    activity: [
      ...describeActivity(traces.filter((trace) => trace.outcome.kind !== "unhandled")),
      `${traces.filter((trace) => trace.outcome.kind === "unhandled").length} nothing acted on`,
    ],
  };
}

function describeActivity(traces: EventTraceSummary[]): string[] {
  return projectEventTraceList(traces).map((entry) => {
    const [newest, ...older] = entry.kind === "trace" ? [entry.trace] : entry.traces;
    const effects = newest.effects.map(({ kind, label }) => `${kind} ${label}`).join(", ");
    const repeats = older.length === 0 ? "" : ` ×${older.length + 1}`;
    const { trigger } = newest;
    const origin =
      trigger.kind === "event"
        ? `${trigger.source} ${trigger.headline ?? trigger.eventType}`
        : "expired event";
    return `${effects}${repeats} ← ${origin}: ${newest.outcome.kind}`;
  });
}

/** When a schedule that fires daily at 07:00 UTC fires next after `now`. */
function nextMorning(now: number): string {
  const morning = new Date(now);
  morning.setUTCHours(7, 0, 0, 0);
  if (morning.getTime() <= now) {
    morning.setUTCDate(morning.getUTCDate() + 1);
  }
  return morning.toISOString();
}

/** A scope's orchestration graph as the Map reads it from the scope's replica, and its inputs. */
async function readScopeGraph(
  ctx: BackofficeScenarioContext,
  graphScope: BackofficeContextScope,
  scopeLabel: string,
) {
  const replica = ctx.lofi.automations.forScope(graphScope);
  await replica.drain();
  const now = ctx.runtime.now();
  const since = dashboardBucketStarts(now)[0] ?? now;
  const [inputs, { activeWorkflows }] = await Promise.all([
    readAutomationReplica(replica.replica, "orchestrationGraphInputs", {
      since,
      ownerScope: graphScope,
    }),
    readAutomationReplica(replica.replica, "orchestrationRecords", undefined),
  ]);
  // Catalogs are left out so the graph holds only what this scope's data puts there.
  const graph = projectOrchestrationGraph({
    scopeLabel,
    sources: [],
    eventDefinitions: [],
    activeWorkflows,
    ...inputs,
  });
  return { graph, inputs, since, replica: replica.replica };
}

/** The Map's orchestration graph, as its tab reads it from the replica. */
async function readMap(ctx: BackofficeScenarioContext) {
  const {
    graph,
    inputs: { forwardAccepts, recentForwards },
  } = await readScopeGraph(ctx, scope, "Ada Labs");
  return {
    routes: graph.routes.map(
      ({ eventId, priority, label, action }) =>
        `${eventId} → P${priority} ${label} → ${action.kind === "reclassify_event" ? action.eventId : action.targetId}`,
    ),
    targets: graph.targets.map(({ label, activeCount }) => `${label}: ${activeCount} running`),
    recent: graph.events
      .filter(({ recentCount }) => recentCount > 0)
      .map(({ id, recentCount }) => `${id} ×${recentCount}`)
      .sort(),
    // Each inlet with what the inspector lists as forwarded through it.
    inlets: graph.inlets.map(({ id, label, senders, status, eventIds, recentCount }) => ({
      inlet: `${label} (${senders.label}, ${status}) → ${eventIds?.join(", ") ?? "unnamed events"} ×${recentCount}`,
      forwarded: orchestrationInletDetail(id, { forwardAccepts, recentForwards }).forwards.map(
        ({ source, eventType, from }) => `${source}.${eventType} by ${from.routeName}`,
      ),
    })),
  };
}

/**
 * The organization's universe, as the person `viewer` sees it on its Map: a planet per scope, with
 * the routes on it, and the forwards between planets. Projects' planets are drawn from the wiring
 * they told the organization, from its replica alone; the person's own is read from its replica if
 * `read`.
 */
async function readUniverse(
  ctx: BackofficeScenarioContext,
  {
    projects,
    viewer,
    read,
  }: {
    projects: readonly { projectId: string; label: string }[];
    viewer: { scope: BackofficeContextScope; label: string };
    read: boolean;
  },
) {
  const readScope = async (scopeToRead: { scope: BackofficeContextScope; label: string }) => {
    if (!read) {
      return { ...scopeToRead, read: null };
    }
    const { graph, inputs, replica, since } = await readScopeGraph(
      ctx,
      scopeToRead.scope,
      scopeToRead.label,
    );
    return {
      ...scopeToRead,
      read: {
        graph,
        routes: inputs.routes,
        deliveries: await readAutomationReplica(replica, "recentForwardDeliveries", { since }),
        connections: await readAutomationReplica(replica, "integrationConnections", undefined),
      },
    };
  };
  const organization = await readScopeGraph(ctx, scope, "Ada Labs");
  const wirings = await readAutomationReplica(organization.replica, "projectWirings", undefined);
  const universe = projectOrchestrationUniverse({
    organization: {
      scope,
      graph: organization.graph,
      routes: organization.inputs.routes,
      deliveries: await readAutomationReplica(organization.replica, "recentForwardDeliveries", {
        since: organization.since,
      }),
      connections: await readAutomationReplica(
        organization.replica,
        "integrationConnections",
        undefined,
      ),
    },
    projects: projects.map(({ projectId, label }) => ({
      scope: { kind: "project", owner: scope, projectId },
      label,
      wiring: wirings.find((wiring) => wiring.projectId === projectId) ?? null,
    })),
    viewer: await readScope(viewer),
    recentForwards: organization.inputs.recentForwards,
    // Only the person looking forwards in, and they go by their own name.
    memberNames: {},
  });
  // Forwards carried at the same moment have no order between them, so each list is sorted.
  const sorted = (lines: string[]) => [...lines].sort();
  return {
    planets: universe.scopes.map(
      ({ id, graph }) =>
        `${id} ${graph.scopeLabel}: ${sorted(graph.routes.map(({ label }) => label)).join(", ") || "no routes"}`,
    ),
    forwards: sorted(
      universe.forwards.map(
        ({ routeId, fromScopeId, toScopeId }) => `${fromScopeId} → ${toScopeId} by ${routeId}`,
      ),
    ),
    // What the universe draws: one forward per pair of planets and event carried between them.
    drawn: sorted(
      layoutUniverse(universe).forwards.map(
        ({ fromScopeId, toScopeId, eventId }) =>
          `${fromScopeId} → ${toScopeId} carrying ${eventId}`,
      ),
    ),
    // The calls it draws, from workflows on planets to what they may call, which goes by its name.
    calls: sorted(
      layoutUniverse(universe).calls.map(({ scopeId, workflowId, externalId }) => {
        const external = universe.externals.find(({ id }) => id === externalId)!;
        return `${scopeId} ${workflowId} → ${externalId} "${external.label}" ${external.icon}`;
      }),
    ),
    // Workflows that act as their user, which call whatever their user may instead.
    inheriting: sorted(
      universe.inheriting.map(({ scopeId, workflowId }) => `${scopeId} ${workflowId}`),
    ),
  };
}

/** The Agents directory, one line per agent: its activity and the turns it ended per hour. */
async function readAgentDirectory(ctx: BackofficeScenarioContext): Promise<string[]> {
  const handle = ctx.lofi.automations.forOrg(orgId);
  await handle.drain();
  const bucketStarts = dashboardBucketStarts(ctx.runtime.now());
  const directory = await readAutomationReplica(handle.replica, "piAgentDirectory", {
    bucketStarts,
  });
  return directory.map(
    ({ agentName, builtIn, activity, queued, paused, turnsPerBucket }) =>
      `${agentName}${builtIn ? " (built in)" : ""}: ${activity}, ${queued} queued${paused ? ", paused" : ""}; turns ${turnsPerBucket.filter((count) => count > 0).join(" + ") || "none"}`,
  );
}

/**
 * What the views beside the dashboard read from the replica: the routes the Files explorer marks
 * workflows with, the orchestration graph's records and an event's latest occurrences, the runs
 * the run views show, and the Codemode runs an agent conversation opens.
 */
async function readReplicaReads(ctx: BackofficeScenarioContext) {
  // The scope's own catalog adds to what registered capabilities describe.
  await ctx.runtime.objects.automations.for(scope).commands.ensureEventSource({
    source: "shop",
    label: "Shop",
    description: "Orders placed in the shop.",
    category: "custom",
  });
  await ctx.runCodemode({
    scope,
    code: `async () => await events.catalogCreate(${JSON.stringify({
      source: "shop",
      eventType: "order.placed",
      label: "Order placed",
      payloadSchema: { type: "object", properties: { id: { type: "string" } } },
    })})`,
  });
  const handle = ctx.lofi.automations.forOrg(orgId);
  await handle.drain();
  const { replica } = handle;
  const runLine = (run: AutomationWorkflowRun) =>
    `${run.remoteWorkflowName ?? run.workflowName} ${run.status}: ${
      run.workflowSteps.map(({ name, status }) => `${name} ${status}`).join(", ") || "no steps"
    }; ${run.workflowEvents.length} events, ${run.workflowStepEmissions.length} emissions`;

  const records = await readAutomationReplica(replica, "orchestrationRecords", undefined);
  const activeCodemode = await readAutomationReplica(replica, "workflowRuns", {
    type: "active-codemode",
  });
  const waiting = await readAutomationReplica(replica, "workflowRuns", { type: "waiting" });
  const instanceIds = [...activeCodemode.map(({ instanceId }) => instanceId), "missing"];
  const latestEvents: Record<string, string[]> = {};
  for (const [source, eventType] of [
    ["acme", "webhook.received"],
    ["shop", "order.placed"],
    ["shop", "missing"],
  ] as const) {
    latestEvents[`${source}:${eventType}`] = (
      await readAutomationReplica(replica, "latestEventsOfType", { source, eventType, limit: 2 })
    ).map(({ id, payload }) => `${id} ${JSON.stringify(payload)}`);
  }
  return {
    routes: (await readAutomationReplica(replica, "automationRoutes", undefined)).map(
      ({ id, name, enabled, priority, trigger, action, nextOccurrenceAt }) =>
        `${priority} ${id} "${name}"${enabled ? "" : " disabled"}: ${trigger.kind} -> ${action.kind}${nextOccurrenceAt ? ` at ${nextOccurrenceAt}` : ""}`,
    ),
    eventSources: records.eventSources.map(({ id, label }) => `${id}: ${label}`).sort(),
    eventDefinitions: records.eventDefinitions
      .map(
        ({ source, eventType, label, payloadSchema }) =>
          `${source}.${eventType}: ${label}${payloadSchema ? " (schema)" : ""}`,
      )
      .sort(),
    activeWorkflows: records.activeWorkflows
      .map(({ workflowName, remoteWorkflowName }) => remoteWorkflowName ?? workflowName)
      .sort(),
    activeCodemodeRuns: activeCodemode.map(runLine),
    waitingRuns: waiting.map(runLine),
    instanceRuns: await Promise.all(
      instanceIds.map(async (instanceId) =>
        (
          await readAutomationReplica(replica, "workflowRuns", {
            type: "instance",
            workflowName: CODEMODE_WORKFLOW,
            instanceId,
          })
        ).map(runLine),
      ),
    ),
    startedCodemodeRuns: await readAutomationReplica(replica, "startedCodemodeRuns", {
      instanceIds,
    }),
    // `WorkflowRunResponse` derives a run's waits from the run, as the waits relation does.
    waits: waiting
      .flatMap((run) =>
        currentWorkflowWaits([
          {
            id: run.id,
            output: run.output,
            steps: run.workflowSteps,
            events: run.workflowEvents,
          },
        ]),
      )
      .map(
        ({ eventType, interfaceStepKey }) =>
          `${eventType}${interfaceStepKey ? ` asks at ${interfaceStepKey}` : ""}`,
      ),
    latestEvents,
  };
}

describe("dashboard", () => {
  test("separates what needs a person from how automations and events are doing", async () => {
    // The morning schedule's catch-up is stamped at its first missed 07:00. Starting at noon keeps
    // that before the Map's window, which starting between 07:00 and 08:00 would not.
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    vi.useFakeTimers({ toFake: ["Date"], now: noon, shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const start = Date.now();
    const twoDaysLater = start + 2 * DAY_MS;
    const createRun = (name: string, instanceId: string, at: number) =>
      ({
        orgId,
        instanceId,
        path: `/workspace/automations/${name}.workflow.js`,
        event: event(`trigger-${instanceId}`, "shop", "order.manual", at),
      }) as const;

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        env: { codemode: createCodemodeNodeExecutor(codemodeServer) },
        name: "a dashboard over two days of automation activity",
        files: backofficeFiles.custom({ workspace: workflows }),
        // Failing card charges are part of what the dashboard reports.
        options: { allowErroredWorkflows: true },
        setup: ({ given }) => [
          given.organization.exists({ id: orgId, name: "Ada Labs" }),
          given.router.route({
            orgId,
            id: "ship-placed-orders",
            name: "Ship placed orders",
            enabled: true,
            priority: 100,
            trigger: { kind: "event", source: "shop", eventType: "order.placed", matcher: null },
            action: {
              kind: "start_workflow",
              authority: { kind: "organization-automation", grants: [] },
              workflowScriptPath: "/workspace/automations/ship-order.workflow.js",
              instanceIdTemplate: "ship-${event.id}",
            },
          }),
          given.router.route({
            orgId,
            id: "morning-digest",
            name: "Morning digest",
            enabled: true,
            priority: 150,
            trigger: {
              kind: "schedule",
              cadence: { kind: "cron", expression: "0 7 * * *", timeZone: "UTC" },
            },
            action: {
              kind: "start_workflow",
              authority: { kind: "organization-automation", grants: [] },
              workflowScriptPath: "/workspace/automations/ship-order.workflow.js",
              instanceIdTemplate: "morning-${event.id}",
            },
          }),
          given.router.route({
            orgId,
            id: "new-year-digest",
            name: "New year digest",
            enabled: true,
            priority: 200,
            trigger: { kind: "schedule", cadence: { kind: "once", at: SCHEDULED_AT } },
            action: {
              kind: "start_workflow",
              authority: { kind: "organization-automation", grants: [] },
              workflowScriptPath: "/workspace/automations/ship-order.workflow.js",
              instanceIdTemplate: "digest-${event.id}",
            },
          }),
        ],
        steps: ({ when, then }) => [
          when.workflow.createInstance(createRun("charge-card", "charge-1", start)),
          when.automation.ingestEvent(event("hook-1", "acme", "webhook.received", start)),
          when.time.advance("2 days"),
          when.workflow.createInstance(createRun("charge-card", "charge-2", twoDaysLater)),
          when.workflow.createInstance(createRun("approve-refund", "refund-1", twoDaysLater)),
          when.workflow.createInstance(createRun("await-shipment", "shipment-1", twoDaysLater)),
          when.automation.ingestEvent(event("order-1", "shop", "order.placed", twoDaysLater)),
          when.automation.ingestEvent(event("hook-2", "acme", "webhook.received", twoDaysLater)),
          when.automation.ingestEvent(event("hook-3", "acme", "webhook.received", twoDaysLater)),
          when.automation.ingestEvent(
            connectionEvent("billing-ready", "ready", "api#billing", twoDaysLater),
          ),
          when.automation.ingestEvent(
            connectionEvent("agensi-ready", "ready", "mcp#agensi", start),
          ),
          when.automation.ingestEvent(
            connectionEvent("agensi-unavailable", "unavailable", "mcp#agensi", twoDaysLater),
          ),
          // Connected long ago, then out and back: a change while connected is no new connection.
          when.automation.ingestEvent(
            connectionEvent("crm-ready", "ready", "api#crm", start - 10 * DAY_MS),
          ),
          when.automation.ingestEvent(
            connectionEvent("crm-unavailable", "unavailable", "api#crm", start - 9 * DAY_MS),
          ),
          when.automation.ingestEvent(
            connectionEvent("crm-back", "ready", "api#crm", start - 8 * DAY_MS),
          ),
          then.assert(
            "the last day surfaces today's failure but not the older one, the open form, and the outage",
            async (ctx) => {
              assert.deepEqual(await readDashboard(ctx), {
                attention: [
                  "input: approve-refund (ask for approval)",
                  "failing: charge-card ×1 (Error: card declined)",
                  "unavailable: mcp#agensi",
                ],
                conversations: ["approve-refund: no conversation"],
                agents: ["assistant (General-purpose agen): no activity"],
                schedules: [
                  `Morning digest: Every day at 07:00 UTC at ${nextMorning(twoDaysLater)}`,
                  `New year digest: Once at ${SCHEDULED_AT}`,
                ],
                waiting: ["await-shipment: 1 for shipped"],
                // The chart keeps the older failure the attention list has let go.
                interactions: "0 this week, 0 the week before",
                integrations: "3 connected, 2 ready, 2 new this week",
                finishedRuns: "2 succeeded, 2 failed",
                runHours: ["0 hours ago: 2 succeeded, 1 failed"],
                runDays: ["2 days ago: 0 succeeded, 1 failed", "0 days ago: 2 succeeded, 1 failed"],
                // What set something in motion leads; events nothing acted on gather apart. The
                // clock jumps two days at once, so the morning schedule fires once to catch up.
                activity: [
                  "workflow ship-order ← shop order.placed: settled",
                  "workflow ship-order ← scheduler Morning digest: settled",
                  "9 nothing acted on",
                ],
              });
            },
          ),
          then.assert(
            "the Map leads both schedules and the order route to one workflow",
            async (ctx) => {
              assert.deepEqual(await readMap(ctx), {
                routes: [
                  "shop:order.placed → P100 Ship placed orders → workflow:/workspace/automations/ship-order.workflow.js",
                  "scheduler:schedule:morning-digest → P150 Morning digest → workflow:/workspace/automations/ship-order.workflow.js",
                  "scheduler:schedule:new-year-digest → P200 New year digest → workflow:/workspace/automations/ship-order.workflow.js",
                ],
                targets: ["ship-order: 0 running"],
                recent: [
                  "acme:webhook.received ×2",
                  "integrations:connection.ready ×1",
                  "integrations:connection.unavailable ×1",
                  "shop:order.placed ×1",
                ],
                inlets: [],
              });
            },
          ),
          then.assert("the example home page shows what the dashboard shows", async (ctx) => {
            await assertHomePageMatchesDashboard(ctx);
          }),
          then.assert(
            "the views beside the dashboard read the scope from the replica",
            async (ctx) => {
              const waitingRuns = [
                "await-shipment waiting: shipment waiting; 0 events, 0 emissions",
                "approve-refund waiting: ask for approval completed, approval waiting; 0 events, 0 emissions",
              ];
              assert.deepEqual(await readReplicaReads(ctx), {
                routes: [
                  '100 ship-placed-orders "Ship placed orders": event -> start_workflow',
                  `150 morning-digest "Morning digest": schedule -> start_workflow at ${nextMorning(twoDaysLater)}`,
                  `200 new-year-digest "New year digest": schedule -> start_workflow at ${SCHEDULED_AT}`,
                ],
                eventSources: ["shop: Shop"],
                eventDefinitions: ["shop.order.placed: Order placed (schema)"],
                activeWorkflows: ["approve-refund", "await-shipment"],
                activeCodemodeRuns: waitingRuns,
                waitingRuns,
                instanceRuns: [[waitingRuns[0]], [waitingRuns[1]], []],
                startedCodemodeRuns: ["refund-1", "shipment-1"],
                waits: ["shipped", "refund-approved asks at do:ask for approval"],
                latestEvents: {
                  "acme:webhook.received": ['hook-3 {"id":"hook-3"}', 'hook-2 {"id":"hook-2"}'],
                  "shop:order.placed": ['order-1 {"id":"order-1"}'],
                  "shop:missing": [],
                },
              });
            },
          ),
        ],
      }),
    );
  });

  test("the Map shows where members and System forward into the organization", async () => {
    const personal = { kind: "user", userId: "user-1", jurisdiction: null } as const;
    const system = { kind: "system" } as const;
    const inOrganization = (code: string) => ({ scope, code: `async () => await ${code}` });
    const fire = (
      fireScope: typeof personal | typeof system,
      source: string,
      eventType: string,
    ) => ({
      scope: fireScope,
      code: `async () => await events.fire({ source: "${source}", eventType: "${eventType}", payload: {} })`,
    });

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "a member and System forward into an organization that accepts some of it",
        setup: ({ given }) => [
          given.organization.exists({ id: orgId, name: "Ada Labs", ownerUserId: "owner-1" }),
          given.auth.user({ id: "user-1" }),
          given.auth.member({ orgId, userId: "user-1" }),
          given.codemode.run({
            scope: personal,
            code: `async () => await router.create({
              id: "balances-to-org",
              name: "Balances to Ada Labs",
              trigger: { kind: "event", source: "bank", eventType: "balance.updated" },
              action: { kind: "forward_event", targetScope: { kind: "org", orgIdTemplate: "${orgId}" } },
            })`,
          }),
          given.codemode.run({
            scope: system,
            code: `async () => await router.create({
              id: "notices-to-org",
              name: "Notices to Ada Labs",
              trigger: { kind: "event", source: "ops", eventType: "notice.posted" },
              action: { kind: "forward_event", targetScope: { kind: "org", orgIdTemplate: "${orgId}" } },
            })`,
          }),
          given.codemode.run(
            inOrganization(`router.acceptsCreate({
              id: "member-balances",
              name: "Member balances",
              from: { kind: "members" },
              matcher: { path: "$.eventType", op: "eq", value: "balance.updated" },
            })`),
          ),
          given.codemode.run(
            inOrganization(`router.acceptsCreate({
              id: "member-receipts",
              name: "Member receipts",
              enabled: false,
              from: { kind: "members" },
              matcher: { all: [
                { path: "$.source", op: "eq", value: "upload" },
                { path: "$.eventType", op: "eq", value: "file.uploaded" },
              ] },
            })`),
          ),
          given.codemode.run(
            inOrganization(`router.acceptsCreate({
              id: "large-transfers",
              name: "Large transfers",
              from: { kind: "scope", scope: { kind: "user", userId: "user-2", jurisdiction: null } },
              matcher: { path: "$.payload.amountCents", op: "exists" },
            })`),
          ),
        ],
        steps: ({ when, then }) => [
          when.codemode.run(fire(personal, "bank", "balance.updated")),
          when.codemode.run(fire(personal, "bank", "balance.updated")),
          when.codemode.run(fire(system, "ops", "notice.posted")),
          then.assert(
            "each accept feeds the events it names, and System's forwards need none",
            async (ctx) => {
              assert.deepEqual((await readMap(ctx)).inlets, [
                {
                  inlet: "Large transfers (user:user-2, accepting) → unnamed events ×0",
                  forwarded: [],
                },
                {
                  inlet: "Member balances (Members, accepting) → bank:balance.updated ×2",
                  forwarded: [
                    "bank.balance.updated by Balances to Ada Labs",
                    "bank.balance.updated by Balances to Ada Labs",
                  ],
                },
                {
                  inlet: "Member receipts (Members, disabled) → upload:file.uploaded ×0",
                  forwarded: [],
                },
                {
                  inlet: "From System (System, trusted) → ops:notice.posted ×1",
                  forwarded: ["ops.notice.posted by Notices to Ada Labs"],
                },
              ]);
            },
          ),
          when.codemode.run(
            inOrganization(`router.acceptsUpdate({ id: "member-balances", enabled: false })`),
          ),
          then.assert("a disabled accept still shows what it let in", async (ctx) => {
            assert.deepInclude((await readMap(ctx)).inlets, {
              inlet: "Member balances (Members, disabled) → bank:balance.updated ×2",
              forwarded: [
                "bank.balance.updated by Balances to Ada Labs",
                "bank.balance.updated by Balances to Ada Labs",
              ],
            });
          }),
        ],
      }),
    );
  });

  test("the universe joins the organization, its projects, and the members who forward in", async () => {
    const personal = { kind: "user", userId: "user-1", jurisdiction: null } as const;
    const system = { kind: "system" } as const;
    const books = (projectId: unknown) =>
      ({ kind: "project", owner: scope, projectId: String(projectId) }) as const;
    const forwardRoute = (id: string, name: string, source: string, targetScope: string) =>
      `router.create({
        id: "${id}",
        name: "${name}",
        trigger: { kind: "event", source: "${source}", eventType: "received" },
        action: { kind: "forward_event", targetScope: ${targetScope} },
      })`;
    const run = (
      ctx: BackofficeScenarioContext,
      runScope: BackofficeContextScope,
      ...calls: string[]
    ) =>
      ctx.runCodemode({
        scope: runScope,
        code: `async () => { ${calls.map((call) => `await ${call};`).join(" ")} }`,
      });
    const fire = (source: string, payload: string) =>
      `events.fire({ source: "${source}", eventType: "received", payload: ${payload} })`;
    const toOrganization = `{ kind: "org", orgIdTemplate: "${orgId}" }`;

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "an organization forwards to its project while a member and System forward to it",
        setup: ({ given }) => [
          given.organization.exists({ id: orgId, name: "Ada Labs", ownerUserId: "owner-1" }),
          given.auth.user({ id: "user-1" }),
          given.auth.member({ orgId, userId: "user-1" }),
          given.codemode.run({
            scope: personal,
            code: `async () => {
              await ${forwardRoute("balances-to-org", "Balances to Ada Labs", "bank", toOrganization)};
              await router.create({
                id: "ledger-to-org",
                name: "Ledger to Ada Labs",
                trigger: { kind: "event", source: "ledger", eventType: "*" },
                action: { kind: "forward_event", targetScope: ${toOrganization} },
              });
              await router.create({
                id: "tag-large-balances",
                name: "Tag large balances",
                trigger: { kind: "event", source: "bank", eventType: "received" },
                action: {
                  kind: "reclassify_event",
                  source: "bank",
                  eventType: "large",
                  payload: { kind: "projection", fields: {} },
                },
              });
            }`,
          }),
          given.codemode.run({
            scope: system,
            code: `async () => await ${forwardRoute("notices-to-org", "Notices to Ada Labs", "ops", toOrganization)}`,
          }),
          given.codemode.run({
            scope,
            code: `async () => await router.acceptsCreate({
              id: "member-balances",
              name: "Member balances",
              from: { kind: "members" },
              matcher: null,
            })`,
          }),
        ],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("the organization routes leads to Books, naming it or not", async (ctx) => {
            const project = `{ kind: "project", owner: ${toOrganization}, projectIdTemplate: "${String(ctx.vars.books)}" }`;
            const anyProject = `{ kind: "project", owner: ${toOrganization}, projectIdTemplate: "\${event.payload.projectId}" }`;
            await run(
              ctx,
              scope,
              forwardRoute("leads-to-books", "Leads to Books", "crm", project),
              forwardRoute(
                "documents-to-project",
                "Documents to their project",
                "inbox",
                anyProject,
              ),
            );
            await run(
              ctx,
              books(ctx.vars.books),
              forwardRoute("receipts-to-org", "Receipts to Ada Labs", "shop", toOrganization),
            );
          }),
          then.assert("a member, System, and the organization forward", async (ctx) => {
            await run(
              ctx,
              personal,
              fire("bank", "{}"),
              `events.fire({ source: "ledger", eventType: "deposit.received", payload: {} })`,
              `events.fire({ source: "ledger", eventType: "balance.updated", payload: {} })`,
            );
            await run(ctx, system, fire("ops", "{}"));
            await run(ctx, scope, fire("inbox", `{ projectId: "${String(ctx.vars.books)}" }`));
            await ctx.drain();
          }),
          then.assert(
            "the person looking and Books are planets beside the organization, and System is not",
            async (ctx) => {
              const booksId = `project:org:${scope.orgId}:${String(ctx.vars.books)}`;
              const projects = [{ projectId: String(ctx.vars.books), label: "Books" }];
              const organizationDrawn = [
                `org:org-1 → ${booksId} carrying crm:received`,
                `org:org-1 → ${booksId} carrying inbox:received`,
              ];
              // Books told the organization how it is wired, so its route and the forward it names
              // show from the organization alone. Until the person looking is read, they show as
              // the organization knows them: their ledger route once for each type it forwarded.
              const viewer = { scope: personal, label: "Ada" };
              assert.deepEqual(await readUniverse(ctx, { projects, viewer, read: false }), {
                planets: [
                  "org:org-1 Ada Labs: Documents to their project, Leads to Books",
                  `${booksId} Books: Receipts to Ada Labs`,
                  "user:user-1 Ada: Balances to Ada Labs, Ledger to Ada Labs, Ledger to Ada Labs",
                ],
                forwards: [
                  `org:org-1 → ${booksId} by documents-to-project`,
                  `org:org-1 → ${booksId} by leads-to-books`,
                  `${booksId} → org:org-1 by receipts-to-org`,
                  "user:user-1 → org:org-1 by balances-to-org|bank:received",
                  "user:user-1 → org:org-1 by ledger-to-org|ledger:balance.updated",
                  "user:user-1 → org:org-1 by ledger-to-org|ledger:deposit.received",
                ],
                drawn: [
                  ...organizationDrawn,
                  `${booksId} → org:org-1 carrying shop:received`,
                  "user:user-1 → org:org-1 carrying bank:received",
                  "user:user-1 → org:org-1 carrying ledger:balance.updated",
                  "user:user-1 → org:org-1 carrying ledger:deposit.received",
                ],
                calls: [],
                inheriting: [],
              });
              // Read, the person looking sees all of their own routes, which the organization
              // never does, the ledger route on its wildcard event.
              assert.deepEqual(await readUniverse(ctx, { projects, viewer, read: true }), {
                planets: [
                  "org:org-1 Ada Labs: Documents to their project, Leads to Books",
                  `${booksId} Books: Receipts to Ada Labs`,
                  "user:user-1 Ada: Balances to Ada Labs, Ledger to Ada Labs, Tag large balances",
                ],
                forwards: [
                  `org:org-1 → ${booksId} by documents-to-project`,
                  `org:org-1 → ${booksId} by leads-to-books`,
                  `${booksId} → org:org-1 by receipts-to-org`,
                  "user:user-1 → org:org-1 by balances-to-org",
                  "user:user-1 → org:org-1 by ledger-to-org",
                ],
                drawn: [
                  ...organizationDrawn,
                  `${booksId} → org:org-1 carrying shop:received`,
                  "user:user-1 → org:org-1 carrying bank:received",
                  "user:user-1 → org:org-1 carrying ledger:*",
                ],
                calls: [],
                inheriting: [],
              });
            },
          ),
        ],
      }),
    );
  });

  test("the universe shows what each workflow's routes let it call outside Backoffice", async () => {
    const workflow = (name: string) => `/workspace/automations/${name}.workflow.js`;
    const startRoute = (
      id: string,
      workflowName: string,
      enabled: boolean,
      authority: AutomationAuthorityMode,
    ): AutomationRouteCreateInput => ({
      id,
      name: id,
      enabled,
      priority: 100,
      trigger: { kind: "event", source: "crm", eventType: id, matcher: null },
      action: {
        kind: "start_workflow",
        authority,
        workflowScriptPath: workflow(workflowName),
        instanceIdTemplate: `${id}-\${event.id}`,
      },
    });
    const execute = (...connections: AutomationGrantedConnection[]) => ({
      namespace: "integrations" as const,
      permission: "execute" as const,
      connections,
    });
    const projects: { projectId: string; label: string }[] = [];
    const viewer = {
      scope: { kind: "user", userId: "user-1", jurisdiction: null } as const,
      label: "Ada",
    };
    const calls = async (ctx: BackofficeScenarioContext) => {
      const { calls, inheriting } = await readUniverse(ctx, { projects, viewer, read: false });
      return { calls, inheriting };
    };

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "an organization's workflows reach the web, models, and connections in several scopes",
        setup: ({ given }) => [
          given.organization.exists({ id: orgId, name: "Ada Labs" }),
          given.router.route({
            orgId,
            ...startRoute("research-leads", "research-lead", true, {
              kind: "organization-automation",
              grants: [
                BACKOFFICE_PERMISSION.web.download,
                BACKOFFICE_PERMISSION.models.classify,
                execute(
                  { scope: { kind: "current" }, connectionId: "api#crm" },
                  { scope: { kind: "project", projectId: "books" }, connectionId: "api#ledger" },
                ),
              ],
            }),
          }),
          // Disabled, it grants the workflow nothing, though another route starts it.
          given.router.route({
            orgId,
            ...startRoute("research-leads-again", "research-lead", false, {
              kind: "organization-automation",
              grants: [execute({ scope: { kind: "current" }, connectionId: "api#payroll" })],
            }),
          }),
          given.router.route({
            orgId,
            ...startRoute("notify-members", "notify-member", true, {
              kind: "delegated-user",
              grants: [
                execute(
                  { scope: { kind: "user", userId: "user-2" }, connectionId: "api#crm" },
                  { scope: { kind: "org", orgId: "org-2" }, connectionId: "api#crm" },
                ),
              ],
            }),
          }),
          given.router.route({
            orgId,
            ...startRoute("chat", "chat", true, { kind: "delegated-user", grants: "inherit" }),
          }),
        ],
        steps: ({ when, then }) => [
          then.assert(
            "each workflow may call what its enabled routes name, connections by scope where names collide, and one acting as its user names nothing",
            async (ctx) => {
              const { calls: drawn, inheriting } = await calls(ctx);
              assert.deepEqual(inheriting, [`org:org-1 workflow:${workflow("chat")}`]);
              assert.deepEqual(drawn, [
                `org:org-1 workflow:${workflow("notify-member")} → connection:org:org-2|api#crm "org:org-2 · crm" code`,
                `org:org-1 workflow:${workflow("notify-member")} → connection:user:user-2|api#crm "user:user-2 · crm" code`,
                `org:org-1 workflow:${workflow("research-lead")} → connection:org:org-1|api#crm "crm" code`,
                `org:org-1 workflow:${workflow("research-lead")} → connection:project:org:org-1:books|api#ledger "ledger" code`,
                `org:org-1 workflow:${workflow("research-lead")} → models "Models" cpu`,
                `org:org-1 workflow:${workflow("research-lead")} → web "Web" globe`,
              ]);
            },
          ),
          when.automation.ingestEvent(
            connectionEvent("crm-ready", "ready", "api#crm", Date.now(), "CRM"),
          ),
          then.assert("the organization's connection goes by its name", async (ctx) => {
            expect((await calls(ctx)).calls).toContain(
              `org:org-1 workflow:${workflow("research-lead")} → connection:org:org-1|api#crm "CRM" code`,
            );
          }),
        ],
      }),
    );
  });

  test("the universe draws routes stored before their grants named connections as the runtime reads them", async () => {
    const workflow = (name: string) => `/workspace/automations/${name}.workflow.js`;
    const startRoute = (
      id: string,
      grants: AutomationRouteGrant[],
    ): AutomationRouteCreateInput => ({
      id,
      name: id,
      enabled: true,
      priority: 100,
      trigger: { kind: "event", source: "crm", eventType: id, matcher: null },
      action: {
        kind: "start_workflow",
        authority: { kind: "organization-automation", grants },
        workflowScriptPath: workflow(id),
        instanceIdTemplate: `${id}-\${event.id}`,
      },
    });
    // Each stored shape's marker, removed from the route's row and the outbox entry that wrote it.
    const storedBefore = {
      grants: ',"grants":[]',
      connections: ',"connections":[{"scope":{"kind":"current"},"connectionId":"api#crm"}]',
    };
    const directory = await mkdtemp(path.join(os.tmpdir(), "backoffice-stored-routes-"));
    try {
      await runBackofficeScenario(
        defineBackofficeScenario({
          objects: scenarioObjects,
          name: "an organization's routes stored before grants, and before execute named connections",
          options: { sqliteDataDirectory: directory },
          setup: ({ given }) => [
            given.organization.exists({ id: orgId, name: "Ada Labs" }),
            given.router.route({ orgId, ...startRoute("before-grants", []) }),
            given.router.route({
              orgId,
              ...startRoute("before-connections", [
                BACKOFFICE_PERMISSION.models.classify,
                {
                  ...BACKOFFICE_PERMISSION.integrations.execute,
                  connections: [{ scope: { kind: "current" }, connectionId: "api#crm" }],
                },
              ]),
            }),
          ],
          steps: ({ then }) => [
            then.assert("store the routes as they were written then", async () => {
              const changed = { grants: 0, connections: 0 };
              for (const file of await readdir(directory)) {
                if (!file.startsWith("automations-") || !file.endsWith(".sqlite")) {
                  continue;
                }
                const database = new Database(path.join(directory, file));
                try {
                  const columns = database
                    .prepare(
                      `SELECT m.name AS "table", c.name AS "column" FROM sqlite_master m
                         JOIN pragma_table_info(m.name) c
                       WHERE m.type = 'table' AND c.type IN ('TEXT', 'text', 'json', 'JSON')`,
                    )
                    .all() as { table: string; column: string }[];
                  for (const { table, column } of columns) {
                    for (const [shape, marker] of Object.entries(storedBefore)) {
                      // Historical data bypasses today's validation, as only old writers made it.
                      changed[shape as keyof typeof storedBefore] += database
                        .prepare(
                          `UPDATE "${table}" SET "${column}" = replace("${column}", ?, '')
                           WHERE instr("${column}", ?) > 0`,
                        )
                        .run(marker, marker).changes;
                    }
                  }
                } finally {
                  database.close();
                }
              }
              expect(changed).toEqual({ grants: 2, connections: 2 });
            }),
            then.assert(
              "a route before grants calls nothing, and plain execute reaches no connection",
              async (ctx) => {
                const { calls } = await readUniverse(ctx, {
                  projects: [],
                  viewer: {
                    scope: { kind: "user", userId: "user-1", jurisdiction: null },
                    label: "Ada",
                  },
                  read: false,
                });
                assert.deepEqual(calls, [
                  `org:org-1 workflow:${workflow("before-connections")} → models "Models" cpu`,
                ]);
              },
            ),
          ],
        }),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("projects tell the organization how they are wired as that changes", async () => {
    const books = (projectId: unknown) =>
      ({ kind: "project", owner: scope, projectId: String(projectId) }) as const;
    const viewer = {
      scope: { kind: "user", userId: "user-1", jurisdiction: null } as const,
      label: "Ada",
    };
    const universe = async (ctx: BackofficeScenarioContext) => {
      const { planets, forwards, calls } = await readUniverse(ctx, {
        projects: [{ projectId: String(ctx.vars.books), label: "Books" }],
        viewer,
        read: false,
      });
      // The organization's own planet is drawn from its own records, as before.
      return { planets: planets.slice(1), forwards, calls };
    };
    const inBooks = (ctx: BackofficeScenarioContext, code: string) =>
      ctx.runCodemode({ scope: books(ctx.vars.books), code: `async () => { ${code} }` });
    const until = async (check: () => Promise<boolean>) => {
      for (const deadline = Date.now() + 10_000; !(await check()); ) {
        if (Date.now() > deadline) {
          throw new Error("Timed out waiting for Books' hooks.");
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    /** The telling the organization keeps of Books' wiring, as a page over its replica reads it. */
    const toldBooks = async (ctx: BackofficeScenarioContext) =>
      await queryAutomationReplica(
        ctx.lofi.automations.forScope(scope),
        `SELECT eventId FROM event_state WHERE source = 'automations' AND eventType = 'project.wiring'`,
      );
    const bookReceipts = (name: string) =>
      `await router.create({
        id: "book-receipts",
        name: "${name}",
        trigger: { kind: "event", source: "shop", eventType: "received" },
        action: {
          kind: "start_workflow",
          workflowScriptPath: "/workspace/automations/book-receipt.workflow.js",
          instanceIdTemplate: "book-\${event.id}",
          authority: { kind: "organization-automation", grants: [] },
        },
      });`;

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "Books gets routes and a connection, then loses a route",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("Books has told nothing yet, so it is its name", async (ctx) => {
            assert.deepEqual(await universe(ctx), {
              planets: [`project:org:org-1:${String(ctx.vars.books)} Books: no routes`],
              forwards: [],
              calls: [],
            });
          }),
          then.assert("Books routes, and connects to its ledger", async (ctx) => {
            const booksScope = books(ctx.vars.books);
            await inBooks(
              ctx,
              `await router.create({
                id: "receipts-to-org",
                name: "Receipts to Ada Labs",
                trigger: { kind: "event", source: "shop", eventType: "received" },
                action: {
                  kind: "forward_event",
                  targetScope: { kind: "org", orgIdTemplate: "${orgId}" },
                },
              });
              await router.create({
                id: "book-receipts",
                name: "Book receipts",
                trigger: { kind: "event", source: "shop", eventType: "received" },
                action: {
                  kind: "start_workflow",
                  workflowScriptPath: "/workspace/automations/book-receipt.workflow.js",
                  instanceIdTemplate: "book-\${event.id}",
                  authority: {
                    kind: "organization-automation",
                    grants: [{
                      namespace: "integrations",
                      permission: "execute",
                      connections: [{ scope: { kind: "current" }, connectionId: "api#ledger" }],
                    }],
                  },
                },
              });`,
            );
            await ctx.runtime.objects.automations.for(booksScope).commands.ingestEvent({
              ...connectionEvent("ledger-ready", "ready", "api#ledger", Date.now(), "Ledger"),
              scope: booksScope,
              subject: { scope: booksScope, service: "api", connectionId: "api#ledger" },
            });
            await ctx.drain();
          }),
          then.assert(
            "the organization draws Books' routes, forwards, and connection",
            async (ctx) => {
              const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
              assert.deepEqual(await universe(ctx), {
                planets: [`${booksId} Books: Book receipts, Receipts to Ada Labs`],
                forwards: [`${booksId} → org:org-1 by receipts-to-org`],
                calls: [
                  `${booksId} workflow:/workspace/automations/book-receipt.workflow.js → connection:${booksId}|api#ledger "Ledger" code`,
                ],
              });
            },
          ),
          then.assert("Books stops forwarding receipts", async (ctx) => {
            await inBooks(ctx, `await router.delete({ id: "receipts-to-org" });`);
            await ctx.drain();
          }),
          then.assert("the organization no longer draws the forward", async (ctx) => {
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            assert.deepEqual(await universe(ctx), {
              planets: [`${booksId} Books: Book receipts`],
              forwards: [],
              calls: [
                `${booksId} workflow:/workspace/automations/book-receipt.workflow.js → connection:${booksId}|api#ledger "Ledger" code`,
              ],
            });
          }),
          then.assert("Books deletes its ledger's connection state", async (ctx) => {
            await inBooks(
              ctx,
              `await events.stateDelete({
                source: "integrations",
                eventType: "connection.ready",
                keys: ["api#ledger"],
              });`,
            );
            await ctx.drain();
          }),
          then.assert("the organization no longer draws the ledger's name", async (ctx) => {
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            assert.deepEqual((await universe(ctx)).calls, [
              `${booksId} workflow:/workspace/automations/book-receipt.workflow.js → connection:${booksId}|api#ledger "ledger" code`,
            ]);
          }),
        ],
      }),
    );

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "Books changes eight times in one instant, then the clock steps back",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("the organization draws each change once told", async (ctx) => {
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            // Every telling is read and stored in the same instant, so only its order tells which
            // came last.
            vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
            try {
              const names: string[] = [];
              for (let step = 1; step <= 8; step++) {
                names.push(`Step ${step}`);
                await inBooks(
                  ctx,
                  `await router.create({
                    id: "step-${step}",
                    name: "Step ${step}",
                    trigger: { kind: "event", source: "shop", eventType: "received" },
                    action: {
                      kind: "start_workflow",
                      workflowScriptPath: "/workspace/automations/step-${step}.workflow.js",
                      instanceIdTemplate: "step-\${event.id}",
                      authority: { kind: "organization-automation", grants: [] },
                    },
                  });`,
                );
                await ctx.drain();
                const { planets } = await universe(ctx);
                assert.deepEqual(planets, [`${booksId} Books: ${names.join(", ")}`]);
              }
              // As a server's clock does when it is corrected.
              vi.setSystemTime(Date.now() - 60 * 60 * 1000);
              await inBooks(ctx, `await router.delete({ id: "step-1" });`);
              await ctx.drain();
              const { planets } = await universe(ctx);
              assert.deepEqual(planets, [`${booksId} Books: ${names.slice(1).join(", ")}`]);
            } finally {
              vi.useRealTimers();
            }
          }),
        ],
      }),
    );

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "Books was wired before projects told their organization",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("Books routes before projects told their owner", async (ctx) => {
            // As Books did before this deploy: its owner was never told.
            const spy = vi
              .spyOn(AutomationsObject.prototype, "recordProjectWiring")
              .mockResolvedValue(undefined);
            await inBooks(
              ctx,
              `await router.create({
                id: "book-receipts",
                name: "Book receipts",
                trigger: { kind: "event", source: "shop", eventType: "received" },
                action: {
                  kind: "start_workflow",
                  workflowScriptPath: "/workspace/automations/book-receipt.workflow.js",
                  instanceIdTemplate: "book-\${event.id}",
                  authority: { kind: "organization-automation", grants: [] },
                },
              });`,
            );
            try {
              await ctx.drain();
            } finally {
              spy.mockRestore();
            }
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            assert.deepEqual((await universe(ctx)).planets, [`${booksId} Books: no routes`]);
          }),
          then.assert(
            "an administrator asks its projects, twice, and the organization draws Books",
            async (ctx) => {
              const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
              for (const _ of [1, 2]) {
                const { result } = await ctx.runCodemode({
                  scope: { kind: "system" },
                  code: `async () => admin.orgProjectsPublishWiring({ organizationSlug: "${orgId}" })`,
                });
                assert.deepEqual(result, { asked: 1 });
                await ctx.drain();
                assert.deepEqual((await universe(ctx)).planets, [
                  `${booksId} Books: Book receipts`,
                ]);
              }
            },
          ),
        ],
      }),
    );

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "Books' ledger connection comes and goes",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("only what changes Books' wiring tells the organization", async (ctx) => {
            const booksScope = books(ctx.vars.books);
            // The state names the telling whose wiring it holds, so an unchanged name means the
            // organization did not write the wiring again.
            const told = async () => await toldBooks(ctx);
            const ledger = async (state: "ready" | "unavailable", at: number) => {
              await ctx.runtime.objects.automations.for(booksScope).commands.ingestEvent({
                ...connectionEvent(`ledger-${at}`, state, "api#ledger", at, "Ledger"),
                scope: booksScope,
                subject: { scope: booksScope, service: "api", connectionId: "api#ledger" },
              });
              await ctx.drain();
            };
            const start = Date.now();
            await ledger("ready", start);
            const connected = await told();
            // The connection's state is no part of the wiring, only that it exists and its name.
            await ledger("unavailable", start + 1);
            await ledger("ready", start + 2);
            await ledger("unavailable", start + 3);
            assert.deepEqual(await told(), connected);
            await inBooks(
              ctx,
              `await router.create({
                id: "book-receipts",
                name: "Book receipts",
                trigger: { kind: "event", source: "shop", eventType: "received" },
                action: {
                  kind: "start_workflow",
                  workflowScriptPath: "/workspace/automations/book-receipt.workflow.js",
                  instanceIdTemplate: "book-\${event.id}",
                  authority: { kind: "organization-automation", grants: [] },
                },
              });`,
            );
            await ctx.drain();
            assert.notDeepEqual(await told(), connected);
          }),
        ],
      }),
    );

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "someone fires an event as if Books told its wiring",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("the organization refuses it and draws Books as Books told", async (ctx) => {
            await inBooks(ctx, bookReceipts("Book receipts"));
            await ctx.drain();
            // As anyone who may define event types could, so its events would be kept as states.
            await ctx.runCodemode({
              scope,
              code: `async () => events.catalogCreate({
                source: "automations",
                eventType: "project.wiring",
                label: "Project wiring",
                keyPath: "$.projectId",
              })`,
            });
            const forged = await ctx
              .runCodemode({
                scope,
                code: `async () => events.fire({
                  source: "automations",
                  eventType: "project.wiring",
                  payload: {
                    projectId: ${JSON.stringify(String(ctx.vars.books))},
                    routes: [{}],
                    forwardAccepts: [],
                    eventSources: [],
                    eventDefinitions: [],
                    connections: [],
                  },
                })`,
              })
              .then(
                () => "stored",
                (error: unknown) => String(error),
              );
            assert.match(forged, /keeps project wiring/);
            // Its routes need router.read, which the event state API does not ask for.
            for (const code of [
              `events.stateList({ source: "automations", eventType: "project.wiring" })`,
              `events.stateGet({ source: "automations", eventType: "project.wiring", keys: [${JSON.stringify(String(ctx.vars.books))}] })`,
              `events.stateDelete({ source: "automations", eventType: "project.wiring", keys: [${JSON.stringify(String(ctx.vars.books))}] })`,
            ]) {
              const read = await ctx.runCodemode({ scope, code: `async () => ${code}` }).then(
                () => "allowed",
                (error: unknown) => String(error),
              );
              assert.match(read, /keeps project wiring/);
            }
            await ctx.drain();
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            assert.deepEqual((await universe(ctx)).planets, [`${booksId} Books: Book receipts`]);
          }),
        ],
      }),
    );

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "Books renames a route and back while telling the rename is slow",
        // Node's hooks run as they are due, also beside a hook that is still running.
        durableHooks: createNodeBackofficeDurableHooks({ pollIntervalMs: 10 }),
        options: { drain: false },
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.project.create({
            owner: scope,
            name: "Books",
            slug: "books",
            createdByUserId: "owner-1",
            captureIdAs: "books",
          }),
          then.assert("the organization ends on the name Books ended on", async (ctx) => {
            const booksId = `project:org:org-1:${String(ctx.vars.books)}`;
            const publications = async () =>
              (
                await ctx.runtime.objects.automations
                  .for(books(ctx.vars.books))
                  .commands.getDurableHookQueue("automation", { pageSize: 100 })
              ).items
                .filter(({ hookName }) => hookName === "internalPublishProjectWiring")
                .map(({ status }) => status);
            const completed = async () =>
              (await publications()).filter((status) => status === "completed").length;
            await inBooks(ctx, bookReceipts("Book receipts"));
            await until(async () => (await completed()) === 1);

            const record = AutomationsObject.prototype.recordProjectWiring;
            let release = () => {};
            const held = new Promise<void>((resolve) => {
              release = resolve;
            });
            let reach = () => {};
            const reached = new Promise<void>((resolve) => {
              reach = resolve;
            });
            // Holds the rename's telling after it read the renamed wiring, before the organization
            // keeps it.
            const spy = vi
              .spyOn(AutomationsObject.prototype, "recordProjectWiring")
              .mockImplementation(async function (this: AutomationsObject, telling) {
                if (telling.wiring.routes.some(({ name }) => name === "Receipts booked")) {
                  reach();
                  await held;
                }
                await record.call(this, telling);
              });
            try {
              const rename = (name: string) =>
                inBooks(ctx, `await router.update({ id: "book-receipts", name: "${name}" });`);
              await rename("Receipts booked");
              await reached;
              await rename("Book receipts");
              await until(async () => (await completed()) === 2);
            } finally {
              release();
              spy.mockRestore();
            }
            await until(async () => (await completed()) === 3);
            assert.deepEqual((await universe(ctx)).planets, [`${booksId} Books: Book receipts`]);
          }),
        ],
      }),
    );
  });

  test("a workflow needs attention for the failures since it last completed", async () => {
    const start = Date.now();
    const syncRun = (instanceId: string, offline: boolean, at: number) =>
      ({
        orgId,
        instanceId,
        path: "/workspace/automations/sync-ledger.workflow.js",
        event: event(`trigger-${instanceId}`, "ledger", "sync.requested", at, {
          payload: { offline },
          subject: { scope: { kind: "org", orgId, jurisdiction: null } },
        }),
      }) as const;
    const attentionOf = async (ctx: BackofficeScenarioContext) => {
      const { attention, conversations, finishedRuns } = await readDashboard(ctx);
      return { attention, conversations, finishedRuns };
    };

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        env: { codemode: createCodemodeNodeExecutor(codemodeServer) },
        name: "a ledger sync fails, recovers, and fails again while an agent's form waits",
        files: backofficeFiles.custom({ workspace: workflows }),
        options: { allowErroredWorkflows: true },
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.workflow.createInstance(syncRun("sync-1", true, start)),
          then.assert("the failed sync needs attention", async (ctx) => {
            assert.deepEqual(await attentionOf(ctx), {
              attention: ["failing: sync-ledger ×1 (Error: ledger offline)"],
              conversations: [],
              finishedRuns: "0 succeeded, 1 failed",
            });
          }),
          when.time.advance("1 minute"),
          when.workflow.createInstance(syncRun("sync-2", false, start + 60_000)),
          when.workflow.createInstance({
            orgId,
            instanceId: "refund-1",
            path: "/workspace/automations/approve-refund.workflow.js",
            event: event("trigger-refund-1", "shop", "refund.requested", start + 60_000),
            execution: agentExecution("assistant"),
            replyTo: {
              kind: "agent",
              scope: { kind: "org", orgId, jurisdiction: null },
              agentName: "assistant",
            },
          }),
          then.assert(
            "the sync that completed clears the failure, and the form leads to the agent that started it",
            async (ctx) => {
              assert.deepEqual(await attentionOf(ctx), {
                attention: ["input: approve-refund (ask for approval)"],
                conversations: ["approve-refund: assistant"],
                // The refund waits for a person, so it has not finished.
                finishedRuns: "1 succeeded, 1 failed",
              });
              await assertHomePageMatchesDashboard(ctx);
            },
          ),
          when.time.advance("1 minute"),
          when.workflow.createInstance(syncRun("sync-3", true, start + 120_000)),
          then.assert("a failure after the recovery counts alone", async (ctx) => {
            assert.deepEqual(await attentionOf(ctx), {
              attention: [
                "input: approve-refund (ask for approval)",
                "failing: sync-ledger ×1 (Error: ledger offline)",
              ],
              conversations: ["approve-refund: assistant"],
              finishedRuns: "1 succeeded, 2 failed",
            });
            await assertHomePageMatchesDashboard(ctx);
          }),
        ],
      }),
    );
  });

  test("a run's steps keep the order it created them in, also within one transaction", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "a survey asks six questions in one tick and waits at the last",
        files: backofficeFiles.custom({
          workspace: { "automations/survey.workflow.js": SURVEY_WORKFLOW },
        }),
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.workflow.createInstance({
            orgId,
            instanceId: "survey-1",
            path: "/workspace/automations/survey.workflow.js",
            event: event("trigger-survey-1", "shop", "survey.requested", Date.now()),
          }),
          then.assert(
            "the run lists its steps in order and asks at the last question",
            async (ctx) => {
              const handle = ctx.lofi.automations.forOrg(orgId);
              await handle.drain();
              const [run] = await readAutomationReplica(handle.replica, "workflowRuns", {
                type: "waiting",
              });
              const steps = [1, 2, 3, 4, 5, 6]
                .map((question) => `question ${question}`)
                .concat("answers");
              assert.deepEqual(
                run?.workflowSteps.map(({ name }) => name),
                steps,
              );
              assert.deepEqual(
                await queryAutomationReplica(
                  handle,
                  `SELECT "name" FROM steps ORDER BY "createdAt", "position"`,
                ),
                steps.map((name) => ({ name })),
              );
              assert.deepEqual(
                await queryAutomationReplica(
                  handle,
                  `SELECT "eventType", "interfaceStepKey" FROM workflow_waits`,
                ),
                [{ eventType: "survey-answered", interfaceStepKey: "do:question 6" }],
              );
            },
          ),
        ],
      }),
    );
  });

  test("lists the agents its events define, with what each did over the last day", async () => {
    const start = Date.now();
    const twoDaysLater = start + 2 * DAY_MS;
    const minuteBefore = twoDaysLater - 60_000;

    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        env: { codemode: createCodemodeNodeExecutor(codemodeServer) },
        name: "agents are defined, answer, get cut off, stop, change, and go over two days",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ when, then }) => [
          when.automation.ingestEvent(
            piEvent("last-week", "turn.completed", "assistant", start - 8 * DAY_MS),
          ),
          when.automation.ingestEvent(piEvent("old", "turn.completed", "assistant", start)),
          // Another agent's turn answers a workflow, not the person, so only a shared workspace
          // counts it.
          when.automation.ingestEvent(
            piEvent("reviewed", "turn.completed", "reviewer", start - 3 * DAY_MS),
          ),
          when.automation.ingestEvent(piEvent("reviewer", "agent.created", "reviewer", start)),
          when.automation.ingestEvent(piEvent("drafter", "agent.created", "drafter", start)),
          when.time.advance("2 days"),
          when.automation.ingestEvent(
            piEvent("answered", "turn.completed", "assistant", minuteBefore),
          ),
          when.automation.ingestEvent(
            piEvent("cut-off", "turn.aborted", "assistant", minuteBefore),
          ),
          // The queue's highest revision stands: the taken turn runs, its steer settled, and
          // work queued while stopped waits.
          when.automation.ingestEvent(
            requestEvent("steer-added", "queue.added", "steer", minuteBefore, {
              queue: { revision: 1, running: 1, queued: 0, steering: 1 },
              type: "steer",
            }),
          ),
          when.automation.ingestEvent(
            requestEvent("steer-started", "turn.started", "steer", minuteBefore, {}),
          ),
          when.automation.ingestEvent(
            requestEvent("taken-added", "queue.added", "taken", minuteBefore, {
              queue: { revision: 2, running: 1, queued: 1, steering: 1 },
              type: "prompt",
            }),
          ),
          when.automation.ingestEvent(
            requestEvent("taken-dispatched", "queue.dispatched", "taken", minuteBefore, {
              queue: { revision: 3, running: 1, queued: 0, steering: 0 },
              turnRequestId: "taken",
            }),
          ),
          // Before the queued work: events in one instant order by when they were stored, which can tie.
          when.automation.ingestEvent(piEvent("stop", "agent.stopped", "assistant", minuteBefore)),
          when.automation.ingestEvent(
            requestEvent("waiting-added", "queue.added", "waiting", twoDaysLater, {
              queue: { revision: 4, running: 1, queued: 1, steering: 0 },
              type: "notification",
            }),
          ),
          when.automation.ingestEvent(
            piEvent("revised", "agent.updated", "reviewer", minuteBefore, "Approves changes."),
          ),
          when.automation.ingestEvent(piEvent("gone", "agent.deleted", "drafter", minuteBefore)),
          then.assert(
            "built-in agents come first, each agent's latest definition and event stand, and only the last day's turns count",
            async (ctx) => {
              assert.deepEqual((await readDashboard(ctx)).agents, [
                "assistant (General-purpose agen): queued, 2 turns in 1 hours; 1 queued · paused",
                "reviewer (Approves changes.): updated, 0 turns in 0 hours",
              ]);
            },
          ),
          then.assert(
            "an organization's interactions count every agent's answered turns of the last seven days against the seven before",
            async (ctx) => {
              // The cut-off turn answered nobody.
              assert.equal(
                (await readDashboard(ctx)).interactions,
                "3 this week, 1 the week before",
              );
            },
          ),
          then.assert(
            "a personal workspace's interactions count only the assistant's",
            async (ctx) => {
              assert.deepEqual(await readInteractions(ctx, "assistant"), {
                of: "assistant",
                thisWeek: 2,
                lastWeek: 1,
              });
            },
          ),
          then.assert(
            "the example home page shows the agents as the dashboard does",
            async (ctx) => {
              await assertHomePageMatchesDashboard(ctx);
            },
          ),
          then.assert("the Agents directory lists each agent with its turns", async (ctx) => {
            assert.deepEqual(await readAgentDirectory(ctx), [
              "assistant (built in): Answering, 1 queued, paused; turns 2",
              "reviewer: Definition updated, 0 queued; turns none",
            ]);
          }),
        ],
      }),
    );
  });

  test("an agent deleted and defined in one instant reads alike in the directory, the backfill, and pages", async () => {
    const start = Date.now();
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "an agent's definition changes tie",
        setup: ({ given }) => [given.organization.exists({ id: orgId, name: "Ada Labs" })],
        steps: ({ then }) => [
          then.assert("the deletion and the creation are stored in one instant", async (ctx) => {
            const { commands } = ctx.runtime.objects.automations.for(scope);
            // Their IDs break the tie, not the order they were stored or are read in: the
            // deletion's sorts last, so it stands though it was stored first.
            vi.useFakeTimers({ toFake: ["Date"], now: start });
            try {
              await commands.ingestEvent(
                piEvent("tie-b-deleted", "agent.deleted", "drafter", start),
              );
              await commands.ingestEvent(
                piEvent("tie-a-created", "agent.created", "drafter", start),
              );
            } finally {
              vi.useRealTimers();
            }
            await ctx.runtime.drain();
          }),
          then.assert("every read keeps the deletion", async (ctx) => {
            const replica = ctx.lofi.automations.forOrg(orgId);
            await replica.drain();
            const states = await queryAutomationReplica(
              replica,
              `SELECT DISTINCT occurredAt, storedAt FROM event_state WHERE key = 'drafter'`,
            );
            assert(states.length === 1, "both states occurred and were stored in one instant");
            expect(
              (await readAgentDirectory(ctx)).filter((agent) => agent.startsWith("drafter")),
            ).toEqual([]);
            expect(
              await ctx.runtime.objects.automations
                .for(scope)
                .commands.listRecordedPiAgentDefinitions(),
            ).toEqual([{ agentName: "drafter", definition: null, eventId: "tie-b-deleted" }]);
            expect(
              await queryAutomationReplica(
                replica,
                `SELECT agentName FROM agents WHERE agentName = 'drafter'`,
              ),
            ).toEqual([]);
          }),
        ],
      }),
    );
  });
});
