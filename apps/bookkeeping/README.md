# Bookkeeping

Minimal React Router framework app deployed to Cloudflare Workers, built on Backoffice: people sign
in with Backoffice accounts. Operators (we, running Bookkeeping) create accounting firms; a firm
creates its clients and keeps their books. Each firm and each client is a Backoffice organization,
and each administration in a client, the books of one business, is a Backoffice project. SQLite
Durable Objects hold Bookkeeping's state; no D1 database or external auth service is required:

- `Auth` (`auth`): Better Auth's users, sessions, and Backoffice accounts.
- `Directory` (`directory`): the read-only copy of Bookkeeping's Backoffice organizations, firms and
  clients, their members, and the invitations Bookkeeping created; and each client's
  administrations.
- `Books` (one per administration, named by its Backoffice project's ID): the administration's
  books.

UI components, theme tokens, and the self-hosted brand font come from `@leyway/design-system`,
shared with Backoffice. Tailwind processes the shared package's styles; Bookkeeping's own stylesheet
only handles its page layout.

## Local development

From the repository root:

```sh
pnpm install
cd apps/bookkeeping
cp .dev.vars.example .dev.vars
```

Replace `BETTER_AUTH_SECRET` in `.dev.vars` with a random secret (generate one with
`openssl rand -base64 32`). Keep `BOOKKEEPING_BASE_URL` aligned with the app's origin; Bookkeeping
runs at `http://127.0.0.1:4173` so Backoffice can run on port 5173. Configure the Backoffice OAuth
credentials as described below.

```sh
pnpm dev
```

Routes:

| Path                                     | What                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `/`                                      | Public frontpage                                                         |
| `/login`, `/help`                        | Signing in, and help with signing in; `/signup` redirects to `/login`    |
| `/name`                                  | Asks a new person's name                                                 |
| `/start`                                 | Where signing in lands: one place, or a choice of places and invitations |
| `/account`                               | Who is signed in, and logging out                                        |
| `/invitations/:invitationId`             | Joining a firm or a client                                               |
| `/operator`                              | Every firm, for operators only; `/operator/firms/new` creates one        |
| `/operator/members`                      | The operators, and inviting more                                         |
| `/f/:slug`                               | A firm's clients; `/f/:slug/clients/new` creates one                     |
| `/f/:slug/usage`                         | What the firm's agent cost, by client; each opens its administrations    |
| `/f/:slug/usage/:client/:administration` | What the firm's agent cost in one administration, by piece of work       |
| `/f/:slug/members`                       | The firm's members and invitations                                       |
| `/w/:slug`                               | A client's workspace: its administrations                                |
| `/w/:slug/administrations/new`           | Creating an administration                                               |
| `/w/:slug/a/:administration`             | An administration's books, opening on its journal; see [Books](#books)   |
| `/w/:slug/members`                       | The client's members and invitations                                     |
| `/w/:slug/usage`                         | What the client's assistants cost, by administration and piece of work   |
| `/api/auth/*`                            | Better Auth, served by the `Auth` object                                 |

The operator, firm, and client areas share a frame: a collapsible desktop sidebar, mobile
navigation, and a switcher between every place the person can go. Pages that require a session send
signed-out visitors to `/login?returnTo=<page>`, and people without a name to
`/name?returnTo=<page>`; both continue to that page, and only to Bookkeeping's own pages. Signed-in
visitors at `/login` continue to its `returnTo`. When Backoffice no longer accepts Bookkeeping's
authorization, the page sends them to `/login?reauthorize=1&returnTo=<page>` to sign in again.
Personalized route responses are marked private and non-cacheable.

Signing in requires JavaScript.

## Backoffice login

Bookkeeping has no passwords and never names Backoffice to people signing in: its users need not
know it exists. **Get started** sends them to Backoffice's sign-in, which Bookkeeping's
[first-party branding](../backoffice/app/fragno/apps/README.md#first-party-apps) makes look like
Bookkeeping. They enter their email and the 6-digit code Backoffice emails them in Bookkeeping's
name; a new address gets an account. They then return here signed in, and get a local Bookkeeping
account on their first sign-in. Every sign-in asks Backoffice to ask who is signing in
(`prompt=login`), even while its own session lasts, so logging out of Bookkeeping, at `/account`,
signs the person out as far as they can tell; Backoffice's session stays for Backoffice itself.
`backoffice:connect` registers the branding, with `/logo.svg` and `/help` from `public/` and
`app/public/help.tsx`. The same authorization also lets Bookkeeping's server act for that person in
their firms and clients (see [Firms and clients](#firms-and-clients)).

`pnpm --dir apps/bookkeeping backoffice:connect` sets all of these up (see
[Registering with Backoffice](#registering-with-backoffice)). To configure them by hand, set these
values in `.dev.vars` (never commit credentials):

- `BACKOFFICE_BASE_URL`: the exact Backoffice origin used in your browser, e.g.
  `http://127.0.0.1:5173`. Do not mix `localhost` and `127.0.0.1`.
- `BACKOFFICE_OAUTH_CLIENT_ID`: a dedicated client ID returned by Backoffice.
- `BACKOFFICE_OAUTH_CLIENT_SECRET`: the initial secret returned when creating that confidential
  client.
- `BACKOFFICE_APP_ID`: Bookkeeping's app ID in Backoffice's registry, which links people to
  Backoffice's pages about Bookkeeping.
- `BOOKKEEPING_BASE_URL`: the Bookkeeping origin, e.g. `http://127.0.0.1:4173`.
- `BOOKKEEPING_OPERATOR_ORGANIZATION_ID`: the Backoffice organization whose members are the
  operators.

Create a dedicated confidential client in the **Backoffice terminal**, in System context, as a
global administrator (not in your host shell):

```sh
admin.oauth-clients.create --name Bookkeeping --application-type native --client-type confidential --redirect-uri http://127.0.0.1:4173/api/auth/callback/backoffice --scope openid --scope profile --scope email --scope offline_access --scope backoffice --client-credentials
```

The native application type allows the local HTTP loopback callback. For production, create a
separate confidential `web` client with an HTTPS redirect URI:
`https://YOUR_BOOKKEEPING_HOST/api/auth/callback/backoffice`.

Keep the returned ID and secret securely; creation is not idempotent. Login alone needs no app
registration or organization installation. Do not reuse the deployment Codemode client. After
updating `.dev.vars`, restart Bookkeeping and approve the requested scopes in Backoffice.

`--client-credentials` lets Bookkeeping's server act as its installation in a connected
organization. To upgrade an existing identity-only client in place, its owning administrator runs
`admin.oauth-clients.update --client-id CLIENT_ID` with the redirect URI, the scopes above, and
`--client-credentials`. Existing users sign in with Backoffice again to grant the new scopes;
consents are never silently widened. `admin.oauth-clients.rotate-secret --client-id CLIENT_ID`
replaces a leaked secret.

Backoffice issues at most 20 client-credentials tokens a minute to one address, so Bookkeeping keeps
its token in each Worker isolate until a minute before it expires (`workers/backoffice/client.ts`).
When Backoffice no longer accepts it, as once it was revoked, Bookkeeping asks for another once, for
credentials in a scope and for provisioning alike. Each call in a scope still exchanges the token
for a credential there, which is where Backoffice checks that Bookkeeping is installed.

The provider uses explicit `/api/auth/oauth2/authorize`, `/api/auth/oauth2/token`, and
`/api/auth/oauth2/userinfo` endpoints because Backoffice does not mount root OIDC discovery. PKCE
uses S256 and the confidential client authenticates using `client_secret_basic`. Every
authorization, token, and refresh request names Backoffice as the OAuth `resource`, which Backoffice
requires before it exchanges a token for execution credentials. Identity comes from authenticated
userinfo, not unverified ID-token decoding. Logging out clears the Bookkeeping session; it does not
log you out of Backoffice.

Provider tokens are encrypted at rest. Better Auth's `/api/auth/get-access-token` and
`/api/auth/refresh-token` HTTP endpoints are disabled, so browsers never receive Backoffice tokens;
only Bookkeeping's server reads them through the Auth Durable Object.

## Registering with Backoffice

One-time setup, as a Backoffice global administrator, from the repository root:

```sh
pnpm --dir apps/bookkeeping backoffice:connect
```

The script signs in through the Leyway CLI, creates Bookkeeping's OAuth client (or repairs the one
in `.dev.vars`: callback URL, scopes, and client credentials), registers the app with `org.read`;
`upload.read` and `upload.modify` (for [documents](#documents)); `packages.install`,
`packages.read`, `pi.modify`, `pi.read`, `models.extract`, `integrations.read`, and
`integrations.execute` (for the [agents](#agent-packages)); `billing.readAllocations` (for
[usage](#usage)); `reson8.transcribe` (for [dictating questions](#asking-about-the-books)); and the
actions declared in `workers/backoffice/actions.ts`; publishes the
[agents' packages](#agent-packages) in Bookkeeping's Marketplace; and writes the client ID, secret,
and both origins to `.dev.vars`. It then finds or creates the operator organization (slug
`bookkeeping-operators`; pass `--operators-slug` to choose another) with the signed-in administrator
as owner, installs Bookkeeping there, and writes its ID to `BOOKKEEPING_OPERATOR_ORGANIZATION_ID`.
Bookkeeping is registered as a first-party app with every provisioning permission: Backoffice skips
its consent screen and permission review, and Bookkeeping may create organizations and
administrations in Backoffice, and create, send, and accept invitations for its users (see
Backoffice's `app/fragno/apps/README.md`). It reads both origins from `.dev.vars` and defaults to
`http://127.0.0.1:5173` and `http://127.0.0.1:4173`; pass `--backoffice-url` or `--bookkeeping-url`
to change them, which also moves the callback and the action endpoint. The app is registered as
`app#bookkeeping`, the name its agents' instructions and packages use. Rerunning converges on the
same client and app, updating its requested permissions and actions in place; as a first-party app,
Bookkeeping has new permissions in every organization within a minute. Action changes apply
automatically to existing installations; pass `--change-approval installation` to make each
installation's owner approve them. Production requires HTTPS.

## Firms and clients

Bookkeeping has three layers, as Brand Intelligence does with ReJot, partners, and brand brains:

- **Operators** run Bookkeeping. They are the members of the operator organization, the Backoffice
  organization in `BOOKKEEPING_OPERATOR_ORGANIZATION_ID`, which Backoffice's administrator creates
  with `backoffice:connect`. Bookkeeping records it with kind `operator`. To anyone else,
  `/operator` does not exist. Operators invite more operators at `/operator/members`.
- **Firms** are accounting firms: Backoffice organizations Bookkeeping records with kind `firm`.
- **Clients** are the businesses whose books a firm keeps: Backoffice organizations the firm
  manages, which Bookkeeping records with kind `client` and their firm, or none once no firm manages
  them.

Backoffice owns the organizations, their members, and their roles (owner, admin, member);
Bookkeeping keeps a read-only copy in the `Directory` object and never changes membership itself.
Backoffice also records that a firm manages its clients: every member of the firm acts in each
client with their role in the firm, owners as admins, without becoming the client's member.
Backoffice's administrator may end a client's management, or move it to another firm, so the
`Directory` keeps the firm Backoffice last named: confirming someone in a client with `org.get` also
records the organization managing it, and a firm's dashboard records the clients Backoffice lists
for it with `organizations.listManaged`, which reaches clients with no member of their own. A client
no firm manages, or one managed by an organization Bookkeeping does not know as a firm, keeps its
books with its own members and has no bookkeeping agent to ask. When Backoffice cannot list a firm's
clients, its dashboard shows the clients the `Directory` knows. Bookkeeping records a change only if
the client's firm is still the one it recorded before asking Backoffice, so an answer that arrives
after a newer one changes nothing. A change records the new firm and starts a new generation of the
client's management, then withdraws the requests asked under earlier generations, then revokes the
shares of every document whose file may still be shared: Backoffice keeps shares whoever manages the
client, and a withdrawn request takes no answer, so its document's page revokes what could not be
revoked then. Requests asked of the new firm meanwhile stand. The `Directory` retries a withdrawal
that fails with an alarm, every minute until it succeeds, as a client may have nobody left whose
visit would. Asking the agent records the generation it read the client's firm under with the
request, and the books refuse a request older than a change they heard of, so a request reaches the
new firm, or none, or is withdrawn. Operators manage no firms: an operator organization managing
them would reach each firm's agent project and the skills in it. People sign up only through
invitations: someone who signs in without one has no access yet.

**Creating a firm.** At `/operator/firms/new`, an operator gives the firm's name and the email of
its owner, who need not have signed in yet. Bookkeeping provisions it with
`organizations.provisionForInvitee`: Backoffice creates the firm with no members and a pending owner
invitation from the operator, who does not become a member, and installs Bookkeeping there.
Bookkeeping then sends the invitation as any other. Operators open a firm only if its owners invite
them. An operator who names their own email owns the firm instead, provisioned with
`organizations.provision`. Resubmitting the form after a failure finds the same firm and the same
pending invitation.

**Creating a client.** The firm's owners and admins create a client at `/f/:slug/clients/new`.
Bookkeeping provisions it with `organizations.provisionManaged`, managed by the firm and with no
members or owner yet, with the creator recorded as its creator, records it under the firm, and opens
its members page to invite the client's owner. The firm's dashboard lists every client, and every
member of the firm opens each. External IDs are prefixed with the kind (`firm:`, `client:`), so a
firm and a client never share one. Clients created before Backoffice recorded management have their
creator as owner and no manager; Backoffice's administrator gives each its firm with
`admin.org.manager.set --org <client> --manager <firm>`.

**Access.** Each request to a firm or client checks the person's membership, or in a client their
firm's, and that the slug is of that kind. A membership Backoffice confirmed in the last minute is
trusted; otherwise Bookkeeping exchanges the person's Backoffice token for a credential in that
organization (`POST /api/backoffice/execution-token`) and reads their roles, and whether they act
through the firm, with `org.get`. When Backoffice refuses, because they were removed or Bookkeeping
was uninstalled, Bookkeeping forgets their membership and answers 404; nothing is deleted. While
Backoffice is unreachable, unconfirmed access answers 503. Installed apps cannot ask which
organizations someone belongs to, so `/start` and the switcher show the memberships Bookkeeping
recorded: from creating an organization, accepting an invitation, or a confirmed visit. Clients
someone reaches through their firm are not among them: the firm's dashboard lists those.

**Members.** A firm's and a client's members pages list members with `org.members.list` and pending
invitations with `org.invitations.list`, as the viewer, and replace the copy's memberships with the
list; the firm's people a client does not list keep their own confirmation. Members show the names
people gave Bookkeeping.

**Inviting.** Owners and admins invite on the members page: Bookkeeping creates the invitation with
`invitations.create` as the inviter, so Backoffice applies their current role (only owners invite
owners). In a client, the firm's owners and admins invite as its admins, and invite its owner while
it has none. Apps cannot use `org.invitations.create`, which only people acting directly may.
Backoffice then emails the invitation in Bookkeeping's name with `invitations.send`, linking to
`/invitations/:invitationId`; the page shows the link too, to send by hand when Backoffice cannot
email, as a local Backoffice without Resend cannot. The invited person signs in there, with
Backoffice's sign-in page already showing the invited address; someone signed in with another
address is offered to log out first, and Backoffice then asks them to sign in, as every sign-in
does, with the invited address as the login hint. They then join: Bookkeeping calls
`invitations.accept`, and Backoffice checks that the invitation is for their verified address.
Someone who signs in without the link finds their unexpired invitations on `/start`. Invitations
made in Backoffice itself show on the members page without a link; their invitees find the
organization once they open it.

### Backoffice actions

Backoffice calls Bookkeeping too: an organization's members and agents run `organization.get`
through the `app#bookkeeping` integration connection, e.g.
`integrations.execute --connection-id 'app#bookkeeping' --action-id organization.get --input-json '{}'`,
or through a client from `integrations.generateClient`. `workers/backoffice/actions.ts` serves
`POST /api/backoffice/actions`: it verifies Backoffice's per-request token with
`createAppActionVerifier`, then describes the firm or client the request was signed for.

Agents also keep an administration's books with the actions in
`workers/backoffice/books-actions.ts`, one per operation of its pages. Each declares zod input and
output schemas, which registration sends as JSON Schema and the handler parses with. They run in the
administration's Backoffice project, where the signed project picks the books; or, for the
[bookkeeping agent](#the-bookkeeping-agent), in the agent project of the firm keeping them, where
every input names the administration as `administration` and Bookkeeping checks that it is one of
the firm's clients'. Calls in any other scope are refused. Inputs name accounts, journals,
customers, suppliers, and dimensions by code and amounts as decimals; `books.describe` lists them.
Entries read as they are written: a line `entries.list` or `entries.get` gives posts unchanged, so
an agent books a document by copying the lines of a similar entry. A line in the books' functional
currency gives neither its currency nor a functional amount. The reports add up the trial balance's
totals: the profit and loss over a range of a fiscal year's periods, and the balance sheet at a
period's end, with every earlier fiscal year and their results in equity, since the books carry no
closing entries.

| Access                       | Actions                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anyone Backoffice signs for  | `books.describe`, `entries.list`, `entries.get`, `accounts.lines`, `reports.trial-balance`, `reports.profit-and-loss`, `reports.balance-sheet`, `parties.list`, `parties.open-items`, `documents.list`, `documents.get`, `bank.accounts.list`, `bank.transactions.list`, `bank.transactions.get`; in the administration's project, `firm.ask` |
| Members and the firm's agent | `documents.propose`, `documents.decline`, `bank.transactions.propose`, `bank.transactions.decline`                                                                                                                                                                                                                                            |
| Members                      | `entries.post`, `entries.reverse`, `parties.create`, `settlements.create`, `settlements.reverse`                                                                                                                                                                                                                                              |
| Owners and admins            | `accounts.create`, `accounts.update`, `journals.create`, `dimensions.create`, `dimension-values.create`, `currencies.add`, `fiscal-years.open`, `periods.reopen`                                                                                                                                                                              |

Only people close and lock periods, on the settings page. Changing the books needs a person: calls
Backoffice makes as the installation, for automations such as the agents Bookkeeping prompts, only
read, and in a firm's agent project, where the [bookkeeping agent](#the-bookkeeping-agent) works,
also answer requests for proposals for documents and bank transactions, which posts nothing. The
[books' assistant](#asking-about-the-books) in the administration's project only reads, and asks the
firm (`firm.ask`), which changes nothing in the books. In a firm's agent project only the
installation's calls are taken: people keep their clients' books in the clients' projects. The
person must have signed in to Bookkeeping, which names them on the entries and settlements their
agent makes ("Ada Lovelace via Backoffice"). Their roles are confirmed as the pages confirm them: a
membership Backoffice confirmed within the last minute is trusted, otherwise Bookkeeping asks
Backoffice again with their stored authorization. An entry's reference, such as an invoice number,
is unique in its journal, so an agent posting again after a lost answer cannot post twice. The
ledger's refusals answer HTTP 422 with its message, which Backoffice passes to the agent.

After changing the actions, run `pnpm backoffice:connect` to register them.

## Agent packages

Bookkeeping's agents, the firm's [bookkeeping agent](#the-bookkeeping-agent) and each
administration's [assistant](#asking-about-the-books) and [company-details agent](#company-details),
come from Marketplace packages it publishes in its own Marketplace in Backoffice, which only
Bookkeeping's installations install from (see Backoffice's `app/fragno/apps/README.md`, "App
packages"). They live in `marketplace/`: `bookkeeper-agent` for the firm's agent project and
`books-agent` for each administration's project, each a `manifest.json` with its listing and the
version Bookkeeping ships, and that version's files under `package/`:
`.marketplace/installation.json`, the declaration defining its agents, routes, and events, and the
files installed beside them in `/workspace/bookkeeping`. Bookkeeping keeps only the version it ships
on disk; earlier ones stay published in Backoffice (`workers/backoffice/agent-package-releases.ts`);
the workers bundle the files with `import.meta.glob`, and `backoffice:connect` reads them from disk.
Bookkeeping's events come from `app:<its app ID>`, which each Backoffice gives it, so the files name
the source as `{{eventSource}}`, which publishing fills in. `pnpm backoffice:connect` publishes them
as `app:bookkeeping#bookkeeper-agent` and `app:bookkeeping#books-agent`.

Among `bookkeeper-agent`'s files is `work-queue.page.js`, a Backoffice page the firm opens from its
agent project's dashboard: what Bookkeeping asked the agent, across all the firm's clients, and how
far the agent got with each request, waiting, queued, working on it, failed, or ended without an
answer, with what it answered lately. It reads the state of Bookkeeping's request events, which name
each request's document or transaction, client, and administration, and the agent's turn events,
which name the request they work on. A request the books have not managed to tell the firm of yet is
not in the queue; its page in Bookkeeping says so.

The Directory installs each package in its projects with `packages.install`, as Bookkeeping's
installation, and follows the install with `packages.status`
(`workers/backoffice/agent-packages.ts`). It records each project's installed version in
`agent_package`: it starts installing when the project is recorded, a firm's agent project when an
owner or admin opens the firm and an administration's when it is created, and when it starts, after
a deploy, it installs the version Bookkeeping ships wherever another is installed. Its alarm takes
the steps, twenty projects at a time, one after another; a step Backoffice refused or failed, or an
install that failed, waits ten seconds, doubling with each failure in a row up to an hour, and the
install's error is logged. A failure retrying cannot fix, as when Backoffice no longer accepts
Bookkeeping's OAuth client or rejects a request as invalid, fails the alarm instead. An install
still running is followed until it finishes before another version's starts, as after a rollback
during an upgrade: Backoffice would run both, and the older could undo the newer. The Directory
records an install before it asks for it, so one whose answer never arrived is asked for again,
which answers with its run while it runs; one Backoffice refused, as a version not published yet,
started nothing, so the next step installs the shipped version. Backoffice keeps a package's agent
as its release declares it, so members can neither change nor delete it, and only Bookkeeping
uninstalls the package while it is installed. When Bookkeeping finds the bookkeeping agent missing
as it tells the firm of a request, as after its owners uninstalled Bookkeeping, removed the package,
and installed Bookkeeping again, the Directory installs the package again and the books tell the
firm once more shortly after. An agent of the package's name the members defined, as Bookkeeping
defined its agents before it shipped packages, becomes the package's when it is identical to the
package's agent; one that differs blocks the install until they delete it.

Published versions never change. To change a package, change its files under `package/`, set a new
version in its `manifest.json`, deploy, and run `pnpm backoffice:connect` first, which publishes it:
until a version is published, installing it fails and is retried. Between the deploy and the
install, a project's agent runs the previous version's instructions, so the actions keep accepting
what the previous version calls them with.

## Administrations

An administration is the books of one business. A client can have several, e.g. for a holding and
its subsidiaries; everyone in the client's workspace opens them, and owners and admins create them
at `/w/:slug/administrations/new` with a name and the currency the books are kept in. Creating one:

1. creates its Backoffice project with `projects.provision`, as the person creating it, so
   Backoffice agents can work on the administration in that project;
2. opens its books in a new `Books` object named by the project's ID (`workers/books`; see its
   README), ready to post to: this calendar year in monthly periods, journals for general, sales,
   purchase, and bank entries, and a small chart of accounts;
3. records it in the `Directory` object, which lists a client's administrations.

The form carries an identifier chosen when it was shown, and each step is idempotent, so submitting
it again after a failure, such as Backoffice being unreachable, finishes the steps left instead of
creating a second administration. Bookkeeping owns which projects are administrations: projects made
in Backoffice itself are not, and renaming or deleting a project there does not change the
administration.

## Books

An administration's books are the double-entry ledger of `@fragno-dev/ledger`
(`packages/fragment-ledger`), which runs in its `Books` object. The ledger enforces the rules:
entries balance and are final once posted, periods must be open, lines on receivable and payable
accounts belong to a customer or supplier. The pages under `/w/:slug/a/:administration` show its
refusals as form errors:

| Path                                   | What                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| the books' own path                    | A journal's entries, newest first; `?journal=` picks the journal                                  |
| `/entries/:journal/:entryNumber`       | One entry, named by its journal's code, e.g. `/entries/SAL/3`, and reversing it                   |
| `/entries/new`                         | Posting an entry: its lines, with a customer or supplier, currency, and dimension values          |
| `/documents`, `/documents/:documentId` | Uploading documents and listing them; one document, its proposed entry, booking it, or dismissing |
| `/bank`, `/bank/:bankAccountId`        | The bank accounts and adding one; one's statements imported, and its transactions to book         |
| `/bank/transactions/:transactionId`    | One bank transaction, booking it as a payment that settles open items, and the entries booking it |
| `/accounts`, `/accounts/:accountId`    | The chart of accounts and adding to it; an account's lines, and renaming or deactivating it       |
| `/trial-balance`                       | Each account's totals for the fiscal year through a period; `?period=` picks it                   |
| `/parties`, `/parties/:partyAccountId` | Customers and suppliers; one's company details, open items, settling them, and undoing that       |
| `/settings`                            | Fiscal years, and closing, reopening, or locking their periods; journals, dimensions, currencies  |
| `/ask`                                 | Asking the books' assistant about them                                                            |

The client's sidebar lists these pages under the administration's name while its books are open.
Everyone in the client's workspace keeps the books: posting and reversing entries, adding customers
and suppliers, and settling their items. A reversal settles the open items of the entry it reverses.
Owners and admins also set them up: the calendar, journals, dimensions, currencies, and chart of
accounts. Entries and settlements record the name of the person who made them. Amounts are entered
as decimals with a dot or a comma and no thousands separators.

### Documents

Members upload the books' documents, such as invoices and receipts, at `/documents`, and book each
from its page: **Book** opens the new-entry form beside the document, with the document's date to
fill in. Uploading also asks the [bookkeeping agent](#the-bookkeeping-agent) to propose the entry.
Booking posts the entry and records the document as its source document in the ledger, in one
transaction (`workers/books/documents`, a Fragno fragment that uses the ledger's services). A
document is booked once: reversing its entry makes it to book again, and booking it again keeps the
date it was first booked with. Reversing that reversal books the document again too, so it is
refused unless the document is to book. A document that is not to be booked, such as a duplicate, is
dismissed; a booked one is not. An entry's page links to the document it books.

Documents' files are blobs of the administration's Backoffice project, keyed
`documents/<document ID>/<random ID>/<filename>`, where its agents work too. Bookkeeping stores them
as the person: `blobs.createUpload` gives a presigned storage URL that Bookkeeping PUTs the bytes
to, so they never pass through Backoffice, and `blobs.completeUpload` makes the blob. It serves them
at `/documents/:documentId/file`, reading them from storage through `blobs.createDownloadUrl`. It
accepts PDFs and PNG, JPEG, and WebP images, by their first bytes rather than the type the browser
sends, of at most 20 MB: the most `models.extract` reads in one call, so the firm's agent can read
any document. It records each file's SHA-256 hash, and refuses to show a file changed or deleted in
Backoffice since its upload, reading no more of it than the document's size. The upload form carries
an ID chosen when it was shown, and the file is stored before the document is recorded, so uploading
again after a failure records the document once. Each send stores its file under a key of its own,
as a second upload of a key replaces the first before it completes: sends of the same form at once,
as a double click makes, would otherwise fail each other. The send that records the document second
removes the file it stored, and another file sent with the same form is stored beside the
document's, never over it. The upload's body is read only up to the largest upload, so a larger one
is refused unread.

#### The bookkeeping agent

Uploading a document asks the `bookkeeper` agent of the firm keeping the books to propose the entry
booking it, when a firm keeps them. The agent lives in the firm's own Backoffice project,
`Bookkeeping agent`, so the skills the firm gives it never reach a client's workspace, where the
client could read them. Bookkeeping provisions that project the first time one of the firm's owners
or admins opens the firm, since Backoffice creates a project as a member of the firm who authorized
Bookkeeping; until then, asking the agent says the firm has not set it up.

To ask, Bookkeeping shares the blobs under the document's key prefix from the administration's
project with the firm's agent project (`shares.create`), which reads them read-only as blob keys
under `/shared/document-<hash>/` (`shares.accept`); asking again reuses the share that stands. A
document's ID is unique only in its administration, and the firm's agent serves all its clients, so
the share's name hashes the administration's ID with the document's, and the prompt's request ID
names both. Answering the request revokes the share, as does the document's page when it shows a
document whose request was answered, or that was booked or dismissed, so the firm reads a client's
file only while it is asked about it. Each request records that the file may be shared, and a
revocation records that it is not, so revoking asks Backoffice only while the file may be shared. A
request asked while a revocation runs may reuse the share it revokes, so a revocation that finds a
request awaiting an answer shares the file again. An answer may also come while the file is being
shared for its request, before the share exists, so sharing records the file shared again
afterwards, and revokes it again, without asking the agent, when the request no longer awaits an
answer.

Bookkeeping does not prompt the agent about a request: it tells the firm what it asks, and a
workflow in the firm's agent project asks the agent. Recording a request triggers a durable hook in
the books (`workers/books/proposals`), which the `Books` object's alarm runs once the request
commits: it fires a `proposal.changed` event in the firm's agent project with `events.fire`, as
Bookkeeping's installation (`workers/backoffice/request-events.ts`). Its payload names the request's
`subject` (`document:<administration ID>:<document ID>`, or `transaction:…`), its `requestId`, its
`status`, `requested`, and the `prompt` to answer it with, naming the administration and where the
file is shared. A document's request is told once its file is shared; a bank transaction's at once.
When the request ends, answered, withdrawn as the firm changed, or because a person booked or
dismissed its subject first, the books tell the firm again, with the status it ended with and no
prompt. Each event names its request and status as its idempotency key and occurred when the change
did, so one told again after a failure is stored once and a late one does not overtake a later
change. A failure is retried, ten attempts over up to an hour. The `bookkeeper-agent`
[package](#agent-packages) defines the event type with the subject as its key path, so its state in
the firm's project keeps each subject's latest, which the firm can read.

The package's `bookkeeping-requests` route starts a run of its workflow,
`automations/bookkeeping-request.workflow.js`, for each `requested` event, named for the request:
its ID with every character but letters, digits, `-`, and `_` made a `-`, as Backoffice makes the
values in an instance ID safe. Each request so runs once, and the firm sees each as a run of its
own. The run asks the `bookkeeper` agent with `pi.submitPrompt`, in a subagent under the request's
own ID, by which Bookkeeping follows the agent's work, with its prompt: each document runs in a new
conversation of the agent, beside the others, so documents uploaded together are read side by side
and no document sees another's text. The run then waits for the subagent's turn to end: the
package's routes send each of the agent's `turn.completed`, `turn.failed`, `turn.aborted`, and
`queue.dropped` events about a request to the run named for it, and the run records how the turn
ended and why it failed. A turn that ended without an answer is Bookkeeping's to show, for people to
ask again. The run acts as an organization automation with the permissions the work takes: `pi.read`
and `pi.modify` to ask the agent, and for the agent's turns, which run with the run's permissions
narrowed by the agent's, `upload.read`, `models.extract`, `integrations.read` (to read the actions'
input schemas), and `integrations.execute` on `app#bookkeeping` alone, which installing the package
approves. The agent's calls to Bookkeeping arrive as the installation's, the run not being a person:
they read the books and answer requests (`documents.propose`, `documents.decline`, and their
`bank.transactions` counterparts), and every other change is refused, whatever a document or a bank
transaction tells the agent. Backoffice bills the turns to the firm.

How the agent books a document is the `bookkeeping` skill its package installs at
`/workspace/bookkeeping/skills/bookkeeping/SKILL.md`, which its instructions tell it to read and
follow. The skill is marked `disable-model-invocation: true`, so Backoffice offers it to no agent:
the firm's other agents never pick it up. Following it, the agent reads the document with
`documents.get` and `models.extract`, the books with `books.describe` and `entries.list`, and
answers with `documents.propose`, an entry as `entries.post` takes it that must balance, or with
`documents.decline` and why. Every request ends with an answer: when a call fails, the agent fixes
it and tries again, and declines with what went wrong when it still cannot read what it needs. Each
prompt gives the administration's ID as the `administration` to pass, beside the books' name, which
the agent once passed instead. It cannot post: people review proposals. The document's page shows
the proposal and the agent's note, and **Review and book** opens the new-entry form filled in from
it; the documents list marks documents with a proposal. A proposal is checked against the books when
made, and again by the ledger when booked: it puts no line on a bank account, which `books.describe`
marks `bank`, as the bank's transaction books the payment.

The agent proposes how to book bank transactions too ([Bank accounts](#bank-accounts)), by the same
skill: it reads one with `bank.transactions.get`, and answers with `bank.transactions.propose` or
`bank.transactions.decline`. Nothing is shared for it: the actions give the transaction, and the
request IDs begin `transaction:<administration ID>:<transaction ID>:`. The agent's proposals for
both live in the proposals fragment, `workers/books/proposals`, whose withdrawals, when the firm
changes, cover both; the document's or transaction's own fragment refuses a request or answer about
one that is not to book, in the same transaction. Its page asks, shows progress, and asks again as a
document's does (`app/books/bookkeeper-proposal.tsx`, `app/books/bookkeeper.server.ts`).

Each document has the agent's proposal (`workers/books/proposals`, a fragment that keeps them for
anything to book): asked, under a request ID; the proposed entry; or the reason it proposes none. It
is the latest word on the document, not a history, and no approval: people book as they see fit, and
the proposal only fills in the form. The request is recorded before the firm is told of it, so one
that never reached the agent shows. While it is unanswered the document's page asks Backoffice where
it stands with `pi.prompt.get`: waiting, running, failed with the reason, or finished without an
answer; before the agent started on it, the books say whether they are still telling the firm, gave
up with the reason, or told it, so it waits for the agent; a document's request whose file was never
shared was never told; or that Backoffice cannot say, e.g. while it cannot be reached. For a request
the agent received, it also lists the steps of the agent's work so far, from the subagent's
`pi.agent.activity`: Bookkeeping's own actions it ran, its reads of the file with `models.extract`,
and its other work, as work. What that work was stays on the server: it follows the firm's skills
and instructions, which are the firm's, not the client's. The agent answers before its turn ends, so
the page reads the document again before showing a finished turn without an answer. While waiting or
running, the page asks again every 5 seconds while it is in view, since nothing tells Bookkeeping
when the agent's turn ends. All but those still being told, or queued or running in Backoffice,
offer **Ask again**, which sends a new request. The prompt names its request, and the agent's answer
names it back: an answer counts only while the document awaits that request, so an earlier request's
subagent still running, or one that can no longer read the file once the first answer stopped
sharing it, cannot replace the answer. An agent's answer must name a request about the document,
whose IDs all begin `document:<administration ID>:<document ID>:`: one that does not, as when the
agent shortened the ID, is refused with how to give it, rather than as a request answered since,
which the agent stops at. A person's agent may answer without a request, replacing any answer. The
upload asks under one request ID, and only while the document has no proposal, so sending it again,
even twice at once, asks once and never undoes an answer. Booking or dismissing a document withdraws
the request it awaits, and the agent's actions refuse documents that are not to book.

### Bank accounts

Owners and admins add the administration's bank accounts at `/bank`, each with its IBAN, the code of
its ledger account, and the journal its transactions are booked in (`workers/books/banking`, a
Fragno fragment beside the documents'). Adding one creates its ledger account, in the books'
functional currency, which takes only the entries booking its transactions: the ledger refuses every
other entry with a line on it, a document's included. Its balance in the ledger is then the bank's
once every transaction is booked, so booking a transaction is all reconciling takes. Its lines come
from the bank, which names no dimension values, so it takes no dimension rules; the journal chosen
must be one of the books'. A document paid by bank is booked on its supplier's or customer's
account, which the payment then settles; one with neither, such as a receipt, on
`1090 Payments to match`, which new books start with in place of a bank account.

Members import a bank account's statements on its page from a CAMT.053 file, as Dutch banks export
it (`camt053.ts`, any version). An import refuses a file that is not a complete XML document, as one
cut short could still add up; a date that is no day of the calendar; a file of another account; a
statement whose entries do not add up from its opening to its closing balance, one ending before the
last imported, one starting on a day the statements before it cover, and one that does not open with
the closing balance of the statement before it, so a missing statement shows instead of the books
drifting from the bank. Balances alone would let a statement repeating imported days through, when
the movements it repeats add up to nothing, and import them twice. It imports a file's statements
oldest first, in one transaction: all of them or none. Statements are known by the bank's ID, so
importing a file again skips the statements imported before, and refuses one whose ID was imported
saying something else, compared by a SHA-256 hash of the statement as read, as an import cannot be
undone; the account records the last one's end and closing balance with a version check, so two
imports at once cannot both continue it. Each booked entry of a statement is one transaction, of one
payment or a batch of several, with the counterparty's name and IBAN and the payment's description
from each; pending entries are left out. The account's first statement also records the balance it
opened with, as a transaction to book once, e.g. against equity. `scenario/fixtures/statement.xml`
is March 2026's statement of Analytical Engines' account, which pays the invoice in `invoice.pdf`,
to import by hand.

The page lists the transactions to book, or all of them, latest first. A transaction's page books it
as a payment from or to a customer or supplier: Bookkeeping suggests those the counterparty's IBAN
paid or was paid by before, then those named like the counterparty, and of the one chosen, the open
items on the other side whose reference the payment's description names whole, so `INV-10` names no
`INV-1`, else the one it pays exactly. Booking posts, in one transaction, the bank's line and one on
their account that settles the items chosen, by the amounts given, as it posts (the ledger's
settling lines); what it paid beyond them stays open on their account. Anything else, such as bank
costs or the opening balance, is booked with **Book with an entry**: the new-entry form with the
bank's line, which the books add to the lines submitted. Either way the entry posts on the date the
bank booked the transaction, and the books refuse one that moves the bank account's ledger account
by any other amount or posts to another bank account; a transfer between two goes through an account
in between. Booking a transaction to a customer or supplier records its counterparty's IBAN as
theirs, when it paid one counterparty. A transaction is booked once: reversing its entry makes it to
book again, and reversing that reversal books it again, so it is refused unless the transaction is
to book. Each transaction records whether it is booked, beside the ledger's entries and in the same
transaction, so those to book list by index. An entry's page links to the transaction it books.

An import asks the firm's [bookkeeping agent](#the-bookkeeping-agent) how to book each new
transaction that the payment form, as it starts, does not book whole as settling what it pays
(`app/banking/matching.server.ts`), under request ID `…:import`, once, recording every request in
one call to the books, which tell the firm of each. Opening balances are left to people: the bank
does not say what the books held before. The agent proposes a payment, by or to a customer or
supplier and settling which of their open items for how much, each within what it has outstanding
and together within the payment, which the payment form then starts from; or an entry's lines
besides the bank's, which must balance it and put nothing on a bank account, and which **Review and
book** fills the new-entry form in from. The list marks transactions with a proposal, and a
transaction's page asks the agent, again or for the first time.

### Asking about the books

**Ask** opens a chat with the `books` agent in the administration's own Backoffice project, which
answers questions about its books: what was booked and why, balances, open items, and what the
numbers mean. It shows the conversation as Backoffice's agent chat does, with the components of
`@fragno-private/backoffice-chat`, and everyone in the client's workspace, the firm's members too,
shares its one conversation. The agent lives with the client, so it reads only these books, the
firm's skills never reach it, and Backoffice bills its turns to the client.

The agent comes from the `books-agent` [package](#agent-packages) installed in the administration's
project, which grants it `upload.read`, `models.extract`, `integrations.read`, and
`integrations.execute`. Until the first question provisions the agent's conversation, as
`pi.agent.get` says, the page shows a start panel. Bookkeeping asks, stops, and resumes the agent as
its installation, through `ask/agent`: its calls to Bookkeeping then only read the books, whoever
asks and whatever a document tells it. A question joins the running turn and resumes a stopped agent
(`whenBusy: "steer"`, `whenPaused: "resume"`), as in Backoffice. The browser follows the
conversation over the agent's `pi.agent.watch` socket, straight from Backoffice: for each
connection, `ask/agent` asks `pi.agent.watchTicket` as the person, so Backoffice checks they may
read the agent, and returns the socket's URL with the ticket. Earlier messages, from before the
agent's newest compaction, load a page at a time through `ask/history`, which reads
`pi.agent.history` as the person too.

The chat shows the agent's work as Bookkeeping's steps, such as "Read an account's lines 1000", not
its code: `app/books/agent-steps.ts` names them for the chat and for the agent's work on a proposal
alike. The agent links what it names with relative links by code, such as `accounts/1000` or
`entries/SAL/3`, which `app/ask/books-links.ts` resolves to the pages before Streamdown's hardening
would block them.

Files attached to a message are uploaded through `ask/documents` as the books' documents when it is
sent, and Bookkeeping asks the firm's bookkeeping agent about each, as for uploads on the documents
page; the message names their blobs, as Backoffice's chat names a message's files, and shows them
linking to their documents.

The composer's microphone dictates a question with Reson8, as in Backoffice's chat, through the
dictation adapter of `@fragno-private/backoffice-chat`. The browser streams the microphone to
Backoffice's `reson8.realtime.stream`, which relays it to Reson8 and bills its audio. For each
stream, `ask/dictation` asks `reson8.realtime.ticket` as the person, so Backoffice checks they may
transcribe, under the administration's allocation, as the conversation's usage, and returns the
stream's URL with the ticket.

When the books cannot answer, the agent asks the firm with `firm.ask`, which the Directory records.
The firm's dashboard lists its clients' waiting questions, each linking to its conversation. The
Directory keeps a question's first answer before Bookkeeping delivers it into the conversation, as
its installation, under a request ID of the question, for the agent to pass on. Should delivering
fail, the dashboard shows the kept answer with "Send again"; a later answer, from a page opened
earlier, sends the kept one too, so the conversation and the Directory hold the same answer, and it
arrives once.

### Company details

A customer's or supplier's page keeps its company details beside the ledger's name: its registration
number, such as a KvK number, VAT number, IBAN, and address (`workers/books/party-details`, one row
per ledger party). Anyone keeping the books edits them.

**Fill in from your connections** looks them up in the person's own connections, such as a company
register or accounting package they connected in their personal workspace in Leyway, and fills in
the form with what it found for them to check and save; nothing is saved until they do. Bookkeeping
prompts the `company-details` agent of the administration's project, from the `books-agent` package,
as the person, each lookup in a subagent of its own, and the page follows it with `pi.prompt.get`
under `?lookup=<request ID>`. Bookkeeping asks organizations for their members' personal workspaces
(`requestedMemberReach`), so the agent reaches the person's connections once they let Bookkeeping
into their personal workspace for this client (Backoffice's `app/fragno/apps/README.md`, "Members'
personal workspaces"), and answers with JSON, which `app/books/company-details.server.ts` validates.
Until they let it in, the agent passes on Backoffice's refusal, and the page links to where they do,
Backoffice's page for this client's organization only. The lookup's conversation stays in the
administration's project, so whoever can read the project's agents reads what it found. When the
project has no `company-details` agent, a lookup installs the package again, as the chat does. A
lookup whose submission failed is retried with its request ID, as it may have started though
Backoffice's answer was lost, so a retry never starts a second lookup.

To try it locally against Backoffice:

1. Run `pnpm backoffice:connect` to register what Bookkeeping requests and publish the package with
   the agent.
2. Run `pnpm company-register:serve --token dev`: a made-up company register as an MCP server on
   `http://127.0.0.1:5899/mcp` (`scripts/company-register-mcp.ts`), with `search_companies` and
   `get_company`. It logs each call, so you see when a lookup reached it. Leave out `--token` to
   connect it without credentials.
3. In your personal workspace in Leyway, connect it as an MCP server with bearer token `dev`, as
   `mcp#company-register`.
4. Add a supplier named after one of its companies, such as Babbage Works or Acme Supplies, and use
   **Fill in from your connections** on its page. Bookkeeping links where you let it into your
   personal workspace in Leyway; allow it, then fill in again.

Bookkeeping is not live, so its storage keeps no compatibility: books are set up only when their
administration is created, and administrations from before a storage change do not open. Delete
`.wrangler/state` to start over locally.

## Usage

Everything Bookkeeping starts in Backoffice is allocated on its `client` axis to the client, the
administration, and the task it is for (`workers/backoffice/usage.ts`; see Backoffice's
`app/fragno/billing/README.md`, "Allocation"): the `proposal.changed` events telling a firm of a
request, so the run asking the bookkeeping agent, its subagent's turns, and the models it calls; the
questions people ask and the firm's answers in the **Ask** chat; and company-details lookups. The
task, the path's last segment, is the document or bank transaction a request is about, across every
request about it, or the lookup; the chat is no task of its own, so its path ends at the
administration. Backoffice bills that work to whoever pays for it, the firm for its agent and the
client for its administrations' agents, and labels each charge with the path.

Bookkeeping reads it back as its installation with `billing.allocations.branch`. Each organization
pays from its own ledger, so usage pages follow the ledgers: each page is one node of one ledger's
tree, one read of what the node cost in the six months up to the month shown, and what its costliest
children cost in that month, by kind of work (agents' turns, model calls, Workers AI, web search,
and what was charged before Backoffice recorded kinds). Pages name up to 200 clients or
administrations and 50 pieces of work; the rest are summed in one row. A ledger Backoffice cannot be
reached for, or in which Bookkeeping is not installed, shows as unavailable; any other failure fails
the page. A client's and an administration's usage opens only while Backoffice confirms the firm
still manages the client, as its books do.

- In a firm, **Usage** (`/f/:slug/usage`) shows what its bookkeeping agent cost it, from the firm's
  ledger, by client; each client opens its administrations, and each administration the documents
  and bank transactions the agent proposed bookings for, the costliest first, with the rest summed
  as other work.
- In a client's workspace, **Usage** (`/w/:slug/usage`) shows its owners and admins what the
  assistants in its books cost it, from its own ledger, by administration; each opens the
  company-details lookups, each named after its party, and the questions asked in **Ask**.

No page adds up two ledgers: what a firm's agent cost and what a client's assistants cost are
different payers' money.

## Layout

`app/` holds the React Router pages and `workers/` the Cloudflare Worker. Both are organized by
feature: a page sits with its server code and scenario tests, and each Durable Object has its own
folder with its migrations.

| Path                  | Holds                                                                     |
| --------------------- | ------------------------------------------------------------------------- |
| `app/auth`            | the session, the auth client, and signing in and out                      |
| `app/public`          | pages outside the areas: home, login, help, name, account                 |
| `app/shell`           | the frame every area shares, its modes, and the places someone can go     |
| `app/organizations`   | `/start`, access confirmation, and provisioning firms and clients         |
| `app/operator`        | the operator's area: every firm, creating firms, and the operators        |
| `app/firms`           | a firm's area: its clients, creating clients, and its members             |
| `app/clients`         | a client's workspace: its administrations and its members                 |
| `app/administrations` | creating an administration                                                |
| `app/books`           | an administration's books: journal, accounts, reports, parties, setup     |
| `app/documents`       | an administration's documents: uploading, booking, and their files        |
| `app/banking`         | an administration's bank accounts: importing statements, booking payments |
| `app/ask`             | asking an administration's assistant about its books                      |
| `app/members`         | a firm's or client's team: members, invitations, and inviting             |
| `app/invitations`     | inviting someone, and accepting an invitation                             |
| `workers/worker.ts`   | the Worker's `fetch` entry, which exports the Durable Objects             |
| `workers/auth`        | the `Auth` object                                                         |
| `workers/directory`   | the `Directory` object                                                    |
| `workers/backoffice`  | Backoffice's API client and the actions Backoffice calls, books ones too  |
| `workers/books`       | the `Books` object, the books it opens, its documents, the reference SQL  |
| `scenario/`           | the scenario test harness                                                 |

## Checks

```sh
pnpm types:check
pnpm test
pnpm build
```

Scenario tests (`*.scenario.test.ts`) run Bookkeeping's pages and Durable Objects in Node with
`scenario/bookkeeping-scenario.ts`:

- Durable Objects run their Cloudflare code unchanged on `FakeDurableObjectState`
  ([`@fragno-private/fake-cloudflare`](../../packages-private/fake-cloudflare)): `storage.sql` on
  in-memory SQLite, KV, transactions, alarms, and `blockConcurrencyWhile`. Calls cross a fake RPC
  boundary that copies arguments and results and keeps only errors' names and messages.
- `cloudflare:workers` resolves to that package's `cloudflare-workers.ts`, whose `env` holds the
  running scenario's bindings.
- `FakeBackoffice` ([`@fragno-private/fake-leyway`](../../packages-private/fake-leyway)) serves the
  Backoffice HTTP calls Bookkeeping makes, parsed with `@leyway/api`'s schemas; requests to any
  other origin fail.
- Browsers keep cookies and run Bookkeeping's routes through React Router's static handler, so
  layout loaders, actions, and redirects behave as in production.
- `practice()` sets up an operator, a firm whose owner accepted the invitation, and its first
  client; `advanceTime()` moves the clock.
- `scenario/fixtures/invoice.pdf` is a realistic one-page purchase invoice to Analytical Engines,
  with four lines at 21% and 9% VAT, to upload in scenarios or by hand.
  `scenario/fixtures/invoice.ts` renders it and exports `INVOICE`, what it says, to compare an
  extraction with; after changing it, `pnpm fixtures:generate` writes the PDF again, byte for byte
  the same when nothing changed.
- `scenario/fixtures/statement.ts` renders bank statements of Analytical Engines' account as
  CAMT.053 files; `marchStatement(year)` pays the invoice. `pnpm fixtures:generate` writes 2026's as
  `statement.xml`.

## Deployment

From `apps/bookkeeping`, set the production URL and a separate production secret:

```sh
pnpm exec wrangler secret put BETTER_AUTH_SECRET
pnpm exec wrangler secret put BOOKKEEPING_BASE_URL
pnpm exec wrangler secret put BACKOFFICE_BASE_URL
pnpm exec wrangler secret put BACKOFFICE_OAUTH_CLIENT_ID
pnpm exec wrangler secret put BACKOFFICE_OAUTH_CLIENT_SECRET
pnpm exec wrangler secret put BACKOFFICE_APP_ID
pnpm exec wrangler secret put BOOKKEEPING_OPERATOR_ORGANIZATION_ID
pnpm deploy
```

Set `BOOKKEEPING_BASE_URL` to the final HTTPS origin (your Workers URL or custom domain). Do not use
the example secret in production. Deployments create the SQLite Durable Object namespaces. The `v4`
migration deletes the former `Workspaces` and `Workflows` objects and their data, which self-serve
sign-up created.

## Schema

Each Durable Object applies versioned SQL migrations in order before serving requests; each one
commits atomically with its version. They use Fragno's Kysely Durable Object dialect, which does not
support Better Auth migration introspection, so schema changes are new migration files rather than
edits to existing ones.

Each object's migrations are numbered files in its `migrations/` folder. An object records how many
it has applied, not their names.

- `workers/auth/migrations/0001-better-auth.sql`: Better Auth 1.7.1's default schema for users,
  sessions, and accounts.
- `0002-organizations.sql` and `0003-backoffice-owner.sql`: Bookkeeping's former organizations and
  their links to Backoffice, which `0004-drop-organizations.sql` drops.
- `workers/directory/migrations/0001-directory.sql`: the `Directory` object's organizations,
  memberships, invitations, and administrations, and `0002-operators.sql` the `operator` kind.
- `Books` holds the tables of the ledger fragment and of the documents fragment, which Fragno's
  `migrate` creates and upgrades when the object starts.
