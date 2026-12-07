# Backoffice accounts in the app

How the app obtains a person's Backoffice identity and OAuth tokens: as its sign-in (first-party),
or as an account a person links to their existing app account (third-party). The OAuth flow and
token handling are the same; what the result attaches to differs.

## Read before adapting

- [Auth implementation](../../../../apps/bookkeeping/workers/auth/auth.ts): provider configuration,
  subject mapping, encrypted tokens, refresh state machine.
- [Session boundary](../../../../apps/bookkeeping/app/auth/session.server.ts): server-only identity
  lookup and same-origin mutation checks.

## Run the OAuth flow

Adapt the provider configuration in Bookkeeping's Auth implementation. Its explicit endpoints are
under the Backoffice origin:

- `/api/auth/oauth2/authorize`
- `/api/auth/oauth2/token`
- `/api/auth/oauth2/userinfo`

Backoffice does not mount root OIDC discovery. Send `resource=<Backoffice origin>` on authorization,
token, and refresh requests. Establish identity from authenticated userinfo; do not decode an
unverified ID token as proof of identity. Let the OAuth library own state and PKCE verification.

Userinfo, the token endpoint, and the execution exchange all require the person's recorded OAuth
consent; the trust decides whether they see a consent screen. Preserve the provider flow instead of
setting `skip_consent`. OAuth continues back to the app.

When the app knows whom it expects, such as the invited address on an invitation page, send it as
`login_hint`. If another account is signed in to Backoffice, Backoffice then shows its sign-in
instead of returning that account, as with `prompt=login`; signing in as anyone continues the
request. Without this, logging out of the app would return the same wrong account.

## Attach the account

- **Sign-in (first-party):** the callback establishes the app's local session. Disable local
  password sign-in; Backoffice owns email verification and account creation. A user without the
  provider account violates the app's sign-in invariant.
- **Linking (third-party):** the person is already signed in to the app; the callback attaches the
  Backoffice account to that local user. Bind the flow's state to the app session that started it.
  One Backoffice account links to one local user; refuse a second link rather than moving it
  silently. Unlinking deletes the stored tokens.

Either way, the local user ID is not the Backoffice user ID: Bookkeeping obtains `backofficeUserId`
from the provider account's `accountId`. Use that subject wherever an operation names the person;
derive it from the session, not form input.

## Keep provider tokens on the server

When using Better Auth as Bookkeeping does:

- Enable OAuth token encryption at rest.
- Disable browser-facing `/get-access-token` and `/refresh-token` endpoints. Server-only methods
  obtain and refresh the provider tokens.
- Coalesce concurrent refreshes per provider account: refresh tokens may rotate. Persist the new
  access token and any replacement refresh token encrypted.
- Model authorized, reauthorization-required, and Backoffice-unavailable separately. A revoked grant
  requires signing in (first-party) or linking again (third-party), never ending a third-party app's
  own session; network/5xx failure preserves the grant and reports an outage. Rejected client
  configuration and malformed responses are operational bugs, not reauthorization signals.

Validate return destinations as app-local, preserve invitation destinations through login, and check
the app's exact origin for cookie-authenticated mutations. Mark personalized responses private and
non-cacheable. Local logout clears the app's session, not Backoffice's session.
