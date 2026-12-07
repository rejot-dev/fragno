# First-party apps

A first-party app is part of Backoffice: a product Backoffice's operators run, such as Bookkeeping.
People sign in under the product's name and need not know Backoffice exists: Backoffice is the app's
identity, and its organizations and roles are the app's. First-party trust removes consent friction,
not tenant isolation or permission checks. Read
[Bookkeeping's overview](../../../apps/bookkeeping/README.md),
[first-party apps](../../../apps/backoffice/app/fragno/apps/README.md#first-party-apps) and
[signing in through a first-party app](../../../apps/backoffice/app/fragno/auth/README.md#signing-in-through-a-first-party-app).

## Declare the trust (step 2)

A system administrator sets it with `admin.apps.update-trust`, which `backoffice:connect` runs:

```json
{
  "kind": "first-party",
  "provisioningPermissions": ["organizations.provision", "invitations.create"],
  "branding": {
    "displayName": "Bookkeeping",
    "logoUrl": "https://bookkeeping.example/logo.svg",
    "accentColor": "#2f6f4e",
    "homeUrl": "https://bookkeeping.example",
    "supportUrl": "https://bookkeeping.example/help"
  }
}
```

- **Provisioning permissions** are per operation. Bookkeeping holds all six because it implements
  every provisioning flow; grant only the operations the product calls.
- **Branding** names the app on Backoffice's sign-in page and in its emails. The logo and support
  URL are real public app resources, not placeholder deployment URLs; invitation links must be on
  the origin of `homeUrl`.
- **Installations follow the app's request.** Nobody reviewed their grants, so changing requested
  permissions changes every installation within the registry cache lifetime (currently one minute).
- **Actions** may use `changeApproval: "automatic"`, which is reserved for apps administrators
  operate.
- **Operators** of the product, if it has any, are the members of an operator organization that
  `backoffice:connect` creates with the administrator as owner and the app installed, not an
  allowlist of user IDs. Bookkeeping writes its ID to `BOOKKEEPING_OPERATOR_ORGANIZATION_ID`.

Making the app third-party again ends all of this at once, except consents and installations already
recorded; those installations fall back to the grants stored when they were made.

## Branded sign-in (step 2)

Sign people in through Backoffice only, following
[Backoffice accounts](references/backoffice-accounts.md), with a local server-side session. Ask for
product-specific information after sign-in, including a name if userinfo has none. Work people start
acts as them.

A provider-signed authorization request from a first-party client selects the app's sign-in on
Backoffice: its branding, an email field or GitHub, then a 6-digit code or the account's password.

- **Anyone signs up.** A correct code for a new address creates a verified Backoffice account, even
  where Backoffice's own sign-up needs an invitation. Product copy can say “Get started”; people
  need not link a second account or know Backoffice's name.
- **Consent is recorded, not asked.** The consent page approves the request through Better Auth's
  consent endpoint. The consent is hidden from the person's Authorized applications and cannot be
  revoked there.
- **Branding comes only from the signed request,** never a free `appId` or branding query parameter.
- **Codes stay in Backoffice.** A loopback Backoffice prints them for development; production needs
  its email delivery (Resend) configured.

**Identity criterion:** a new address and an existing Backoffice user both return to the app signed
in, with the correct subject and no consent review.

## Tenants (step 4)

Create tenants, projects, and invitations as the app through
[provisioning](references/provisioning.md): sign-up creates no organization, so provisioning is an
explicit product onboarding action. An owner can also link an existing organization through the
install page in [tenancy](references/tenancy.md); for a first-party app it only asks where to
install.

## Confirm access by pulling authority (step 4)

Read [the access boundary](../../../apps/bookkeeping/app/organizations/access.server.ts) and its
[scenarios](../../../apps/bookkeeping/app/organizations/access.scenario.test.ts). Keep a read-only
projection keyed by Backoffice owner and user IDs. For each protected request:

1. Require the local session and resolve the target tenant, refusing one of another kind than the
   route serves.
2. Trust membership only within its explicit confirmation lifetime. Bookkeeping uses 60 seconds,
   which is also its maximum stale local-access window after removal.
3. Once stale or absent, obtain the user's OAuth token, exchange for that organization's execution
   credential, and call `org.get` as that user to refresh organization details and roles.
4. On confirmed scope refusal (removal, uninstall, or resources that no longer include the target),
   remove the cached membership and deny access (Bookkeeping uses 404). Preserve domain data. On
   outage, return 503 for unconfirmed access; neither extend stale authority nor delete membership
   merely because the service is unreachable.

Adopt Backoffice's owner/admin/member roles unless the product explicitly needs additional local
authorization. Enforce product-specific management rules in server actions, not just hidden UI.
Bookkeeping lets all members read books and only owners/admins invite or create administrations.

Use `org.members.list` and `org.invitations.list` as the viewer and follow their cursors to refresh
member listings. Installed apps cannot ask which organizations someone belongs to, so the projection
holds only what the app learned itself: tenants it provisioned or claimed, invitations it sent, and
confirmed visits. If discovery of other tenants is required, design that read path explicitly; do
not claim the cache already supplies it.

This is pull-based confirmation, not webhook replication. Keep that simpler boundary until a product
requirement demands push delivery. Fresh local membership can remain usable during an outage only
until the stated confirmation deadline; scoped API operations still enforce their own live
Backoffice authority.

## Scenarios (step 5)

Extend Backoffice's
[first-party scenarios](../../../apps/backoffice/app/backoffice-api/first-party-app.scenario.test.ts)
and
[app sign-in scenarios](../../../apps/backoffice/app/routes/backoffice/app-sign-in.scenario.test.ts)
for changes to Backoffice itself. In the app, also cover:

- Sign-in and protected navigation; return destinations survive login.
- Role changes, member removal, and uninstall take effect after access-cache expiry; an outage
  denies unconfirmed access without erasing domain data.
- Provisioning retries after partial success produce one tenant/domain object; durable onboarding
  resumes with its saved answers, including duplicate submissions after completion.
- Invitations work for the invited verified address, not another user, including someone signed in
  as another account who follows the invitation link.
