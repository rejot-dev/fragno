import type { AutomationForwardAccept, AutomationRouteDefinition } from "@leyway/api/v0/automation";
import type { JsonValue } from "@leyway/api/v0/shared/json";
import { jsonValueSchema } from "@leyway/api/v0/shared/json";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import type {
  BackofficeOrganizationContextScope,
  BackofficeUserContextScope,
} from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import type { AutomationsCommands } from "@/backoffice-runtime/object-registry";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { createRouteBackedAutomationRouterRuntime } from "@/fragno/automation/routing-route-runtime";
import { isFeatureEnabledInScope } from "@/fragno/feature-flags/feature-flags.server";

import { isSuccessStatus } from "../../runtime-errors";
import type { ConnectorObjectAccess } from "./connector-integration";
import {
  CONNECTOR_TRIGGER_SOURCES,
  connectorTriggerTranslatorsOf,
  recordConnectorSharingChanged,
} from "./connector-trigger-events";
import {
  checkedIntegrationActionDefinition,
  type IntegrationActionImplementation,
  type IntegrationContext,
} from "./integration-implementation";

type TriggerRuntime = Pick<BackofficeRuntimeServices, "objects" | "config">;

/** Every organization's switch for its members' Connector events; see the ADR's decision 5. */
const MEMBERS_CONNECTOR_ACCEPT_ID = "members-connector-events";
const SHARE_ROUTE_PREFIX = "connector-share:";

const eventTypeInput = z
  .string()
  .trim()
  .min(1)
  .describe(
    "A Leyway event type the service offers, from triggers.types, such as message.received.",
  );
const organizationIdInput = z
  .string()
  .trim()
  .min(1)
  .describe("The ID of an organization you are a member of.");

const shareInput = z.strictObject({
  eventType: eventTypeInput,
  organizationId: organizationIdInput,
});
const intervalInput = z.strictObject({
  eventType: eventTypeInput,
  intervalSeconds: z
    .number()
    .int()
    .positive()
    .describe(
      "How often the gateway checks for the event, in seconds, at least the minimum triggers.types reports.",
    ),
});
const subscribeInput = z.strictObject({
  eventType: eventTypeInput,
  idempotencyKey: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .default(() => crypto.randomUUID())
    .describe("Repeat the same key to retry a subscribe without creating a second one."),
});

const subscriptionOutput = z.object({
  eventType: z.string(),
  subscriptionId: z.string(),
  status: z
    .string()
    .nullable()
    .describe("The gateway's status, such as active or paused; null when the gateway lost it."),
  pauseReason: z
    .string()
    .nullable()
    .describe(
      "manual when paused here (triggers.resume starts it again); connection_unavailable means reconnect first.",
    ),
  initialized: z.boolean().nullable(),
  intervalSeconds: z
    .number()
    .nullable()
    .describe(
      "How often the gateway checks for the event, in seconds; null when it pushes the event as it happens.",
    ),
  lastError: z.string().nullable(),
  sharedWith: z.array(z.string()).describe("Organization IDs its events are forwarded into."),
});

const triggerActionDefinitions = {
  types: checkedIntegrationActionDefinition({
    id: "triggers.types",
    label: "List subscribable events",
    description:
      "The Leyway events this connection can deliver once subscribed, such as gmail / message.received. Routes bind to their source and event type. Read /static/skills/connector-triggers/SKILL.md before subscribing or sharing.",
    input: z.strictObject({}),
    output: z.object({
      eventTypes: z.array(
        z.object({
          source: z.string(),
          eventType: z.string(),
          description: z.string(),
          pollInterval: z
            .object({ defaultSeconds: z.number(), minimumSeconds: z.number() })
            .nullable()
            .describe(
              "How often a new subscription checks for the event, and the least triggers.setInterval accepts, in seconds; null when the event is pushed as it happens.",
            ),
        }),
      ),
    }),
  }),
  list: checkedIntegrationActionDefinition({
    id: "triggers.list",
    label: "List subscriptions",
    description:
      "The connection's event subscriptions, with the gateway's status and why it is paused, and the organizations each is shared with.",
    input: z.strictObject({}),
    output: z.object({ subscriptions: z.array(subscriptionOutput) }),
  }),
  subscribe: checkedIntegrationActionDefinition({
    id: "triggers.subscribe",
    label: "Subscribe to an event",
    description:
      "Starts delivering the event for this connection into its owner's scope. Each event is billed, so subscribe only for a workflow that starts from it. Subscribing again returns the existing subscription, which every workflow shares.",
    input: subscribeInput,
    output: z.object({ subscription: subscriptionOutput, created: z.boolean() }),
  }),
  unsubscribe: checkedIntegrationActionDefinition({
    id: "triggers.unsubscribe",
    label: "Unsubscribe from an event",
    description:
      "Stops the event for every workflow that uses it, here and in every organization it is shared with, and stops sharing it. Check which routes start from the event first; pause instead when unsure.",
    input: z.strictObject({ eventType: eventTypeInput }),
    output: z.object({ deleted: z.boolean() }),
  }),
  pause: checkedIntegrationActionDefinition({
    id: "triggers.pause",
    label: "Pause a subscription",
    description:
      "Stops the gateway polling and billing the event, keeping the subscription and its sharing. Events that happen while paused are not delivered later.",
    input: z.strictObject({ eventType: eventTypeInput }),
    output: subscriptionOutput,
  }),
  resume: checkedIntegrationActionDefinition({
    id: "triggers.resume",
    label: "Resume a subscription",
    description: "Starts delivering a paused subscription's event again, from now on.",
    input: z.strictObject({ eventType: eventTypeInput }),
    output: subscriptionOutput,
  }),
  setInterval: checkedIntegrationActionDefinition({
    id: "triggers.setInterval",
    label: "Change how often to check",
    description:
      "Changes how often the gateway checks for a polled event, from its next check. Shorter catches events sooner but checks more often; an event pushed as it happens has no interval.",
    input: intervalInput,
    output: subscriptionOutput,
  }),
  share: checkedIntegrationActionDefinition({
    id: "triggers.share",
    label: "Share events with an organization",
    description:
      "Forwards this connection's events of one type into an organization you are a member of, so its workflows can start from them. Each member's copy stays its own event, with the member as principal. Needs a subscription; the organization can refuse by disabling its members-connector-events forward accept.",
    input: shareInput,
    output: z.object({ shared: z.literal(true), routeId: z.string() }),
  }),
  unshare: checkedIntegrationActionDefinition({
    id: "triggers.unshare",
    label: "Stop sharing events",
    description:
      "Stops forwarding this connection's events of one type into the organization. The subscription stays, so workflows in your own scope keep their events.",
    input: shareInput,
    output: z.object({ unshared: z.boolean() }),
  }),
};

/**
 * The trigger actions of one confirmed Connector account, or none while the flag is off in the
 * owner's scope or its service has no translator. An unpublished action is refused like any
 * unknown one, so the flag decides what is offered, never what is authorized.
 */
export async function connectorTriggerActions({
  runtime,
  context,
  access,
  account,
}: {
  runtime: TriggerRuntime;
  context: IntegrationContext;
  access: ConnectorObjectAccess;
  account: {
    id: string;
    service: string;
    connectionId: string;
    connectionName: string;
  };
}): Promise<IntegrationActionImplementation[]> {
  const executionScope = context.execution.scope;
  const translators = connectorTriggerTranslatorsOf(account.service);
  if (
    executionScope.kind !== "user" ||
    translators.length === 0 ||
    !(await isFeatureEnabledInScope(runtime, executionScope, "connector-triggers"))
  ) {
    return [];
  }
  const scope: BackofficeUserContextScope = executionScope;
  const router = createRouteBackedAutomationRouterRuntime({
    object: context.kernel.scoped("AUTOMATIONS", scope, runtime.objects.automations),
    execution: context.execution,
  });

  function translatorOf(eventType: string) {
    const translator = translators.find((candidate) => candidate.eventType === eventType);
    if (!translator) {
      throw new BackofficeOperationError(
        "invalid_request",
        `${account.service} has no event ${eventType}; triggers.types lists those it has.`,
      );
    }
    return translator;
  }
  function shareRouteId(organizationId: string, eventType: string) {
    return `${SHARE_ROUTE_PREFIX}${organizationId}:${account.service}:${eventType}:${account.connectionId}`;
  }
  /** The organizations each event type is shared with: its enabled share routes. */
  async function sharedWith() {
    const routes = await router.listRoutes();
    return (eventType: string) => {
      const suffix = `:${account.service}:${eventType}:${account.connectionId}`;
      return routes
        .filter(
          (route) =>
            route.enabled && route.id.startsWith(SHARE_ROUTE_PREFIX) && route.id.endsWith(suffix),
        )
        .map((route) => route.id.slice(SHARE_ROUTE_PREFIX.length, -suffix.length));
    };
  }
  async function subscriptions() {
    const response = await access.invoke(
      BACKOFFICE_PERMISSION.connections.read,
      { accountId: account.id },
      () =>
        access.callRoute("GET", "/accounts/:accountId/trigger-subscriptions", {
          pathParams: { accountId: account.id },
        }),
    );
    if (response.type !== "json" || !isSuccessStatus(response.status)) {
      return access.fail(response);
    }
    return response.data.subscriptions;
  }
  type Subscription = Awaited<ReturnType<typeof subscriptions>>[number];
  function describe(
    subscription: Subscription,
    shares: (eventType: string) => string[],
  ): z.output<typeof subscriptionOutput> {
    const eventType =
      translators.find(({ triggerId }) => triggerId === subscription.triggerId)?.eventType ??
      subscription.triggerId;
    return {
      eventType,
      subscriptionId: subscription.id,
      status: subscription.gateway?.status ?? null,
      pauseReason: subscription.gateway?.pauseReason ?? null,
      initialized: subscription.gateway?.initialized ?? null,
      intervalSeconds: subscription.gateway?.intervalSeconds ?? null,
      lastError: subscription.gateway?.lastError ?? null,
      sharedWith: shares(eventType),
    };
  }
  async function requireSubscription(eventType: string) {
    const { triggerId } = translatorOf(eventType);
    const subscription = (await subscriptions()).find(
      (candidate) => candidate.triggerId === triggerId,
    );
    if (!subscription) {
      throw new BackofficeOperationError(
        "invalid_request",
        `This connection has no subscription to ${account.service} / ${eventType}; triggers.subscribe creates one.`,
      );
    }
    return subscription;
  }
  async function updateSubscription(
    eventType: string,
    update: { status: "active" | "paused" } | { intervalSeconds: number },
  ) {
    const subscription = await requireSubscription(eventType);
    const response = await access.invoke(
      BACKOFFICE_PERMISSION.connections.manage,
      { subscriptionId: subscription.id },
      () =>
        access.callRoute("PATCH", "/trigger-subscriptions/:subscriptionId", {
          pathParams: { subscriptionId: subscription.id },
          body: update,
        }),
    );
    if (response.type !== "json" || !isSuccessStatus(response.status)) {
      return access.fail(response);
    }
    return describe(response.data, await sharedWith());
  }
  async function accountAddress() {
    const response = await access.invoke(
      BACKOFFICE_PERMISSION.connections.read,
      { accountId: account.id },
      () =>
        access.callRoute("GET", "/accounts/:accountId/profile", {
          pathParams: { accountId: account.id },
        }),
    );
    return response.type === "json" && isSuccessStatus(response.status)
      ? response.data.profile.email
      : null;
  }
  async function unshare(
    userScope: BackofficeUserContextScope,
    organizationId: string,
    eventType: string,
  ) {
    const route = await router.getRoute({ id: shareRouteId(organizationId, eventType) });
    if (!route?.enabled) {
      return false;
    }
    await router.updateRoute({ id: route.id, enabled: false });
    const membership = await runtime.objects.auth.singleton().commands.getOrganizationMembership({
      organizationId,
      userId: userScope.userId,
    });
    // A former member's organization no longer hears from them.
    if (membership) {
      await recordConnectorSharingChanged(
        runtime.objects.automations.for(organizationScopeOf(membership.organization)).commands,
        {
          organizationScope: organizationScopeOf(membership.organization),
          service: account.service,
          change: {
            userId: userScope.userId,
            connectionId: account.connectionId,
            account: await accountAddress(),
            eventType,
            shared: false,
          },
        },
      );
    }
    return true;
  }

  const actions: Record<keyof typeof triggerActionDefinitions, (input: JsonValue) => unknown> = {
    types: () => ({
      eventTypes: translators.map(({ service, eventType, description, pollInterval }) => ({
        source: service,
        eventType,
        description,
        pollInterval,
      })),
    }),
    list: async () => {
      const [current, shares] = await Promise.all([subscriptions(), sharedWith()]);
      return { subscriptions: current.map((subscription) => describe(subscription, shares)) };
    },
    subscribe: async (input) => {
      const { eventType, idempotencyKey } = subscribeInput.parse(input);
      const translator = translatorOf(eventType);
      const response = await access.invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { accountId: account.id },
        () =>
          access.callRoute("POST", "/accounts/:accountId/trigger-subscriptions", {
            pathParams: { accountId: account.id },
            body: {
              triggerId: translator.triggerId,
              config: translator.config,
              idempotencyKey,
              intervalSeconds: translator.pollInterval?.defaultSeconds ?? null,
            },
          }),
      );
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return access.fail(response);
      }
      return {
        subscription: describe(response.data.subscription, await sharedWith()),
        created: response.data.created,
      };
    },
    unsubscribe: async (input) => {
      const { eventType } = z.strictObject({ eventType: eventTypeInput }).parse(input);
      const subscription = await requireSubscription(eventType);
      const organizations = (await sharedWith())(eventType);
      for (const organizationId of organizations) {
        await unshare(scope, organizationId, eventType);
      }
      const response = await access.invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { subscriptionId: subscription.id },
        () =>
          access.callRoute("DELETE", "/trigger-subscriptions/:subscriptionId", {
            pathParams: { subscriptionId: subscription.id },
          }),
      );
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return access.fail(response);
      }
      return response.data;
    },
    pause: async (input) =>
      await updateSubscription(
        z.strictObject({ eventType: eventTypeInput }).parse(input).eventType,
        { status: "paused" },
      ),
    resume: async (input) =>
      await updateSubscription(
        z.strictObject({ eventType: eventTypeInput }).parse(input).eventType,
        { status: "active" },
      ),
    setInterval: async (input) => {
      const { eventType, intervalSeconds } = intervalInput.parse(input);
      const { pollInterval } = translatorOf(eventType);
      if (!pollInterval) {
        throw new BackofficeOperationError(
          "invalid_request",
          `${account.service} / ${eventType} is pushed as it happens, so it has no interval.`,
        );
      }
      if (intervalSeconds < pollInterval.minimumSeconds) {
        throw new BackofficeOperationError(
          "invalid_request",
          `${account.service} / ${eventType} is checked at most every ${pollInterval.minimumSeconds} seconds.`,
        );
      }
      return await updateSubscription(eventType, { intervalSeconds });
    },
    share: async (input) => {
      const { eventType, organizationId } = shareInput.parse(input);
      await requireSubscription(eventType);
      const membership = await runtime.objects.auth
        .singleton()
        .commands.getOrganizationMembership({ organizationId, userId: scope.userId });
      if (!membership) {
        throw new BackofficeOperationError(
          "invalid_request",
          "Events can only be shared with an organization you are a member of.",
        );
      }
      const organizationScope = organizationScopeOf(membership.organization);
      const organization = runtime.objects.automations.for(organizationScope).commands;
      await ensureMembersAccept(await organization.listForwardAccepts(), organization);
      const routeId = shareRouteId(organizationId, eventType);
      const existing = await router.getRoute({ id: routeId });
      if (existing) {
        await router.updateRoute({ id: routeId, enabled: true });
      } else {
        await router.createRoute(
          shareRoute({
            id: routeId,
            organizationId,
            eventType,
            service: account.service,
            connectionId: account.connectionId,
            connectionName: account.connectionName,
          }),
        );
      }
      if (!existing?.enabled) {
        await recordConnectorSharingChanged(organization, {
          organizationScope,
          service: account.service,
          change: {
            userId: scope.userId,
            connectionId: account.connectionId,
            account: await accountAddress(),
            eventType,
            shared: true,
          },
        });
      }
      return { shared: true, routeId };
    },
    unshare: async (input) => {
      const { eventType, organizationId } = shareInput.parse(input);
      translatorOf(eventType);
      return { unshared: await unshare(scope, organizationId, eventType) };
    },
  };

  return Object.entries(triggerActionDefinitions).map(([name, definition]) => ({
    definition: definition(),
    invoke: async (input) =>
      jsonValueSchema.parse(await actions[name as keyof typeof triggerActionDefinitions](input)),
  }));
}

/**
 * Stops a person's sharing into an organization they no longer belong to. The kernel refuses their
 * forwards already; disabling the routes stops them trying, and shows the person their events are
 * no longer shared.
 */
export async function disableConnectorSharesInto(
  runtime: TriggerRuntime,
  { userScope, organizationId }: { userScope: BackofficeUserContextScope; organizationId: string },
) {
  const router = createRouteBackedAutomationRouterRuntime({
    object: runtime.objects.automations.for(userScope),
    execution: createBackofficeUserExecution({ scope: userScope, userId: userScope.userId }),
  });
  const prefix = `${SHARE_ROUTE_PREFIX}${organizationId}:`;
  for (const route of await router.listRoutes()) {
    if (route.enabled && route.id.startsWith(prefix)) {
      await router.updateRoute({ id: route.id, enabled: false });
    }
  }
}

function organizationScopeOf(organization: {
  organizationId: string;
  jurisdiction: BackofficeOrganizationContextScope["jurisdiction"];
}): BackofficeOrganizationContextScope {
  return {
    kind: "org",
    orgId: organization.organizationId,
    jurisdiction: organization.jurisdiction,
  };
}

/**
 * An organization takes its members' Connector events by default: the first share creates its
 * accept, and an administrator says no by disabling it. A share into a disabled one fails.
 */
async function ensureMembersAccept(
  accepts: AutomationForwardAccept[],
  organization: Pick<AutomationsCommands, "createForwardAccept">,
) {
  const accept = accepts.find(({ id }) => id === MEMBERS_CONNECTOR_ACCEPT_ID);
  if (accept && !accept.enabled) {
    throw new BackofficeOperationError(
      "invalid_request",
      `The organization turned off its members' connected-account events: its forward accept ${MEMBERS_CONNECTOR_ACCEPT_ID} is disabled. An administrator can enable it.`,
    );
  }
  if (!accept) {
    await organization.createForwardAccept({
      id: MEMBERS_CONNECTOR_ACCEPT_ID,
      name: "Members' connected accounts",
      enabled: true,
      from: { kind: "members" },
      matcher: {
        any: CONNECTOR_TRIGGER_SOURCES.map((source) => ({
          path: "$.source",
          op: "eq" as const,
          value: source,
        })),
      },
      description:
        "Takes in the events members share from their connected accounts, such as new Gmail messages. Disable it to stop every member's sharing into this organization.",
    });
  }
}

/** A route in the member's scope forwarding one connection's events of one type, IDs unchanged. */
function shareRoute({
  id,
  organizationId,
  eventType,
  service,
  connectionId,
  connectionName,
}: {
  id: string;
  organizationId: string;
  eventType: string;
  service: string;
  connectionId: string;
  connectionName: string;
}): Omit<AutomationRouteDefinition, "steward" | "metadata" | "nextOccurrenceAt"> {
  return {
    id,
    name: `Share ${service} ${eventType} from ${connectionName}`,
    enabled: true,
    priority: 1000,
    description: `Forwards ${connectionName}'s ${service} / ${eventType} events into organization ${organizationId}. Managed by triggers.share and triggers.unshare.`,
    trigger: {
      kind: "event",
      source: service,
      eventType,
      matcher: { path: "$.subject.connectionId", op: "eq", value: connectionId },
    },
    action: { kind: "forward_event", targetScope: { kind: "org", orgIdTemplate: organizationId } },
  };
}
