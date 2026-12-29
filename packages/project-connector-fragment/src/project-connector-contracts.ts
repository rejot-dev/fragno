import { z } from "zod";

/** Only HTTP(S) URLs can be used as OAuth return destinations. */
export const projectConnectorHttpUrlSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
}, "Expected an HTTP(S) URL without embedded credentials");

/** A connection becomes usable only after the gateway confirms its account ID. */
export const projectConnectorConnectionStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("initiated") }),
  z.object({ status: z.literal("connected"), connectedAccountId: z.string().min(1) }),
  z.object({
    status: z.literal("failed"),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
  }),
  z.object({ status: z.literal("expired") }),
]);

/** Persisted connection lifecycle; provider credentials never enter this fragment. */
export type ProjectConnectorConnectionState = z.infer<typeof projectConnectorConnectionStateSchema>;

/** Mirrors the gateway's alias rule so invalid names fail here with a usable message. */
const projectConnectorConnectionNameSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]*$/,
    "Connection names may only contain lowercase letters, digits, underscores, and hyphens, and must start with a letter or digit",
  )
  .describe("Lowercase letters, digits, underscores, and hyphens; starts with a letter or digit.");

/** Named selectors preserve exact source identity; user ownership comes only from authentication. */
export const projectConnectorNamedConnectionSchema = z.strictObject({
  projectId: z.string().min(1),
  providerConfigId: z.string().min(1),
  connectionName: projectConnectorConnectionNameSchema,
});

const projectConnectorReplaceSchema = z
  .boolean()
  .optional()
  .describe(
    "Delete the name's earlier requests; confirming this one then replaces the name's other accounts.",
  );

/** Select exactly one provider and name every connection explicitly. */
export const projectConnectorConnectInputSchema = z.union([
  z.strictObject({
    service: z.string().regex(/^[a-z0-9_-]+$/),
    connectionName: projectConnectorNamedConnectionSchema.shape.connectionName,
    returnUri: projectConnectorHttpUrlSchema,
    replace: projectConnectorReplaceSchema,
  }),
  z.strictObject({
    providerConfigId: projectConnectorNamedConnectionSchema.shape.providerConfigId,
    connectionName: projectConnectorNamedConnectionSchema.shape.connectionName,
    returnUri: projectConnectorHttpUrlSchema,
    replace: projectConnectorReplaceSchema,
  }),
]);

/** Public connection request projection, including its verified lifecycle. */
export const projectConnectorConnectionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  providerConfigId: z.string(),
  externalUserId: z.string(),
  service: z.string(),
  connectionName: projectConnectorNamedConnectionSchema.shape.connectionName,
  authorizationUrl: projectConnectorHttpUrlSchema,
  expiresAt: z.string(),
  state: projectConnectorConnectionStateSchema,
});

/** Stored account selectors bind actions to a specific product user and provider. */
export const projectConnectorAccountSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  providerConfigId: z.string(),
  externalUserId: z.string(),
  service: z.string(),
  connectionName: projectConnectorNamedConnectionSchema.shape.connectionName,
});

/** Missing named requests remain JSON results rather than empty HTTP responses. */
export const projectConnectorNamedRequestSchema = z.strictObject({
  request: projectConnectorConnectionSchema.nullable(),
});

/** One page of a user's saved requests, across all names. */
export const projectConnectorConnectionRequestsSchema = z.object({
  requests: z.array(projectConnectorConnectionSchema),
  cursor: z.string().nullable(),
  hasNextPage: z.boolean(),
});

/** Missing named accounts remain JSON results rather than empty HTTP responses. */
export const projectConnectorNamedAccountSchema = z.strictObject({
  account: projectConnectorAccountSchema.nullable(),
});

/** Whether the name had a request or an account to delete. */
export const projectConnectorConnectionDeletionSchema = z.strictObject({ deleted: z.boolean() });

/** Account pagination is owned by the fragment rather than the provider gateway. */
export const projectConnectorAccountsSchema = z.object({
  accounts: z.array(projectConnectorAccountSchema),
  cursor: z.string().nullable(),
  hasNextPage: z.boolean(),
});

/**
 * How the gateway's catalog presents a provider. Categories are ordered most specific first, so the
 * first one is the provider's primary category.
 */
export const projectConnectorProviderCatalogSchema = z.object({
  displayName: z.string(),
  description: z.string().nullable(),
  iconUrl: projectConnectorHttpUrlSchema.nullable(),
  categories: z.array(z.object({ id: z.string().min(1), displayName: z.string() })),
});

/**
 * Every provider the gateway's catalog lists, whether or not this project configured it. Only a
 * configured provider can be connected; see `/provider-configs`.
 */
export const projectConnectorProvidersSchema = z.object({
  providers: z.array(
    projectConnectorProviderCatalogSchema.extend({
      service: z.string().min(1),
      /** How the provider authenticates, e.g. oauth2, api_key, or custom_credential. */
      authTypes: z.array(z.string().min(1)),
    }),
  ),
});

/** One project OAuth configuration as the gateway describes it, without its action IDs. */
const projectConnectorProviderConfigSchema = z.object({
  id: z.string().min(1),
  service: z.string().min(1),
  displayName: z.string(),
  callbackUrl: projectConnectorHttpUrlSchema,
  effectiveScopes: z.array(z.string().min(1)),
  proxyAvailable: z.boolean(),
});

function projectConnectorUniqueProviderConfigsSchema<
  TConfig extends z.ZodObject<{ id: z.ZodString }>,
>(config: TConfig) {
  return z
    .object({ projectId: z.string().min(1), providerConfigs: z.array(config) })
    .refine(
      ({ providerConfigs }) =>
        new Set(providerConfigs.map((config) => config.id)).size === providerConfigs.length,
      "Provider configuration IDs must be unique",
    );
}

/** The gateway's discovery response, whose action IDs select catalog actions server-side. */
export const projectConnectorGatewayProviderConfigsSchema =
  projectConnectorUniqueProviderConfigsSchema(
    projectConnectorProviderConfigSchema.extend({ actionIds: z.array(z.string().min(1)) }),
  );

/** Project-scoped OAuth provider overview excludes action IDs and credentials. */
export const projectConnectorProviderConfigsSchema = projectConnectorUniqueProviderConfigsSchema(
  projectConnectorProviderConfigSchema.extend({
    /** Null when no catalog credential is configured or the catalog does not list the service. */
    catalog: projectConnectorProviderCatalogSchema.nullable(),
  }),
);

/** Authoritative catalog contracts describe action values, not a provider's execution permissions. */
export const projectConnectorActionSchema = z.object({
  id: z.string().min(1),
  service: z.string().min(1),
  name: z.string(),
  description: z.string().nullable(),
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
});

/** Only actions allowed by this exact project OAuth configuration are included. */
export const projectConnectorProviderActionsSchema = z.object({
  projectId: projectConnectorProviderConfigsSchema.shape.projectId,
  providerConfigId: projectConnectorProviderConfigsSchema.shape.providerConfigs.element.shape.id,
  /** Whether the configuration's accounts can send their own requests through `/proxy`. */
  proxyAvailable: z.boolean(),
  actions: z.array(projectConnectorActionSchema),
});

// The gateway adds the account's credentials; a caller's own would replace or leak them.
const projectConnectorProxyCredentialHeaders = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "host",
  "x-api-key",
]);

/** One request to the provider's own API, sent as the connected account. */
export const projectConnectorProxyRequestSchema = z.strictObject({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z
    .string()
    .regex(/^\/(?!\/)/, "The path starts with a single /")
    .describe(
      "Relative to the provider's API base URL, which the gateway adds, such as /me/messages.",
    ),
  query: z.record(z.string(), z.string()),
  headers: z
    .record(z.string(), z.string())
    .refine(
      (headers) =>
        Object.keys(headers).every(
          (name) => !projectConnectorProxyCredentialHeaders.has(name.toLowerCase()),
        ),
      "Credential headers are not allowed; the gateway adds the account's credentials",
    ),
  body: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("empty") }),
    z.strictObject({ type: z.literal("json"), value: z.json() }),
    z.strictObject({ type: z.literal("text"), value: z.string() }),
  ]),
});

/** The provider's answer, whatever its status; the gateway reads JSON and text bodies only. */
export const projectConnectorProxyResultSchema = z.object({
  executionId: z.string(),
  status: z.number().int(),
  headers: z.record(z.string(), z.string()),
  body: z.discriminatedUnion("type", [
    z.object({ type: z.literal("json"), value: z.unknown() }),
    z.object({ type: z.literal("text"), value: z.string() }),
    z.object({ type: z.literal("empty"), value: z.null() }),
  ]),
});

/** Project authentication does not imply that an individual provider account is usable. */
export const projectConnectorStatusSchema = z.object({ authenticated: z.literal(true) });

/** Read-only provider identity associated with one verified account. */
export const projectConnectorProfileSchema = z.object({
  connectedAccountId: z.string(),
  externalUserId: z.string(),
  service: z.string(),
  profile: z.object({
    id: z.string(),
    kind: z.string(),
    username: z.string().nullable(),
    displayName: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    email: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
  }),
  fetchedAt: z.number(),
});

/** Action output stays opaque; execution IDs support upstream troubleshooting. */
export const projectConnectorExecutionSchema = z.object({
  executionId: z.string(),
  actionId: z.string(),
  output: z.unknown().refine((value) => value !== undefined, "Expected action output"),
});

/**
 * What the gateway reports of one trigger subscription. OOMOL does not document the whole shape, so
 * only the fields Backoffice reads are named; it changes them without telling Backoffice, so they
 * are read on every list, never stored.
 */
export const projectConnectorTriggerSubscriptionStateSchema = z.object({
  status: z.string(),
  /** `manual` when the integrator paused it; OOMOL's own reasons otherwise. */
  pauseReason: z.string().nullable(),
  /** False until the first poll has recorded where to start; null for a trigger that is not polled. */
  initialized: z.boolean().nullable(),
  /** How often the gateway polls it; null for a trigger that is not polled. */
  intervalSeconds: z.number().int().nullable(),
  lastError: z.string().nullable(),
});

/** A subscription this user holds, with the gateway's state, or null when the gateway lost it. */
export const projectConnectorTriggerSubscriptionSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  triggerId: z.string(),
  config: z.record(z.string(), z.unknown()),
  gateway: projectConnectorTriggerSubscriptionStateSchema.nullable(),
});

export const projectConnectorTriggerSubscriptionsSchema = z.object({
  subscriptions: z.array(projectConnectorTriggerSubscriptionSchema),
});

export const projectConnectorTriggerSubscribeInputSchema = z.strictObject({
  triggerId: z.string().trim().min(1),
  config: z.record(z.string(), z.unknown()),
  /** Sent as the gateway's Idempotency-Key, so a retried subscribe never bills a second one. */
  idempotencyKey: z.string().trim().min(1).max(255),
  /**
   * How often the gateway polls a polled trigger, at least the trigger type's minimum; null takes
   * the trigger type's default.
   */
  intervalSeconds: z.number().int().positive().nullable(),
});

/** `created` is false when the account already had a subscription to the trigger, which it shares. */
export const projectConnectorTriggerSubscribeResultSchema = z.object({
  subscription: projectConnectorTriggerSubscriptionSchema,
  created: z.boolean(),
});

/** One change to a subscription: pause or resume it, or change how often a polled one polls. */
export const projectConnectorTriggerSubscriptionUpdateSchema = z.union([
  z.strictObject({ status: z.enum(["active", "paused"]) }),
  z.strictObject({ intervalSeconds: z.number().int().positive() }),
]);

export const projectConnectorTriggerDeletionSchema = z.object({ deleted: z.boolean() });

/** OOMOL's webhook envelope. Only `trigger.message` is read; other types are acknowledged. */
export const projectConnectorWebhookEnvelopeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  createdAt: z.number(),
  data: z.unknown(),
});

export const projectConnectorTriggerMessageSchema = z.object({
  subscriptionId: z.string().min(1),
  triggerId: z.string().min(1),
  externalUserId: z.string().min(1),
  connectedAccountId: z.string().min(1),
  service: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

/** `recorded` is false for a redelivery, another event type, or a subscription not held here. */
export const projectConnectorTriggerDeliveryResultSchema = z.object({ recorded: z.boolean() });
