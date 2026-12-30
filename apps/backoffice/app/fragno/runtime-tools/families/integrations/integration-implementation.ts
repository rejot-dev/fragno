import type { ApiAuthStatus, ApiConnection, WebhookEndpoint } from "@fragno-dev/api-fragment/types";
import type { McpAuthStatus } from "@fragno-dev/mcp-fragment/types";
import type {
  IntegrationAuthMethod,
  IntegrationAction,
  IntegrationConnection,
  IntegrationConnectionPage,
  IntegrationConnectionSettings,
  IntegrationDisconnectResult,
  IntegrationInspection,
  IntegrationOverview,
  IntegrationSetupProgress,
} from "@leyway/api/v0/integrations";
import type { ActionHints } from "@leyway/api/v0/shared/action-hints";
import type { JsonValue } from "@leyway/api/v0/shared/json";
import { z } from "zod";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";

import type { IntegrationConnectionNamespace } from "./integration-connections";
import type { IntegrationSetupOperation } from "./integration-contracts";
import type {
  IntegrationConnectionProfile,
  IntegrationConnectionState,
} from "./integration-events";

/** Implementations receive established execution authority, never caller-selected ownership. */
export type IntegrationContext = {
  execution: BackofficeExecutionContext;
  kernel: BackofficeKernel;
};

/**
 * Exact names can share a namespace; a namespace claim owns all of its source-local addresses. A
 * new namespace must first be given a kind, so the Integrations views show its connections.
 */
export type IntegrationConnectionIdClaim =
  | { kind: "exact"; connectionId: `${IntegrationConnectionNamespace}#${string}` }
  | { kind: "namespace"; namespace: IntegrationConnectionNamespace };

/** Action handlers capture the resolved connection and authority for this request, not a retained handle. */
export interface IntegrationActionImplementation {
  readonly definition: IntegrationAction;

  /**
   * Validate against the live input/output contracts and enforce action-specific authorization.
   * The tool establishes JSON representability, not action shape. Binary inputs are schema-declared
   * byte arrays converted privately; native objects never cross the public API. No-payload results
   * are null. Publishing an action definition never authorizes its invocation. Unchecked actions
   * skip validation; the facade runs them only when the caller opts in.
   */
  invoke(input: JsonValue): Promise<JsonValue>;
}

/**
 * Every Object activation evaluates the integration modules, so a checked action converts its
 * contracts to JSON Schema when it is first listed or invoked, then reuses that definition.
 */
export function checkedIntegrationActionDefinition(action: {
  id: string;
  label: string;
  hints: ActionHints;
  description: string;
  input: z.ZodType;
  output: z.ZodType;
}): () => IntegrationAction {
  let definition: IntegrationAction | null = null;
  return () =>
    (definition ??= {
      id: action.id,
      label: action.label,
      hints: action.hints,
      description: action.description,
      validation: { kind: "checked" },
      inputSchema: z.toJSONSchema(action.input, { io: "input" }),
      outputSchema: z.toJSONSchema(action.output, { io: "output" }),
    });
}

/**
 * Source-owned facts Backoffice's read-only connection views show beside the inspection. Values
 * come from the sources' sanitized reads, so they never contain secrets. Null means the source has
 * nothing stored at the address.
 */
export type IntegrationConnectionDetails =
  | { kind: "api"; connection: ApiConnection | null; authStatus: ApiAuthStatus | null }
  | { kind: "webhook"; endpoint: WebhookEndpoint | null; publicUrl: string | null }
  | {
      kind: "mcp";
      server: {
        endpointUrl: string;
        tools: { name: string; title: string | null; description: string }[] | null;
        profile: IntegrationConnectionProfile;
      } | null;
      authStatus: McpAuthStatus | null;
    }
  | {
      kind: "connector";
      projectId: string;
      providerConfigId: string;
      connectionName: string;
      accountId: string | null;
    }
  // A person's email address; a paused one stays theirs and receives nothing. `sending` is this
  // month's emails against the person's limit, null without Billing.
  | {
      kind: "email";
      mailbox: { address: string; paused: boolean; sendingSuspended: boolean } | null;
      sending: { used: number; limit: number | null } | null;
    }
  // Native services without a page of their own say in a sentence how they work and change.
  | { kind: "summary"; summary: string }
  // Native services are managed on their own Backoffice pages.
  | { kind: "native" };

/** Resolution binds authority without forcing configuration inspection or a live check before every action. */
export interface ResolvedIntegrationConnection {
  readonly identity: Pick<
    IntegrationConnection,
    "connectionId" | "integrationId" | "name" | "authMethod"
  >;
  inspect(): Promise<IntegrationInspection>;
  /** The state this source's integrations.connection.* events report for the connection now. */
  state(): Promise<IntegrationConnectionState>;
  details(): Promise<IntegrationConnectionDetails>;
  settings(): Promise<IntegrationConnectionSettings>;
  /**
   * The service's own guidance on using the connection, or null. The service writes it, so readers
   * must be told whose words they are.
   */
  readonly instructions: string | null;
  /** How the service presents itself, or null for one that says nothing of itself. */
  readonly profile: IntegrationConnectionProfile | null;
  actions(): Promise<readonly IntegrationActionImplementation[]>;
  /**
   * Runs one action, called on the connection. Most sources run it from `actions()` with
   * `executeListedAction`; a source whose service checks input against the same published
   * contracts can skip listing them.
   */
  execute(
    this: ResolvedIntegrationConnection,
    request: IntegrationActionRequest,
  ): Promise<JsonValue>;
  verify(): Promise<IntegrationInspection>;
}

export type IntegrationActionRequest = { actionId: string; input: JsonValue; unchecked: boolean };

/** Runs the connection's listed action, refusing an unchecked one unless the caller opted in. */
export async function executeListedAction(
  this: ResolvedIntegrationConnection,
  { actionId, input, unchecked }: IntegrationActionRequest,
): Promise<JsonValue> {
  const action = (await this.actions()).find((action) => action.definition.id === actionId);
  if (!action) {
    throw new BackofficeOperationError("not_found", "Integrations action not found.");
  }
  const { validation } = action.definition;
  if (validation.kind === "unchecked" && !unchecked) {
    throw new BackofficeOperationError(
      "invalid_request",
      `Action '${actionId}' is unchecked: ${validation.reason} Pass unchecked: true to run it without validation.`,
    );
  }
  return await action.invoke(input);
}

/** The API and MCP Fragments store the same auth mode names. */
export function authMethodOfFragmentAuthMode(authMode: string): IntegrationAuthMethod {
  switch (authMode) {
    case "none":
    case "bearer":
    case "basic":
    case "oauth":
      return authMode;
    case "client_credentials":
      return "client-credentials";
    case "apiKey":
    case "apiKeys":
      return "api-key";
    default:
      throw new Error(`Fragment auth mode '${authMode}' is unsupported.`);
  }
}

/** Lifecycle support is explicit; private state and validation schemas stay with the owning source. */
export type IntegrationCapability<TRun> =
  | { kind: "unsupported"; reason: string }
  | { kind: "supported"; run: TRun };

type IntegrationProgressRun = (
  context: IntegrationContext,
  input: { localId: string; operation: IntegrationSetupOperation },
) => Promise<IntegrationSetupProgress>;

/** A scoped connection source can expose several services without allocating facade-owned bindings. */
export interface IntegrationImplementation {
  readonly connectionIds: readonly IntegrationConnectionIdClaim[];
  /** Brings an address to ready without replacing stored configuration or credentials. */
  readonly setup: IntegrationCapability<IntegrationProgressRun>;
  /** Replaces an existing connection's configuration or credentials; a missing one needs setup. */
  readonly reconfigure: IntegrationCapability<IntegrationProgressRun>;
  /** Removes source-owned configuration and credentials; the address remains valid for setup. */
  readonly disconnect: IntegrationCapability<
    (
      context: IntegrationContext,
      input: { localId: string },
    ) => Promise<IntegrationDisconnectResult>
  >;

  discover(context: IntegrationContext): Promise<readonly IntegrationOverview[]>;
  /** Lists only this source's connections; the registry reports sources that fail to list. */
  list(
    context: IntegrationContext,
    cursor: string | null,
  ): Promise<Omit<IntegrationConnectionPage, "unavailableSources">>;
  resolve(context: IntegrationContext, localId: string): Promise<ResolvedIntegrationConnection>;
}
