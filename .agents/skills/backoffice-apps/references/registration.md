# Registration

## Read before adapting

- [Setup script](../../../../apps/bookkeeping/scripts/connect-backoffice.ts): administrator login,
  client repair, registration updates, credential persistence.
- [App contract](../../../../packages/leyway-api/src/v0/apps.ts) and
  [registration tools](../../../../apps/backoffice/app/fragno/apps/README.md): canonical declaration
  and current administration commands.

## Register once; repair explicitly

Run administration through the Leyway CLI in **System scope as a global administrator**. `admin.*`
commands belong to Backoffice's runtime, not the host shell or the public v0 API. Writing the setup
script is separate from permission to run it. Before running it against any server but a local dev
server, confirm with the user which server and whose signed-in administrator session will act: what
it creates there is permanent.

Inside this repository, run the CLI as the [Leyway CLI skill](../../leyway-cli/SKILL.md) describes.
An app in another repository takes the CLI's path, a checkout's `apps/leyway-cli/bin/run.js`, from a
flag or `LEYWAY_CLI`, and depends on the published `@leyway/api` canary.

Provision a dedicated confidential client with `client_secret_basic` and client credentials, which
claim installations, act as them, and provision for first-party apps. Its scopes depend on whether
people sign in through it:

- **Only the app acts** (a third-party app without linked accounts): `backoffice`.
- **People sign in or link their account** (every first-party app; a third-party app that acts as
  people): `openid profile email offline_access backoffice`, used with authorization code + S256
  PKCE.

For a client-credentials token, send `grant_type=client_credentials`, `scope=backoffice`, and
`resource=<Backoffice origin>` to the token endpoint. Both installation claim and execution-token
exchange require a token issued for that origin.

Register a callback either way: the install page only returns to an origin among the client's
redirect URIs. Use `native` for HTTP loopback development callbacks and `web` with HTTPS for
production; these remain confidential clients. Use separate development and production clients. A
slug belongs to one client forever, so two clients on the same Backoffice server need different
slugs, such as `crm-dev` and `crm`; a development client may register on Leyway Cloud with a
loopback callback. Adding identity scopes later makes every person authorize again.

Register that existing client as an app with:

- an immutable slug, addressed as `app#<slug>`;
- `requestedPermissions` derived from its scoped API operations;
- the trust its branch declares: `{ kind: "third-party" }`, or
  `{ kind: "first-party", provisioningPermissions, branding }`;
- `{ kind: "none" }` actions unless the product exposes an action endpoint.

Request only the permissions the product's calls need: Bookkeeping requests `org.read`. Never
request `account.manage`, `apps.read`, `apps.manage`, or `org.manage`: only people acting directly
hold them, and registration rejects them. Treat permission updates as authority changes, not just
metadata edits; how they reach existing installations depends on the trust.

## Ship `backoffice:connect`

Give the new app `scripts/connect-backoffice.ts` and a `backoffice:connect` package script, adapting
Bookkeeping's setup script rather than requiring a sequence of manual admin commands.

Self-service app registration is planned for everyone. For now, app developers provide the script
and contact the Leyway admins to register their app. Organization owners and admins can install an
already-registered app, but only a Leyway global administrator can run the registration command
against a deployment:

```sh
pnpm --dir apps/<app> backoffice:connect
```

The script owns convergence on the declaration above:

1. Read the app's local configuration and explicit origin overrides. Offer `--help`,
   `--backoffice-url`, an app-origin flag, and `--slug` unless the app's code names its slug, as in
   a connection ID its agents call or its packages' listing IDs; then that constant is the slug.
   Derive callback, action, and first-party branding URLs from those origins. Import action
   declarations from the handler's canonical definition.
2. Build the Leyway CLI, then use its `login` and `exec system` flow against the selected Backoffice
   origin. Parse structured command results and stop on a failed subprocess.
3. Find the stored OAuth client, following list cursors, and repair its callback, scopes, and
   client-credentials setting. Create one only when no client is stored for this server, or the
   operator passes an explicit flag such as `--new-client`: admin listings can lag a write, so a
   stored client missing from them may still exist. Preserve an existing secret; recovering a
   missing secret requires deliberate rotation by the client's owning administrator.
4. Find the app by OAuth client ID. Create it when absent; otherwise update permissions, trust, and
   actions with their explicit update commands (`admin.apps.update-permissions`,
   `admin.apps.update-trust`, `admin.apps.update-actions`). Read both records back and fail with
   actionable diagnostics if they do not match the intended declaration.
5. Publish the shipped release of each of the app's [packages](app-packages.md), read from the
   repository, and check each listing ID. Deploys publish later releases themselves once an
   administrator trusts the app's CI to publish it (`admin.apps.update-publishers`); keep the
   publishers in the declaration this script converges on.
6. Write the origins, client ID, and secret to the app's ignored local secrets file, preserving
   unrelated entries and valid existing secrets: `.dev.vars`, or `.env` where the app already uses
   it, since Wrangler skips `.env` once `.dev.vars` exists. Write production credentials where
   neither Vite nor Wrangler loads them (not `.env.production*`), for `wrangler secret bulk`; a name
   deployed as a Wrangler var cannot also be a secret. For an app using Better Auth with Backoffice,
   generate its session/encryption secret only when missing or still a placeholder. Keep
   secret-bearing results out of logs and use restrictive file permissions.
7. Run the branch's setup, if any: Bookkeeping also creates its operator organization.
8. Print what was created or repaired and the next steps: restart the app, sign in through
   Backoffice if the app does, link or provision a first tenant, and, when actions are declared and
   a tenant is installed, run `integrations.verify` for `app#<slug>`. Report any action revision
   that requires installation approval, and say that a third-party installation gains newly
   requested permissions only when its owner grants them on the install page.

OAuth client creation is not idempotent, and Backoffice cannot delete or disable a client. Retain
newly issued credentials even if a later setup step fails, so a retry can repair the same
registration. Neutralize a stray client no app is registered with: update it without client
credentials, then rotate its secret and discard the new one. Do not create a replacement client to
repair a declaration: the old app still owns its permanent slug. A conflicting slug requires an
explicit operator decision, not silently selecting a different product identity.

Keep the Backoffice origin identical in the browser and server configuration: `localhost` and
`127.0.0.1` are different issuers and cookie origins. A local Backoffice may hold the port the app's
dev server defaults to (the main checkout's listens on 5173), so settle the app's port before
registering its callback. Keep production secrets in the deployment's secret store; this local
connection command is not a deployment or a tenant-provisioning command.

**Complete when:** first run creates usable configuration, a second run keeps the same client and
app IDs without rotating valid secrets, and rerunning after a callback or declaration change repairs
those records in place. Verify the instructions from a fresh checkout, not only existing local
state.
