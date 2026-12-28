import { z } from "zod";

import { webhookAuthConfigSchema } from "./webhooks/auth";
import { webhookVerificationConfigSchema } from "./webhooks/verification";

export interface ApiFragmentConfig {
  /**
   * How long webhook deliveries are kept after their `onWebhookReceived` hook succeeds; unprocessed
   * deliveries are kept until it does. Storing a delivery deletes a batch of expired ones.
   */
  webhookDeliveryRetentionMs: number;
  /** Optional URL allow-list. If omitted, only http(s) URL syntax is checked. */
  allowedBaseUrls?: (url: URL) => boolean;
  /** Allows OAuth callback URLs. OAuth start is rejected when this policy is omitted. */
  allowedOAuthRedirectUris?: (url: URL) => boolean;
  /** Optional fetch implementation for tests/custom runtimes. */
  fetch?: typeof fetch;
}

const tokenEndpointAuthMethodSchema = z.enum(["client_secret_basic", "client_secret_post", "none"]);

const apiKeyLocationSchema = z
  .enum(["header", "query", "body"])
  .describe(
    "Where every request carries the key; a body key needs a request whose body is a JSON object.",
  );
const apiKeyParameterSchema = z
  .string()
  .trim()
  .min(1)
  .describe(
    "The header, query parameter, or top-level JSON body field that carries the key, such as the header x-api-key or the query parameter api_key.",
  );
/** The most keys one connection carries; setup names each key's field, so the count is bounded. */
export const API_KEYS_MAX = 3;

export const authConfigSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("bearer"), token: z.string().min(1) }),
  // Many providers take the key as the username with an empty password, a few the reverse.
  z
    .object({
      type: z.literal("basic"),
      username: z.string(),
      password: z.string(),
    })
    .refine((auth) => auth.username !== "" || auth.password !== "", {
      message: "Basic auth needs a username or a password.",
    }),
  z.object({
    type: z.literal("client_credentials"),
    tokenEndpoint: z.url(),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    scopes: z.array(z.string()).optional(),
    audience: z.string().min(1).optional(),
    tokenEndpointAuthMethod: z
      .enum(["client_secret_basic", "client_secret_post"])
      .default("client_secret_basic"),
  }),
  z.object({
    type: z.literal("oauth"),
    authorizationEndpoint: z.url(),
    tokenEndpoint: z.url(),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1).optional(),
    scopes: z.array(z.string()).optional(),
    tokenEndpointAuthMethod: tokenEndpointAuthMethodSchema.default("client_secret_basic"),
    extraAuthorizationParams: z.record(z.string(), z.string()).optional(),
    extraTokenParams: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal("apiKey"),
    location: apiKeyLocationSchema,
    parameter: apiKeyParameterSchema,
    key: z.string().min(1),
  }),
  z.object({
    type: z.literal("apiKeys"),
    keys: z
      .array(
        z.object({
          location: apiKeyLocationSchema,
          parameter: apiKeyParameterSchema,
          key: z.string().min(1),
        }),
      )
      .min(2)
      .max(API_KEYS_MAX)
      .refine(
        (keys) =>
          new Set(keys.map((key) => `${key.location}:${key.parameter}`)).size === keys.length,
        { message: "Each key needs its own location and parameter." },
      )
      .describe(
        "Keys every request carries together, for providers that need several, such as a key and a secret header.",
      ),
  }),
]);

/** Slugs are URL path segments; whitespace and dot segments would make a connection unaddressable. */
export const apiConnectionSlugSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
    "API connection slugs start with a letter or digit and contain only letters, digits, '.', '_', or '-'.",
  );

export const createApiConnectionInputSchema = z.object({
  name: z.string().min(1).optional(),
  baseUrl: z.url(),
  auth: authConfigSchema.default({ type: "none" }),
});

export const apiConnectionOutputSchema = z.object({
  slug: z.string(),
  name: z.string().nullable().optional(),
  baseUrl: z.string(),
  authMode: z.string(),
  status: z.string(),
  createdAt: z.union([z.string(), z.date()]).optional(),
  updatedAt: z.union([z.string(), z.date()]).optional(),
});

export const apiConnectionsPageSchema = z.object({
  connections: z.array(apiConnectionOutputSchema),
  cursor: z.string().nullable().describe("Null means every connection has been listed."),
});

const apiCredentialsPresenceSchema = z
  .enum(["present", "missing"])
  .describe("Whether credentials are stored, not whether the provider accepts them.");

/** Sanitized auth state derived from stored configuration; it never proves live provider access. */
export const apiAuthStatusSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("none") }),
  z.object({ mode: z.literal("bearer"), credentials: apiCredentialsPresenceSchema }),
  z.object({ mode: z.literal("basic"), credentials: apiCredentialsPresenceSchema }),
  z.object({ mode: z.literal("client_credentials"), credentials: apiCredentialsPresenceSchema }),
  // Where the key goes is stored with the key, so it is known only while the key is.
  z.discriminatedUnion("credentials", [
    z.object({
      mode: z.literal("apiKey"),
      credentials: z.literal("present"),
      location: apiKeyLocationSchema,
      parameter: apiKeyParameterSchema,
    }),
    z.object({ mode: z.literal("apiKey"), credentials: z.literal("missing") }),
  ]),
  z.discriminatedUnion("credentials", [
    z.object({
      mode: z.literal("apiKeys"),
      credentials: z.literal("present"),
      keys: z.array(z.object({ location: apiKeyLocationSchema, parameter: apiKeyParameterSchema })),
    }),
    z.object({ mode: z.literal("apiKeys"), credentials: z.literal("missing") }),
  ]),
  z.object({
    mode: z.literal("oauth"),
    state: z
      .enum(["client-missing", "consent-required", "consent-pending", "authorized", "expired"])
      .describe(
        "Expired means the access token expired and no refresh token is stored; pending means an unexpired authorization link exists.",
      ),
  }),
]);

/** The pending link embeds the callback state, so reading it requires connection-create authority. */
export const apiOAuthPendingSchema = z.object({
  pending: z
    .object({ authorizationUrl: z.url(), expiresAt: z.union([z.string(), z.date()]) })
    .nullable()
    .describe(
      "The newest unexpired, unconsumed authorization link; any pending link completes it.",
    ),
});

export const tokenAuthInputSchema = z.object({ token: z.string().min(1) });

/** Query parameter carrying the OAuth callback URI for an OAuth start request. */
export const API_OAUTH_REDIRECT_URI_QUERY_PARAMETER = "redirectUri";

export const oauthRedirectUriSchema = z.url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === "https:" || protocol === "http:";
}, "OAuth redirect URI must use HTTP or HTTPS");

export const oauthStartInputSchema = z.object({
  scopes: z.array(z.string()).optional(),
  extraAuthorizationParams: z.record(z.string(), z.string()).optional(),
  discardTokens: z
    .boolean()
    .default(false)
    .describe(
      "Drop stored tokens so status reports pending consent until this new consent completes.",
    ),
});

export const apiRequestBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("empty") }),
  z.object({ type: z.literal("json"), value: z.unknown() }),
  z.object({ type: z.literal("text"), value: z.string() }),
  // A file the request uploads, read from a URL that needs no credentials, such as a presigned
  // storage URL; its bytes stream from there to the provider. HTTP is allowed as for base URLs:
  // local storage serves its presigned URLs over it.
  z.object({
    type: z.literal("url"),
    url: z.url({ protocol: /^https?$/ }),
    contentType: z.string().min(1),
  }),
]);

export const apiRequestInputSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().min(1),
  query: z.record(z.string(), z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: apiRequestBodySchema,
  timeoutMs: z.number().int().positive().max(120_000).optional(),
});

export const apiResponseBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("json"), value: z.unknown() }),
  z.object({ type: z.literal("text"), value: z.string() }),
  z.object({ type: z.literal("empty"), value: z.null() }),
]);

export const apiHttpResponseSchema = z.object({
  status: z.number().int(),
  statusText: z.string(),
  headers: z.record(z.string(), z.string()),
  body: apiResponseBodySchema,
});

export const apiRequestOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    response: apiHttpResponseSchema,
    error: z.null(),
  }),
  z.object({
    ok: z.literal(false),
    response: apiHttpResponseSchema.nullable(),
    error: z.object({
      code: z.enum([
        "HTTP_ERROR",
        "REQUEST_ERROR",
        "RESPONSE_DECODING_ERROR",
        "CONNECTION_NOT_FOUND",
        "CONNECTION_DISABLED",
      ]),
      message: z.string(),
    }),
  }),
]);

const webhookSecretRefSchema = z.string().trim().min(1);
const webhookRequestValueNameSchema = z.string().trim().min(1);

export const webhookDeliveryIdentitySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("header"), name: webhookRequestValueNameSchema }),
  z.object({ type: z.literal("query"), name: webhookRequestValueNameSchema }),
  z.object({
    type: z.literal("jsonBodyPath"),
    path: z.array(z.string().trim().min(1)).min(1),
  }),
]);

export const webhookEndpointAuthInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("bearer"), token: webhookSecretRefSchema }),
  z.object({
    type: z.literal("apiKey"),
    location: z.enum(["header", "query"]),
    name: webhookRequestValueNameSchema,
    secret: webhookSecretRefSchema,
  }),
  z.object({
    type: z.literal("basic"),
    username: webhookSecretRefSchema,
    password: webhookSecretRefSchema,
  }),
  z.object({
    type: z.literal("hmac"),
    secret: webhookSecretRefSchema,
    algorithm: z.enum(["sha1", "sha256", "sha512"]),
    signature: z.object({
      location: z.enum(["header", "query"]),
      name: webhookRequestValueNameSchema,
      encoding: z.enum(["hex", "base64", "base64url"]),
      prefix: z.string().optional(),
    }),
    signedPayload: z.discriminatedUnion("type", [
      z.object({ type: z.literal("rawBody") }),
      z.object({
        type: z.literal("timestampedBody"),
        prefix: z.string(),
        timestampHeader: webhookRequestValueNameSchema,
        delimiter: z.string(),
        toleranceSeconds: z.number().int().positive(),
      }),
    ]),
  }),
]);

export const webhookEndpointStatusSchema = z.enum(["draft", "active", "disabled"]);

/** Why the receive routes refused a request for an existing endpoint. */
export const webhookRejectionCodeSchema = z.enum([
  "WEBHOOK_ENDPOINT_DISABLED",
  "WEBHOOK_ENDPOINT_DRAFT",
  "WEBHOOK_AUTH_FAILED",
  "WEBHOOK_VERIFICATION_NOT_MATCHED",
  "WEBHOOK_VERIFICATION_RESPONSE_INVALID",
  "WEBHOOK_BODY_INVALID",
  "WEBHOOK_DELIVERY_ID_MISSING",
  "WEBHOOK_DELIVERY_ID_INVALID",
]);

export const webhookDeliveryEvidenceSchema = z
  .object({
    lastAcceptedAt: z
      .string()
      .nullable()
      .describe("Last accepted delivery or answered verification challenge."),
    lastRejection: z
      .object({ receivedAt: z.string(), code: webhookRejectionCodeSchema })
      .nullable()
      .describe(
        "Last refused request. Anyone with the URL can cause one, so it is diagnostic, not proof of a provider problem.",
      ),
  })
  .describe("Requests since the endpoint's configuration last changed.");

export const webhookEndpointOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: webhookEndpointStatusSchema,
  authConfig: webhookAuthConfigSchema,
  verification: webhookVerificationConfigSchema,
  deliveryIdentity: webhookDeliveryIdentitySchema,
  secretRefs: z.array(z.string()),
  deliveries: webhookDeliveryEvidenceSchema,
  createdAt: z.union([z.string(), z.date()]).optional(),
  updatedAt: z.union([z.string(), z.date()]).optional(),
});

/** A delivery as received; repeated deliveries with the same endpoint and ID share its `hookId`. */
export const webhookDeliveryOutputSchema = z.object({
  endpointId: z.string(),
  deliveryId: z.string(),
  hookId: z.string(),
  receivedAt: z.string(),
  headers: z.record(z.string(), z.string()).describe("Authentication values are redacted."),
  query: z.record(z.string(), z.string()).describe("Authentication values are redacted."),
  body: z.record(z.string(), z.unknown()),
  contentType: z.string().nullable(),
});

export const createWebhookEndpointInputSchema = z.object({
  name: z.string().min(1),
  status: webhookEndpointStatusSchema.default("active"),
  verification: webhookVerificationConfigSchema,
  deliveryIdentity: webhookDeliveryIdentitySchema,
  auth: webhookEndpointAuthInputSchema,
});

export const updateWebhookEndpointInputSchema = z.object({
  name: z.string().min(1).optional(),
  status: webhookEndpointStatusSchema.optional(),
  verification: webhookVerificationConfigSchema.optional(),
  deliveryIdentity: webhookDeliveryIdentitySchema.optional(),
  auth: webhookEndpointAuthInputSchema.optional(),
});

export type AuthConfig = z.infer<typeof authConfigSchema>;
export type ApiConnectionInput = z.infer<typeof createApiConnectionInputSchema>;
export type ApiConnection = z.infer<typeof apiConnectionOutputSchema>;
export type ApiConnectionsPage = z.infer<typeof apiConnectionsPageSchema>;
export type ApiAuthStatus = z.infer<typeof apiAuthStatusSchema>;
export type ApiOAuthPending = z.infer<typeof apiOAuthPendingSchema>;
export type ApiRequestBody = z.infer<typeof apiRequestBodySchema>;
export type ApiRequestInput = z.infer<typeof apiRequestInputSchema>;
export type ApiResponseBody = z.infer<typeof apiResponseBodySchema>;
export type ApiHttpResponse = z.infer<typeof apiHttpResponseSchema>;
export type ApiRequestOutput = z.infer<typeof apiRequestOutputSchema>;
export type WebhookDeliveryIdentity = z.infer<typeof webhookDeliveryIdentitySchema>;
export type WebhookEndpointAuthInput = z.infer<typeof webhookEndpointAuthInputSchema>;
export type WebhookEndpointInput = z.infer<typeof createWebhookEndpointInputSchema>;
export type UpdateWebhookEndpointInput = z.infer<typeof updateWebhookEndpointInputSchema>;
export type WebhookEndpoint = z.infer<typeof webhookEndpointOutputSchema>;
export type WebhookDelivery = z.infer<typeof webhookDeliveryOutputSchema>;
export type WebhookRejectionCode = z.infer<typeof webhookRejectionCodeSchema>;
export type WebhookDeliveryEvidence = z.infer<typeof webhookDeliveryEvidenceSchema>;
