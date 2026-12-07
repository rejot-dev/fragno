# CRM

A deliberately small CRM: the reference **third-party** app built on Leyway. It is an independent
product with its own accounts; Leyway is an integration it offers, the way a product offers a Slack
or GitHub app. Compare [Bookkeeping](../bookkeeping), the first-party reference, which runs on
Leyway's identity. The
[`backoffice-apps` skill](../../.agents/skills/backoffice-apps/third-party.md) explains the
integration this app implements.

The CRM is **single-tenant**: one deployment is one company's. It is an example, never deployed, so
anyone can sign up: the first account administers it, and everyone after is a member. Make another
admin in the `Auth` object's database (`UPDATE "user" SET "role" = 'admin' WHERE "email" = …` in
`.wrangler/state/v3/do/fragno-crm-Auth/*.sqlite`). Only admins connect the CRM to Leyway and link
Leyway accounts.

React Router on Cloudflare Workers, with two SQLite Durable Objects:

- `Auth` (`auth`): Better Auth's email-and-password accounts and sessions, and the Leyway accounts
  admins linked to them.
- `Crm` (`crm`): contacts and their notes, the installation the CRM claimed, and the outbox of
  events for Leyway. Its alarm does the CRM's work in Leyway.

## What it shows

| Integration                | In the CRM                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Own identity               | Sign-up and sign-in with email and password. Nobody needs a Leyway account to use the CRM.                                                                                                                                                                                                                                                                                                                                                           |
| Linking the tenant         | An admin connects the CRM under **Leyway**: Leyway's install page, where an owner of a Leyway organization approves what the CRM may do, returns with a code the CRM claims with its client credentials, linking the installation to the CRM's one tenant (`externalAccount.id: "crm"`).                                                                                                                                                             |
| Acting as the installation | Every new contact fires `crm.contact.created` into the organization, as the installation, through an outbox the `Crm` object's alarm delivers. An installation without `events.emit`, or approved for some projects only, fires nothing; the page says so.                                                                                                                                                                                           |
| Noticing an uninstall      | Every exchanged credential is checked against the claim: its owner, activation, and linked account. A refused exchange, or a credential for an activation the CRM never claimed, as after a reinstall nobody connected, marks the connection disconnected and drops the waiting events; contacts stay, and connecting again claims the new activation.                                                                                               |
| Linking a person's account | An admin links their own Leyway account. **Ask Leyway to follow up** on a contact fires `crm.contact.follow_up_requested` as that person, so automations act with their authority. When Leyway refuses them, nothing is sent: the installation never stands in.                                                                                                                                                                                      |
| Actions for Leyway agents  | `contacts.list`, `contacts.get`, `contacts.create`, and `contacts.add-note` at `/api/backoffice/actions`. The CRM serves only the installation and activation it claimed. What an agent adds is credited to the CRM admin who linked the calling Leyway account, or to "Leyway".                                                                                                                                                                     |
| Agent package              | [`marketplace/crm-agent`](marketplace/crm-agent) defines the `crm` agent, which works through those actions, the CRM's event definitions, and a route that asks the agent, as the admin who asked, to draft a follow-up and record it as a note on the contact. After connecting and on every start, the `Crm` object asks Leyway which version the organization has, and installs the one it ships when they differ; it keeps no record of its own. |

## Local development

From the repository root:

```sh
pnpm install
cd apps/crm
pnpm backoffice:connect
pnpm dev
```

`backoffice:connect` signs in to your local Leyway as a global administrator, creates or repairs the
CRM's OAuth client (with client credentials, and callbacks for linking and for the install page),
registers `app#crm` as third-party with its actions, publishes the version of `crm-agent` in
`marketplace/`, and writes `.dev.vars`. Rerunning it converges on the same client, app, and package.
It refuses to touch an `app#crm` client whose credentials `.dev.vars` lacks, since another
deployment may use it; `--rotate-secret` takes it over. Change anything under
`marketplace/crm-agent/package/` together with its `manifest.json` version. The CRM runs at
`http://127.0.0.1:4180`.

Routes:

| Path                         | What                                                              |
| ---------------------------- | ----------------------------------------------------------------- |
| `/signup`, `/login`          | The CRM's own accounts                                            |
| `/`                          | Contacts, and adding one                                          |
| `/contacts/:contactId`       | A contact; admins ask Leyway to follow up                         |
| `/settings/leyway`           | Admins only: the connection, and linking their Leyway account     |
| `/settings/leyway/installed` | Where Leyway's install page returns, with the code the CRM claims |
| `/api/auth/*`                | Better Auth, served by the `Auth` object                          |
| `/api/backoffice/actions`    | The actions Leyway's agents call                                  |

## Tests

Scenario tests (`*.scenario.test.ts`) run the CRM's pages, Durable Objects, and action endpoint in
Node with `scenario/crm-scenario.ts`, against a third-party
[`FakeBackoffice`](../../packages-private/fake-leyway): Leyway's consent and install pages, claims,
credential exchanges, events, and signed action requests, checked against
`@fragno-dev/backoffice-api`'s schemas. It installs the agent package and runs its route's workflow,
but runs no model: scenarios play the agent's turn by calling the CRM's actions. Durable Objects run
on [`@fragno-private/fake-cloudflare`](../../packages-private/fake-cloudflare).

```sh
pnpm test
```
