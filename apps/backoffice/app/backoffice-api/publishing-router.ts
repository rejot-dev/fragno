import { appSlugSchema, type BackofficeApp } from "@leyway/api/v0/apps";
import {
  type AppPublisher,
  backofficePublishingOperations,
  type BackofficePublishingOperationId,
} from "@leyway/api/v0/publishing";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { Hono } from "hono";
import { z } from "zod";

import { createBackofficeSystemExecution } from "@/backoffice-runtime/context";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { assertAppActionContractsEnforceable } from "@/fragno/apps/action-contracts";
import { requireBackofficeAppOperationValue } from "@/fragno/apps/errors";
import {
  type GitHubActionsJob,
  verifyGitHubActionsIdToken,
} from "@/fragno/apps/github-actions-oidc";
import {
  PUBLISHING_AUTOMATION_EVENTS,
  PUBLISHING_AUTOMATION_SOURCE,
} from "@/fragno/backoffice-capabilities/capabilities/auth";
import { publishAppPackage } from "@/fragno/marketplace/app-package-publishing";

import { apiError } from "./api-error";

type PublishingOperations = typeof backofficePublishingOperations;

/**
 * Each operation's implementation, for the app the trusted publisher publishes, and whether it
 * changed anything: only changes are recorded, so a retried release leaves no second trail.
 */
const publishingHandlers: {
  [TId in BackofficePublishingOperationId]: (
    runtime: BackofficeRuntimeServices,
    app: BackofficeApp,
    input: z.output<PublishingOperations[TId]["input"]>,
  ) => Promise<{ output: z.input<PublishingOperations[TId]["output"]>; changed: boolean }>;
} = {
  "app.get": async (_runtime, app) => ({ output: app, changed: false }),
  "app.updateActions": async (runtime, app, { actions }) => {
    try {
      assertAppActionContractsEnforceable(actions);
    } catch (error) {
      throw new BackofficeOperationError(
        "invalid_request",
        error instanceof Error ? error.message : "The actions are invalid.",
      );
    }
    const output = requireBackofficeAppOperationValue(
      await runtime.objects.apps.singleton().commands.publishAppActions({ appId: app.id, actions }),
    );
    return { output, changed: output.changed };
  },
  // An app's releases are published from System scope; the publisher reaches only this app's.
  "packages.publish": async (runtime, app, release) => {
    const { result, workflowCreated } = await publishAppPackage({
      objects: runtime.objects,
      execution: createBackofficeSystemExecution({ kind: "system" }),
      app,
      release,
    });
    // A retry finds the publication it started running or done, and changes nothing.
    return { output: result, changed: workflowCreated };
  },
  "packages.status": async (runtime, app, { workflowInstanceId }) => ({
    output: await runtime.objects.automations.singleton().commands.getMarketplacePublicationStatus({
      workflowInstanceId,
      marketplace: { kind: "app", appId: app.id },
    }),
    changed: false,
  }),
};

/**
 * Marketplace refusals of a release that conflicts with what is published, by name: they cross
 * object RPC, which keeps their name but not their class.
 */
const MARKETPLACE_CONFLICTS = new Set([
  "MarketplaceListingArchivedError",
  "MarketplacePublicationConflictError",
  "MarketplaceVersionTransitionError",
]);

/** Publishers keep repository names lowercase, as GitHub compares them case-insensitively. */
function trustsJob(publisher: AppPublisher, job: GitHubActionsJob): boolean {
  return (
    publisher.repositoryId === job.repositoryId &&
    publisher.repository === job.repository.toLowerCase() &&
    publisher.environment === job.environment
  );
}

/**
 * Serves `/api/v0/publishing/<app slug>/<operationId>` to an app's trusted publishers: CI jobs an
 * administrator trusts to release the app, which authenticate with the identity token their CI
 * issued them for this origin. Every change is recorded as a System event.
 */
export const backofficePublishingRouter = new Hono<{
  Bindings: { runtime: BackofficeRuntimeServices };
}>().post("/:appSlug/:operationId", async (c) => {
  const operationId = c.req.param("operationId");
  if (!Object.hasOwn(backofficePublishingOperations, operationId)) {
    return apiError("not_found", `Unknown publishing operation '${operationId}'.`);
  }
  const id = operationId as BackofficePublishingOperationId;
  const operation = backofficePublishingOperations[id];
  const { runtime } = c.env;

  const bearer = /^Bearer\s+([^\s]+)$/iu.exec(c.req.header("authorization")?.trim() ?? "");
  if (!bearer) {
    return apiError("authentication_failed", "A trusted publisher's identity token is required.");
  }
  const appSlug = appSlugSchema.safeParse(c.req.param("appSlug"));
  const publishing = appSlug.success
    ? await runtime.objects.apps.singleton().commands.getAppPublishing({ slug: appSlug.data })
    : null;
  if (!publishing) {
    return apiError("not_found", `No app is registered as app#${c.req.param("appSlug")}.`);
  }
  const { app, publishers } = publishing;
  // Nothing to verify the token against, so GitHub is not asked for its keys.
  if (publishers.length === 0) {
    return apiError("forbidden", `app#${app.slug} trusts no publishers.`);
  }
  const verified = await verifyGitHubActionsIdToken(bearer[1], new URL(c.req.url).origin);
  if (!verified.ok) {
    return apiError(
      "authentication_failed",
      `The GitHub Actions identity token is invalid: ${verified.reason}`,
    );
  }
  const { job } = verified;
  if (!publishers.some((publisher) => trustsJob(publisher, job))) {
    return apiError(
      "forbidden",
      `app#${app.slug} does not trust GitHub Actions jobs of ${job.repository} (${job.repositoryId}) ${job.environment === null ? "outside an environment" : `in environment ${job.environment}`} to publish it.`,
    );
  }

  const body: unknown = await c.req.json().catch(() => undefined);
  const input = operation.input.safeParse(body);
  if (!input.success) {
    return apiError(
      "invalid_request",
      body === undefined ? "The body must be JSON." : z.prettifyError(input.error),
    );
  }
  // The handler was matched to this operation, and `input` was parsed by its schema.
  const handle = publishingHandlers[id] as (
    runtime: BackofficeRuntimeServices,
    app: BackofficeApp,
    input: unknown,
  ) => Promise<{ output: unknown; changed: boolean }>;
  let result: { output: unknown; changed: boolean };
  try {
    result = await handle(runtime, app, input.data);
  } catch (error) {
    if (error instanceof BackofficeOperationError) {
      return apiError(error.kind, error.message);
    }
    if (error instanceof Error && MARKETPLACE_CONFLICTS.has(error.name)) {
      return apiError("conflict", error.message);
    }
    // Untyped failures still carry messages for the release's log, as in the scoped API.
    return apiError(
      "operation_failed",
      error instanceof Error ? error.message : "The operation failed.",
    );
  }
  const output = operation.output.parse(result.output);

  // Leyway's audit trail of releases no administrator approved: which CI job changed the app, for
  // events.list in System scope. Nothing routes on it. It is best effort: written after the change
  // commits, so a failure in between loses it, and a retry that changed nothing does not record it
  // again. The job's GitHub run log holds the same provenance.
  const event = PUBLISHING_AUTOMATION_EVENTS[id];
  if (event === null || !result.changed) {
    return c.json(output, 200, { "cache-control": "no-store" });
  }
  await runtime.objects.automations.singleton().commands.ingestEvent({
    id: crypto.randomUUID(),
    scopeRestriction: null,
    scope: { kind: "system" },
    source: PUBLISHING_AUTOMATION_SOURCE,
    eventType: event.eventType,
    occurredAt: new Date().toISOString(),
    sequence: null,
    payload: { appId: app.id, publisher: job, result: output },
    allocation: UNALLOCATED,
    actors: {
      initiator: { scope: "internal", type: "app", id: app.id, role: "initiator" },
      principal: null,
      delegation: [],
    },
    subject: null,
    causation: { kind: "origin" },
  });
  return c.json(output, 200, { "cache-control": "no-store" });
});
