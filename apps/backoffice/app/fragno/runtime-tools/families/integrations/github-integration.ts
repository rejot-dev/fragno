import { createRouteCaller } from "@fragno-dev/core/api";
import type {
  IntegrationConnection,
  IntegrationInspection,
  IntegrationSetupProgress,
} from "@leyway/api/v0/integrations";
import { ACTION_HINTS, reachingOutside } from "@leyway/api/v0/shared/action-hints";
import { jsonValueSchema } from "@leyway/api/v0/shared/json";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import type { GitHubRepositoryAccess } from "@fragno-dev/github-app-fragment";

import { authorizedBackofficeObjectHttp } from "@/backoffice-runtime/authorized-object-http";
import { BackofficeUnavailableError } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import type { GitHubFragment, GitHubInstallationOwner } from "@/fragno/github";
import { startGitHubSignIn } from "@/fragno/github-access";

import { isSuccessStatus, throwOnRouteRuntimeError } from "../../runtime-errors";
import { INTEGRATION_CATEGORY } from "./integration-categories";
import { connectionStateOfInspection } from "./integration-events";
import {
  checkedIntegrationActionDefinition,
  type IntegrationContext,
  type IntegrationImplementation,
  executeListedAction,
} from "./integration-implementation";

const GITHUB_CONNECTION_NAMESPACE = "github";
const GITHUB_INTEGRATION_ID = "github";

/** Repositories are addressed by full name, so an agent can name one before it is linked. */
export function encodeGitHubRepositoryConnectionId(fullName: string) {
  return `${GITHUB_CONNECTION_NAMESPACE}#${fullName}`;
}

const githubRepositoryFullNameSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/,
    "GitHub address must be github#owner/repo.",
  );
const githubLinkInputSchema = z.strictObject({
  link: z.literal(true).describe("Link this repository to the workspace."),
});
const githubPullsListInputSchema = z.strictObject({
  state: z.enum(["open", "closed", "all"]).nullable().describe("Null lists open pull requests."),
  perPage: z.number().int().min(1).max(100).nullable().describe("Null uses 30."),
  page: z.number().int().min(1).nullable().describe("Null starts at page 1."),
});
const githubPullsListOutputSchema = z.strictObject({
  pulls: z.array(z.record(z.string(), jsonValueSchema)),
  pageInfo: z.strictObject({ page: z.number(), perPage: z.number() }),
});
const githubPullsListActionDefinition = checkedIntegrationActionDefinition({
  id: "pulls.list",
  label: "List pull requests",
  hints: reachingOutside(ACTION_HINTS.reads),
  description: "List pull requests in this repository through the GitHub App installation.",
  input: githubPullsListInputSchema,
  output: githubPullsListOutputSchema,
});
const githubAccessTokenOutputSchema = z.strictObject({
  token: z.string().describe("Credential; keep it out of logs, files, and replies."),
  expiresAt: z.string(),
});
const githubAccessTokenActionDefinition = checkedIntegrationActionDefinition({
  id: "repository.access-token.create",
  label: "Create repository access token",
  hints: reachingOutside(ACTION_HINTS.adds),
  description:
    "Create a short-lived token that can only read this repository's contents, e.g. to clone it with https://x-access-token:<token>@github.com/owner/repo.git.",
  input: z.strictObject({}),
  output: githubAccessTokenOutputSchema,
});
const githubApiRequestInputSchema = z.strictObject({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z
    .string()
    .describe(
      "GitHub REST path under /repos/{owner}/{repo}, e.g. /issues or /contents/README.md; empty for the repository itself.",
    ),
  query: z.record(z.string(), z.string()).nullable().describe("Null sends no query string."),
  body: jsonValueSchema.describe("JSON request body; null sends none."),
});
const githubApiRequestOutputSchema = z.strictObject({
  status: z
    .number()
    .int()
    .describe("GitHub's HTTP status; error statuses are returned, not thrown."),
  headers: z
    .record(z.string(), z.string())
    .describe("Only link (pagination) and x-ratelimit-* headers."),
  body: jsonValueSchema,
});
const githubApiRequestActionDefinition = checkedIntegrationActionDefinition({
  id: "api.request",
  label: "Call the GitHub REST API",
  hints: reachingOutside(ACTION_HINTS.changes),
  description:
    "Send a GitHub REST API request about this repository, using the app's installation permissions restricted to this repository. Paths outside /repos/{owner}/{repo} are rejected.",
  input: githubApiRequestInputSchema,
  output: githubApiRequestOutputSchema,
});
const githubDeliveryGetInputSchema = z.strictObject({
  deliveryId: z
    .string()
    .trim()
    .min(1)
    .describe("GitHub's delivery ID, the deliveryId of a github.webhook.received event."),
});
const githubDeliveryOutputSchema = z.strictObject({
  deliveryId: z.string(),
  event: z.string(),
  action: z.string().nullable(),
  installationId: z.string(),
  receivedAt: z.string(),
  payload: z.record(z.string(), jsonValueSchema).describe("The body GitHub sent."),
});
const githubDeliveryGetActionDefinition = checkedIntegrationActionDefinition({
  id: "delivery.get",
  label: "Read webhook delivery",
  hints: ACTION_HINTS.reads,
  description:
    "Read a GitHub webhook delivery this workspace received, with the body GitHub sent. Stored github.webhook.received events omit it. Deliveries are kept for a week after they are processed.",
  input: githubDeliveryGetInputSchema,
  output: githubDeliveryOutputSchema,
});
const githubRepositoryReadCheck = { id: "pulls.read", label: "Read pull requests" };

type GitHubCallRoute = ReturnType<typeof createRouteCaller<GitHubFragment>>;
type GitHubRouteResponse = Awaited<ReturnType<GitHubCallRoute>>;

function parseGitHubAddress(localId: string) {
  const fullName = githubRepositoryFullNameSchema.parse(localId);
  const slash = fullName.indexOf("/");
  return { fullName, owner: fullName.slice(0, slash), repo: fullName.slice(slash + 1) };
}

function inspectGitHubRepository(access: GitHubRepositoryAccess): IntegrationInspection {
  if (access.status !== "reachable") {
    return {
      configuration: { status: "missing", missingFields: ["link"] },
      authorization: { status: "missing" },
      checks: [
        {
          ...githubRepositoryReadCheck,
          status: "not-checked",
          reason: "The GitHub App cannot reach this repository.",
        },
      ],
      nextSteps: [
        "Run integrations.setup to grant the GitHub App access to this repository and link it.",
      ],
    };
  }
  const active = access.installation.status === "active";
  const linked = access.repository.linked;
  return {
    configuration: linked
      ? { status: "configured" }
      : { status: "missing", missingFields: ["link"] },
    authorization: { status: active ? "available" : "missing" },
    checks: [
      {
        ...githubRepositoryReadCheck,
        status: "not-checked",
        reason: linked
          ? "No retained live repository check is available."
          : "Link the repository before checking access.",
      },
    ],
    nextSteps: [
      ...(active
        ? []
        : [
            `The GitHub App installation is ${access.installation.status}; restore it in GitHub's installation settings.`,
          ]),
      ...(linked ? [] : ["Run integrations.setup to link this repository."]),
    ],
  };
}

/**
 * Each linked repository is a connection; the GitHub App installation that reaches it is shared
 * authorization. Repository access is granted on GitHub, never through Backoffice input.
 */
export function createGitHubIntegration({
  runtime,
  nowEpochMs,
}: {
  runtime: Pick<BackofficeRuntimeServices, "objects" | "config">;
  nowEpochMs: () => number;
}): IntegrationImplementation {
  /** GitHub App installations belong to organizations and personal workspaces. */
  function installationOwner(context: IntegrationContext): GitHubInstallationOwner | null {
    const scope = context.execution.scope;
    return scope.kind === "org" || scope.kind === "user" ? scope : null;
  }

  function isGitHubAvailable() {
    return runtime.config.bindings.github && runtime.config.bindings.githubWebhookRouter;
  }

  /** Why GitHub cannot serve this scope, or null; a missing app configuration is not an error. */
  async function unavailableReason(context: IntegrationContext): Promise<string | null> {
    if (!installationOwner(context)) {
      return "GitHub repositories belong to organizations and personal workspaces.";
    }
    if (!isGitHubAvailable()) {
      return "The GitHub object bindings are unavailable.";
    }
    if (!(await runtime.objects.githubWebhookRouter.singleton().commands.isAppConfigured())) {
      return "The GitHub App is not configured for this environment.";
    }
    return null;
  }

  function createGitHubAccess(context: IntegrationContext) {
    const scopeOwner = installationOwner(context);
    if (!scopeOwner || !isGitHubAvailable()) {
      throw new BackofficeUnavailableError(
        "GitHub integration requires an organization or personal workspace with the GitHub App bindings.",
      );
    }
    // The function declarations below do not see the check's narrowing.
    const owner = scopeOwner;
    const object = context.kernel.scoped("GITHUB", owner, runtime.objects.github);
    const transport = authorizedBackofficeObjectHttp(object.http, context.execution);
    const callRoute = createRouteCaller<GitHubFragment>({
      baseUrl: "https://github.do",
      mountRoute: "/api/github",
      fetch: async (request) => {
        // The fragment is configured lazily from environment secrets on first use.
        await object.commands.ensureAdminConfig();
        return await transport.fetch(request);
      },
    });

    function invoke<TResult>(
      operation: BackofficePermissionRequirement,
      resource: Record<string, string>,
      execute: () => Promise<TResult>,
    ) {
      return context.kernel.invoke({
        execution: context.execution,
        operation,
        resource: { capabilityId: "github", ...resource },
        execute,
      });
    }

    function fail(response: GitHubRouteResponse): never {
      return throwOnRouteRuntimeError(response, {
        runtimeLabel: "GitHub integration",
        label: "GitHub source operation",
      });
    }

    function repositoryPath(fullName: string) {
      const slash = fullName.indexOf("/");
      return { owner: fullName.slice(0, slash), repo: fullName.slice(slash + 1) };
    }

    async function repositoryAccess(fullName: string): Promise<GitHubRepositoryAccess> {
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.read,
        { repository: fullName },
        () =>
          callRoute("GET", "/repositories/:owner/:repo", { pathParams: repositoryPath(fullName) }),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return response.data;
      }
      return fail(response);
    }

    /** Sync asks GitHub for the installation's current repositories, so checks see new grants. */
    async function readRepositoryAccess(
      fullName: string,
      { sync }: { sync: boolean },
    ): Promise<GitHubRepositoryAccess> {
      const access = await repositoryAccess(fullName);
      if (!sync || access.status !== "not-granted" || access.installation.status !== "active") {
        return access;
      }
      const installationId = access.installation.id;
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { installationId },
        () =>
          callRoute("POST", "/installations/:installationId/sync", {
            pathParams: { installationId },
          }),
      );
      if (!(response.type === "json" && isSuccessStatus(response.status))) {
        fail(response);
      }
      return await repositoryAccess(fullName);
    }

    async function linkRepository(fullName: string) {
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { repository: fullName },
        () =>
          callRoute("POST", "/repositories/:owner/:repo/link", {
            pathParams: repositoryPath(fullName),
            body: {},
          }),
      );
      if (!(response.type === "json" && isSuccessStatus(response.status))) {
        fail(response);
      }
    }

    async function unlinkRepository(fullName: string) {
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { repository: fullName },
        () =>
          callRoute("POST", "/repositories/:owner/:repo/unlink", {
            pathParams: repositoryPath(fullName),
            body: {},
          }),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return response.data.status;
      }
      return fail(response);
    }

    async function linkedRepositories() {
      const response = await invoke(BACKOFFICE_PERMISSION.connections.read, {}, () =>
        callRoute("GET", "/repositories/linked"),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return response.data;
      }
      return fail(response);
    }

    /**
     * The link the user last got to grant access on one account and the repositories it links: a
     * GitHub sign-in, or the install it led to. Both are bound to the user who must complete them.
     */
    async function pendingGrant(userId: string, account: string) {
      const router = runtime.objects.githubWebhookRouter.singleton().commands;
      return await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { owner: account },
        async () => {
          const signIn = await router.getPendingRepositorySignIn(userId, owner, account);
          if (signIn) {
            return { url: signIn.authorizationUrl, repositories: signIn.repositories };
          }
          const install = await router.getPendingInstall(userId, owner, account);
          return install && { url: install.installUrl, repositories: install.repositories };
        },
      );
    }

    /**
     * A GitHub sign-in that links the repository through an installation the user reaches on its
     * account, or installs the app there. The user's unfinished sign-in for the account is resumed.
     */
    async function requestGrant(userId: string, fullName: string) {
      const router = runtime.objects.githubWebhookRouter.singleton().commands;
      return await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { repository: fullName },
        async () => {
          const pending = await router.addRepositoryToPendingSignIn(userId, owner, fullName);
          if (pending) {
            return pending.authorizationUrl;
          }
          const started = await startGitHubSignIn({
            router,
            callRoute,
            userId,
            owner,
            purpose: {
              kind: "repositories",
              request: {
                owner: fullName.slice(0, fullName.indexOf("/")),
                repositories: [fullName],
              },
            },
            returnTo: "",
            // An agent asks, so no browser origin waits for GitHub's return.
            startedOn: null,
          });
          if (!started.ok) {
            throw new BackofficeUnavailableError(started.message);
          }
          return started.authorizationUrl;
        },
      );
    }

    function listPulls(
      owner: string,
      repo: string,
      query: { state: string; perPage: string; page: string },
    ) {
      return invoke(
        BACKOFFICE_PERMISSION.connections.read,
        { repository: `${owner}/${repo}` },
        () =>
          callRoute("GET", "/repositories/:owner/:repo/pulls", {
            pathParams: { owner, repo },
            query,
          }),
      );
    }

    async function createAccessToken(fullName: string) {
      const access = await repositoryAccess(fullName);
      if (access.status !== "reachable" || !access.repository.linked) {
        throw new BackofficeUnavailableError(
          `${fullName} is not linked to this workspace. Run integrations.setup first.`,
        );
      }
      const repoId = access.repository.id;
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.read,
        { repository: fullName },
        () => callRoute("POST", "/repositories/access-token", { body: { repoId } }),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return { token: response.data.token, expiresAt: response.data.expiresAt };
      }
      return fail(response);
    }

    async function requestApi(
      fullName: string,
      request: z.output<typeof githubApiRequestInputSchema>,
    ) {
      const response = await invoke(
        BACKOFFICE_PERMISSION.connections.manage,
        { repository: fullName, method: request.method },
        () =>
          callRoute("POST", "/repositories/:owner/:repo/api", {
            pathParams: repositoryPath(fullName),
            body: { ...request, query: request.query ?? {} },
          }),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return githubApiRequestOutputSchema.parse(response.data);
      }
      return fail(response);
    }

    async function delivery(deliveryId: string) {
      const response = await invoke(BACKOFFICE_PERMISSION.events.read, { deliveryId }, () =>
        callRoute("GET", "/webhooks/deliveries/:deliveryId", { pathParams: { deliveryId } }),
      );
      if (response.type === "json" && isSuccessStatus(response.status)) {
        return githubDeliveryOutputSchema.parse(response.data);
      }
      if (response.type === "error" && response.error.code === "WEBHOOK_DELIVERY_NOT_FOUND") {
        throw new Error(
          `GitHub delivery ${deliveryId} was not received or has expired; deliveries are kept for a week after they are processed.`,
        );
      }
      return fail(response);
    }

    return {
      delivery,
      createAccessToken,
      requestApi,
      readRepositoryAccess,
      linkRepository,
      unlinkRepository,
      linkedRepositories,
      pendingGrant,
      requestGrant,
      listPulls,
    };
  }

  return {
    connectionIds: [{ kind: "namespace", namespace: GITHUB_CONNECTION_NAMESPACE }],
    setup: {
      kind: "supported",
      async run(context, { localId, operation }) {
        const { fullName, owner } = parseGitHubAddress(localId);
        const connectionId = encodeGitHubRepositoryConnectionId(fullName);
        const unavailable = await unavailableReason(context);
        if (unavailable !== null) {
          return { status: "blocked", connectionId, reason: unavailable };
        }
        const github = createGitHubAccess(context);
        const access = await github.readRepositoryAccess(fullName, { sync: true });
        if (operation.kind === "input") {
          githubLinkInputSchema.parse(operation.input);
        }
        if (access.status === "reachable") {
          if (access.installation.status !== "active") {
            return {
              status: "blocked",
              connectionId,
              reason: `The GitHub App installation on ${owner} is ${access.installation.status}. Restore it in GitHub's installation settings, then run setup again.`,
            };
          }
          if (access.repository.linked || operation.kind === "input") {
            await github.linkRepository(fullName);
            return { status: "ready", connectionId };
          }
          return {
            status: "needs-input",
            connectionId,
            instructions: `The GitHub App can reach ${fullName}. Submit { "link": true } to link it to this workspace.`,
            inputSchema: z.toJSONSchema(githubLinkInputSchema, { io: "input" }),
            secretFields: [],
          };
        }
        const principal = context.execution.actors.principal;
        const userId = principal?.type === "user" ? principal.id : null;
        const authorization = (authorizationUrl: string): IntegrationSetupProgress => ({
          status: "needs-authorization",
          connectionId,
          instructions: `Open the link to grant the GitHub App access to ${fullName}. GitHub asks the user to sign in and, where needed, to install the app on ${owner} or add the repository to its installation. Returning to Backoffice links ${fullName}, or says why it cannot; then run setup again to confirm.`,
          authorizationUrl,
        });
        if (operation.kind === "check") {
          const pending = userId === null ? null : await github.pendingGrant(userId, owner);
          if (pending?.repositories.includes(fullName)) {
            return authorization(pending.url);
          }
          return {
            status: "needs-input",
            connectionId,
            instructions:
              access.status === "not-installed"
                ? `The GitHub App is not installed on ${owner} for this workspace. Submit { "link": true } for a GitHub link that links ${fullName} through an installation the user already has on ${owner}, or installs the app there.`
                : `The GitHub App installation on ${owner} cannot reach ${fullName}. Submit { "link": true } to get a GitHub link where the user adds it; returning from GitHub links it.`,
            inputSchema: z.toJSONSchema(githubLinkInputSchema, { io: "input" }),
            secretFields: [],
          };
        }
        if (userId === null) {
          return {
            status: "blocked",
            connectionId,
            reason:
              "Granting GitHub access requires a signed-in user, because GitHub returns the installation to the user who started it.",
          };
        }
        return authorization(await github.requestGrant(userId, fullName));
      },
    },
    reconfigure: {
      kind: "unsupported",
      reason:
        "GitHub repository access is changed in the GitHub App's installation settings, not through Backoffice.",
    },
    disconnect: {
      kind: "supported",
      async run(context, { localId }) {
        const { fullName } = parseGitHubAddress(localId);
        const connectionId = encodeGitHubRepositoryConnectionId(fullName);
        if ((await unavailableReason(context)) !== null) {
          return { connectionId, status: "not-configured" };
        }
        const unlinked = await createGitHubAccess(context).unlinkRepository(fullName);
        return {
          connectionId,
          status: unlinked === "unlinked" ? "disconnected" : "not-configured",
        };
      },
    },
    async discover(context) {
      const unavailable = await unavailableReason(context);
      return [
        {
          id: GITHUB_INTEGRATION_ID,
          label: "GitHub",
          description:
            "GitHub repositories reached through this workspace's GitHub App installations. Each linked repository is one connection, addressed as github#owner/repo.",
          iconUrl: null,
          categories: [INTEGRATION_CATEGORY.developerTools],
          connectionCardinality: "multiple",
          availability:
            unavailable === null
              ? { status: "available" }
              : { status: "unavailable", reason: unavailable },
          setupTargets: [],
          automationEvents: [{ source: "github", eventType: "webhook.received" }],
        },
      ];
    },
    async list(context, cursor) {
      if (cursor !== null) {
        throw new Error("GitHub integration listing cursor is invalid.");
      }
      if ((await unavailableReason(context)) !== null) {
        return { connections: [], cursor: null };
      }
      const repositories = await createGitHubAccess(context).linkedRepositories();
      return {
        connections: repositories.map(
          (repository): IntegrationConnection & { configuration: { status: "configured" } } => ({
            connectionId: encodeGitHubRepositoryConnectionId(repository.fullName),
            integrationId: GITHUB_INTEGRATION_ID,
            name: repository.fullName,
            authMethod: "app-installation",
            ...inspectGitHubRepository({
              status: "reachable",
              // Linked listing only returns repositories of active installations.
              installation: { id: repository.installationId, status: "active" },
              repository: { id: repository.id, linked: true },
            }),
            configuration: { status: "configured" },
          }),
        ),
        cursor: null,
      };
    },
    async resolve(context, localId) {
      const { fullName, owner, repo } = parseGitHubAddress(localId);
      const identity = {
        connectionId: encodeGitHubRepositoryConnectionId(fullName),
        integrationId: GITHUB_INTEGRATION_ID,
        name: fullName,
        authMethod: "app-installation",
      } as const;
      const access = createGitHubAccess(context);
      async function inspect() {
        return inspectGitHubRepository(
          await access.readRepositoryAccess(fullName, { sync: false }),
        );
      }
      return {
        identity,
        inspect,
        state: async () => connectionStateOfInspection(await inspect()),
        details: async () => ({ kind: "native" }),
        // Repository access changes in the GitHub App installation, not through a replacement.
        settings: async () => null,
        instructions: null,
        profile: null,
        execute: executeListedAction,
        async actions() {
          return [
            {
              definition: githubPullsListActionDefinition(),
              async invoke(input) {
                const values = githubPullsListInputSchema.parse(input);
                const response = await access.listPulls(owner, repo, {
                  state: values.state ?? "open",
                  perPage: String(values.perPage ?? 30),
                  page: String(values.page ?? 1),
                });
                if (response.type === "json" && isSuccessStatus(response.status)) {
                  return githubPullsListOutputSchema.parse(response.data);
                }
                return throwOnRouteRuntimeError(response, {
                  runtimeLabel: "GitHub integration",
                  label: "GitHub pull request listing",
                });
              },
            },
            {
              definition: githubAccessTokenActionDefinition(),
              async invoke(input) {
                z.strictObject({}).parse(input);
                return await access.createAccessToken(fullName);
              },
            },
            {
              definition: githubApiRequestActionDefinition(),
              async invoke(input) {
                return await access.requestApi(fullName, githubApiRequestInputSchema.parse(input));
              },
            },
            {
              definition: githubDeliveryGetActionDefinition(),
              async invoke(input) {
                return await access.delivery(githubDeliveryGetInputSchema.parse(input).deliveryId);
              },
            },
          ];
        },
        async verify() {
          const inspection = await inspect();
          if (inspection.configuration.status === "missing") {
            return inspection;
          }
          const response = await access.listPulls(owner, repo, {
            state: "open",
            perPage: "1",
            page: "1",
          });
          const passed = response.type === "json" && isSuccessStatus(response.status);
          return {
            ...inspection,
            checks: [
              {
                ...githubRepositoryReadCheck,
                status: passed ? "passed" : "failed",
                checkedAt: new Date(nowEpochMs()).toISOString(),
                message: passed
                  ? `GitHub returned pull requests for ${fullName}.`
                  : `GitHub pull request listing for ${fullName} failed (HTTP ${response.status}).`,
              },
            ],
          };
        },
      };
    },
  };
}
