import type { AutomationEvent } from "@fragno-dev/backoffice-api/v0/events";
import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import { BACKOFFICE_PERMISSION } from "@fragno-dev/backoffice-api/v0/shared/permissions";
import type {
  BackofficeRootOwner,
  BackofficeScopeIdNames,
} from "@fragno-dev/backoffice-api/v0/shared/scope";

import {
  createGitHubAppFragment,
  type GitHubAppWebhookMeta,
  type GitHubAppFragmentConfig,
} from "@fragno-dev/github-app-fragment";

import {
  authorizeBackofficeFragmentRequest,
  type BackofficeFragmentHttpAccess,
} from "@/backoffice-runtime/fragment-http-authorization";
import type { BackofficeFragmentRuntimeOptions } from "@/backoffice-runtime/fragment-runtime";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";

import { AUTOMATION_SYSTEM_INITIATOR } from "./automation/actors";
import { encodeGitHubRepositoryConnectionId } from "./runtime-tools/families/integrations/github-integration";

export type GitHubConfig = Pick<
  GitHubAppFragmentConfig,
  | "appId"
  | "appSlug"
  | "clientId"
  | "clientSecret"
  | "callbackUrl"
  | "privateKeyPem"
  | "webhookSecret"
  | "webhookDeliveryRetentionMs"
  | "webhookDebug"
  | "apiBaseUrl"
  | "apiVersion"
  | "webBaseUrl"
  | "defaultLinkKey"
  | "tokenCacheTtlSeconds"
  | "webhook"
  | "onRepositoryLinkStatusChanged"
  | "fetch"
>;

export function createGitHubServer(
  config: GitHubConfig,
  runtime: BackofficeFragmentRuntimeOptions,
  kernel: BackofficeKernel,
): ReturnType<typeof createGitHubAppFragment> {
  return createGitHubAppFragment(config, {
    databaseAdapter: runtime.adapters.createAdapter({
      kind: "github",
    }),
    mountRoute: "/api/github",
  }).withMiddleware(async function authorizeGitHubRoutes({ ifMatchesRoute, requestContext }) {
    let access: BackofficeFragmentHttpAccess = null;
    await ifMatchesRoute("POST", "/webhooks", () => {
      access = "public-ingress";
    });
    await ifMatchesRoute("GET", "/webhooks/deliveries/:deliveryId", () => {
      access = BACKOFFICE_PERMISSION.events.read;
    });
    for (const path of [
      "/installations",
      "/installations/:installationId",
      "/installations/:installationId/repos",
      "/repositories/linked",
      "/repositories/:owner/:repo",
      "/repositories/:owner/:repo/pulls",
    ] as const) {
      await ifMatchesRoute("GET", path, () => {
        access = BACKOFFICE_PERMISSION.connections.read;
      });
    }
    await ifMatchesRoute("POST", "/repositories/access-token", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    for (const path of [
      "/installations/:installationId/sync",
      "/installations/:installationId/release",
      "/oauth/start",
      "/oauth/complete",
      "/repositories/link",
      "/repositories/unlink",
      "/repositories/:owner/:repo/link",
      "/repositories/:owner/:repo/unlink",
      // Proxied requests can write, so they need the same authority as reviews and linking.
      "/repositories/:owner/:repo/api",
      "/repositories/:owner/:repo/pulls/:number/reviews",
    ] as const) {
      await ifMatchesRoute("POST", path, () => {
        access = BACKOFFICE_PERMISSION.connections.manage;
      });
    }
    return await authorizeBackofficeFragmentRequest(kernel, requestContext, access, null);
  });
}

export type GitHubFragment = ReturnType<typeof createGitHubServer>;

/**
 * The organization or personal workspace a GitHub App installation is connected to. Its GitHub
 * object keeps the installation's repositories, and its webhooks arrive there.
 */
export type GitHubInstallationOwner = BackofficeRootOwner<BackofficeScopeIdNames>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const toStringValue = (value: unknown) => {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
};

const pickRecord = (value: unknown): Record<string, unknown> | null =>
  isRecord(value) ? value : null;

const githubActor = (payload: Record<string, unknown>, installationId: string) => {
  const sender = pickRecord(payload.sender);
  const senderId = toStringValue(sender?.id);
  if (sender && senderId) {
    return {
      scope: "external" as const,
      source: "github",
      type: "user",
      id: senderId,
      role: "initiator" as const,
    };
  }

  if (installationId) {
    return {
      scope: "external" as const,
      source: "github",
      type: "installation",
      id: installationId,
      role: "initiator" as const,
    };
  }

  return AUTOMATION_SYSTEM_INITIATOR;
};

const githubSubject = (
  scope: GitHubInstallationOwner,
  payload: Record<string, unknown>,
  meta: GitHubAppWebhookMeta,
) => {
  const repository = pickRecord(payload.repository);
  const installation = pickRecord(payload.installation);
  const account = pickRecord(installation?.account);
  const issue = pickRecord(payload.issue);
  const pullRequest = pickRecord(payload.pull_request);

  return {
    scope,
    installationId: meta.installationId,
    ...(account
      ? {
          accountId: toStringValue(account.id),
          accountLogin: toStringValue(account.login) || toStringValue(account.slug),
        }
      : {}),
    ...(repository
      ? {
          connectionId: encodeGitHubRepositoryConnectionId(toStringValue(repository.full_name)),
          repositoryId: toStringValue(repository.id),
          repositoryFullName: toStringValue(repository.full_name),
        }
      : {}),
    ...(issue ? { issueNumber: toStringValue(issue.number) } : {}),
    ...(pullRequest ? { pullRequestNumber: toStringValue(pullRequest.number) } : {}),
  };
};

export const buildGitHubAutomationEvent = ({
  scope,
  event,
  meta,
}: {
  scope: GitHubInstallationOwner;
  event: { name: string; payload: unknown };
  meta: GitHubAppWebhookMeta;
}): AutomationEvent => {
  const payload = isRecord(event.payload) ? event.payload : {};
  const action = meta.action;
  const actor = githubActor(payload, meta.installationId);

  return {
    id: meta.hookId,
    scopeRestriction: null,
    scope,
    source: "github",
    eventType: "webhook.received",
    occurredAt: meta.receivedAt,
    sequence: null,
    payload: {
      deliveryId: meta.deliveryId,
      githubEvent: event.name,
      action,
      installationId: meta.installationId,
      sender: payload.sender ?? null,
      repository: payload.repository ?? null,
      issue: payload.issue ?? null,
      pullRequest: payload.pull_request ?? null,
      raw: payload,
    },
    allocation: UNALLOCATED,
    actors: {
      initiator: actor,
      principal: null,
      delegation: [],
    },
    subject: githubSubject(scope, payload, meta),
    causation: { kind: "origin" },
  };
};
