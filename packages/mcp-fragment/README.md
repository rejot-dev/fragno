# mcp-fragment

A DB-backed Fragno fragment for calling MCP tools over Streamable HTTP.

This fragment is a client for one or more remote MCP servers. It stores server configuration and
auth state in the fragment database, then connects to MCP servers per operation to list tools or
call a tool. It supports MCP **tools** only; prompts, resources, roots, sampling, and elicitation
are out of scope for this package.

## Protocol support

The fragment supports MCP **2026-07-28** using the official TypeScript SDK v2 client. Each operation
discovers the server's protocol automatically; older servers fall back to the initialization-based
protocol (including **2025-11-25**). Both JSON and SSE responses over Streamable HTTP are supported.
It does not implement the separate legacy HTTP+SSE transport.

Tool listing follows all cursor pages before replacing the cached tool list. Tool metadata,
including output schemas, annotations, and icons, is preserved. The server's `serverInfo` and
`instructions` are cached with it. `McpTool` mirrors the protocol's tool definition, including the
required `inputSchema`. Structured tool results may be objects, arrays, primitives, or `null`;
protocol-only result envelopes are handled by the SDK.

Protocol support does not enable optional MCP features outside this package's tools-only scope, such
as elicitation, sampling, subscriptions, or the tasks extension.

## Usage

```ts
import { createMcpFragment } from "@fragno-dev/mcp-fragment";

const oauthRedirectUri = "https://app.example.com/mcp/oauth/callback";
const oauthClientMetadataUrl = "https://app.example.com/mcp/oauth/client-metadata.json";
const fragment = createMcpFragment(
  {
    // Optional SSRF/tenant allow-list hook.
    allowedEndpointUrls: (url) => url.protocol === "https:",
    // OAuth start is denied unless the callback is explicitly allowed.
    allowedOAuthRedirectUris: (url) => url.toString() === oauthRedirectUri,
    // Where you serve the Client ID Metadata Document for a callback, or `() => null` if you
    // serve none. Servers that accept such documents then identify your app by this URL
    // instead of registering a client.
    oauthClientMetadataUrl: () => new URL(oauthClientMetadataUrl),
  },
  {
    databaseAdapter: yourDatabaseAdapter,
  },
);
```

Serve the document at that URL, publicly and over HTTPS:

```ts
import { mcpOAuthClientMetadataDocument } from "@fragno-dev/mcp-fragment/types";

Response.json(
  mcpOAuthClientMetadataDocument({
    clientId: new URL(oauthClientMetadataUrl),
    clientName: "Your app",
    redirectUri: new URL(oauthRedirectUri),
  }),
);
```

Consent chooses the client against the server's current metadata: a document URL where the server
accepts one, the stored registration or a new one otherwise, and always a configured client ID. A
pending consent keeps its own discovery and client, which replace the server's only when it
completes. A configured client secret is bound to the authorization server its first consent offers
it to and never offered to another; reconfigure the client when the endpoint names a new one.

## Hooks

Hooks are durable: they run after the transaction that triggered them commits, and are retried on
failure.

- `onServerReadinessChanged` receives `{ serverId, ready }` when a write changes whether stored auth
  can authorize operations: on creation, and afterwards whenever credentials, consent, or tokens
  flip readiness, including tokens the server rejects during an operation, and when a write changes
  the server's name or auth mode, so consumers that show readiness with them stay current. Expiry
  without a write does not trigger it.
- `onServerConfigurationChanged` receives `{ serverId, current: { tools } }` when a refresh finds a
  different tool list.
- `onServerInfoChanged` receives `{ serverId, server: { endpointUrl, info } }` when an operation
  finds the server's `serverInfo` changed, or had none reported to compare it with, and when the
  configuration is replaced, with `info` null until the server is reached again. A tool call that
  finds it changed queues a refresh, which reports it. Servers cached before this hook existed are
  reported by the next operation that reaches them. `info` is what the server says about itself, so
  treat its icons and links as untrusted.
- `onServerConfigurationDeleted` receives `{ serverId }` when a server is deleted.

## CLI

The package ships a small local CLI for trying remote MCP servers from disk-backed SQLite storage.
It runs the MCP fragment locally, migrates the SQLite database on startup when needed, and stores
data under `~/.fragno/mcp-fragment` by default.

```bash
# Terminal 1: start the local fragment server.
fragno-mcp serve

# From this repository, run the same command through pnpm:
pnpm --filter @fragno-dev/mcp-fragment cli -- serve

# Terminal 2: register a remote Streamable HTTP MCP server.
fragno-mcp add my-tools https://mcp.example.com/mcp

# Start OAuth for that server. Keep `serve` running so it can handle the callback.
fragno-mcp oauth my-tools --scope tools

# Check auth state.
fragno-mcp status my-tools

# Retrieve the remote MCP tools.
fragno-mcp tools my-tools
```

Defaults:

- local base URL: `http://127.0.0.1:3927`
- fragment mount route: `/api/mcp-fragment`
- SQLite data directory: `~/.fragno/mcp-fragment`

Useful options:

```bash
fragno-mcp serve --port 4000 --data-dir ./mcp-data
fragno-mcp oauth my-tools --client-id ... --client-secret ... --no-open
fragno-mcp tools my-tools --json
```

For `add`, the CLI registers the server with `auth: { type: "none" }`; run `oauth` afterwards for
OAuth-backed servers. Keep `fragno-mcp serve` running while authorizing so the remote OAuth provider
can redirect back to `/api/mcp-fragment/oauth/callback`.

## Client helpers

```ts
import { createMcpFragmentClients } from "@fragno-dev/mcp-fragment";

const mcp = createMcpFragmentClients({ baseUrl: "/mcp" });

// Hooks
mcp.useServers;
mcp.useServer;

// Mutators
mcp.createServer;
mcp.refreshServer;
mcp.setToken;
mcp.startOAuth;
mcp.deleteAuth;
mcp.callTool;
```

## Routes

Server management:

- `POST /servers` - register an MCP server.
- `GET /servers` - list registered servers.
- `GET /servers/:slug` - get one registered server.
- `DELETE /servers/:slug` - delete a server and its auth/cache state.

Auth:

- `GET /servers/:slug/auth/status` - report auth mode and whether usable auth is stored.
- `POST /servers/:slug/auth/token` - store or replace a bearer token.
- `POST /servers/:slug/auth/start` - start OAuth authorization-code + PKCE with an explicit
  `redirectUri` query parameter.
- `GET /oauth/callback` - complete OAuth authorization-code + PKCE.
- `DELETE /servers/:slug/auth` - delete auth state and switch the server to `none` auth.

Tools:

- `POST /servers/:slug/refresh` - connect to the MCP server, refresh cached tools, and return live
  diagnostics.
- `POST /servers/:slug/tools/execute` - connect to the MCP server and call one tool.

## Registering servers

No auth:

```ts
await mcp.createServer.mutate({
  slug: "local-tools",
  endpointUrl: "https://mcp.example.com/mcp",
  auth: { type: "none" },
});
```

Bearer token auth:

```ts
await mcp.createServer.mutate({
  slug: "private-tools",
  endpointUrl: "https://mcp.example.com/mcp",
  auth: { type: "bearer", token: "..." },
});

// Later replacement:
await mcp.setToken.mutate({ token: "new-token" }, { pathParams: { slug: "private-tools" } });
```

Client credentials auth:

```ts
await mcp.createServer.mutate({
  slug: "machine-tools",
  endpointUrl: "https://mcp.example.com/mcp",
  auth: {
    type: "client_credentials",
    clientId: "...",
    clientSecret: "...",
    scopes: ["tools"],
  },
});
```

The fragment acquires an access token before the first tool operation, stores it with its expiry,
and reuses it until it is close to expiring.

OAuth auth:

```ts
await mcp.createServer.mutate({
  slug: "oauth-tools",
  endpointUrl: "https://mcp.example.com/mcp",
  auth: { type: "oauth" },
});
```

## OAuth flow

The OAuth flow uses the official MCP TypeScript SDK auth APIs with a fragment-owned DB-backed
`OAuthClientProvider`.

### 1. Start authorization

Call `POST /servers/:slug/auth/start`:

```ts
const start = await mcp.startOAuth.mutate(
  {
    // Optional OAuth scope string.
    scope: "tools",
    // Optional static/pre-registered OAuth client. Persisted for the callback.
    clientId: "...",
    clientSecret: "...",
  },
  {
    pathParams: { slug: "oauth-tools" },
    query: { redirectUri: oauthRedirectUri },
  },
);

window.location.href = start.authorizationUrl;
```

The route:

1. Loads the MCP server by slug.
2. Creates a DB-backed SDK `OAuthClientProvider` for that server.
3. Calls the SDK `auth(...)` helper.
4. Lets the SDK discover OAuth protected-resource metadata and authorization-server metadata.
5. Lets the SDK perform dynamic client registration when required.
6. Generates PKCE verifier/challenge and an authorization URL.
7. Stores the OAuth state, PKCE verifier, validated redirect URI, requested scope, discovery state,
   and client information in the fragment DB/secret tables.
8. Returns `{ authorizationUrl, state }`.

### 2. User authorizes with the OAuth server

Redirect the browser to `authorizationUrl`. The OAuth server eventually redirects back to the
fragment callback URL with `code` and `state` query parameters.

### 3. Complete callback

The mounted fragment handles:

```http
GET /oauth/callback?code=...&state=...&iss=...
```

The callback route:

1. Validates that `code` and `state` exist.
2. Loads the pending one-time OAuth state from the DB.
3. Rejects missing, expired, or already consumed states.
4. Recreates the DB-backed SDK `OAuthClientProvider` for the matching server.
5. Calls SDK `auth(...)` with the authorization code and callback `iss` parameter. The SDK rejects
   an issuer mismatch before token exchange, and requires `iss` when the authorization server
   advertises support for it. Custom callback forwarding must preserve `iss` alongside `code` and
   `state`.
6. Lets the SDK exchange the code + PKCE verifier for tokens.
7. Stores access token, refresh token, token type, scope, and expiry in stored secret payloads.
8. Marks the OAuth state as consumed only after successful token exchange.
9. Returns `{ authenticated: true, mode: "oauth" }`.

### 4. Tool operations use stored OAuth tokens

After callback completion, `POST /servers/:slug/refresh` and `POST /servers/:slug/tools/execute`
read the stored OAuth token payload from the DB and send the access token as a bearer token when
connecting to the MCP server.

The fragment still connects per operation. MCP 2026-07-28 is sessionless. When connecting to an
older server, MCP session IDs are used only inside a single operation by the SDK transport and are
not stored or reused across requests. OAuth credentials retain the SDK's issuer binding, and OAuth
discovery state persists across requests.

## Calling tools

```ts
const refresh = await mcp.refreshServer.mutate({}, { pathParams: { slug: "oauth-tools" } });
const tools = refresh.tools;

const result = await mcp.callTool.mutate(
  {
    name: "echo",
    arguments: { text: "hello" },
    timeoutMs: 10_000,
  },
  { pathParams: { slug: "oauth-tools" } },
);
```

## Security notes

- Always provide `allowedEndpointUrls` in production to prevent SSRF.
- Auth payloads and OAuth state are serialized as JSON in the fragment database, not encrypted by
  this package. Integrators must provide encrypted-at-rest storage and appropriate access controls
  to keep refresh tokens and other credentials confidential.
- OAuth state is one-time use and expires after 10 minutes.
- Deleting a server deletes stored auth, pending OAuth state, and cached tools.
- `DELETE /servers/:slug/auth` deletes auth state and switches that server back to `none` auth.

## Build

```bash
pnpm run types:check
pnpm run build
```

## Test

```bash
pnpm run test
```
