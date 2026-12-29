# Funnels

The journeys we follow people through, step by step, with the event that marks each step and how to
read it in PostHog. [Events](events.md) describes the events themselves.

Add a funnel here before building it in PostHog, so its steps and its limits are written down once.

## Landing page to sign-up

How much interest the landing page turns into people setting out to make an account, and where those
people came from.

| Step | What happened                         | Event                  | Sent from                | Filter                                                                    |
| ---- | ------------------------------------- | ---------------------- | ------------------------ | ------------------------------------------------------------------------- |
| 1    | Someone visits the landing site       | `$pageview`            | Browser, `leyway.com`    | `$host` is `leyway.com` and `$pathname` does not start with `/backoffice` |
| 2    | They click a link to the sign-up page | `sign_up_link_clicked` | Browser, `leyway.com`    | none                                                                      |
| 3    | They make an account                  | `sign_up_completed`    | Server, `app.leyway.com` | none                                                                      |

Step 2 counts every link on the site that leads to `https://app.leyway.com/backoffice/sign-up`, such
as the hero's and the pricing table's. Links that open the app without signing up, such as the
header's, lead to `/backoffice` and are not counted: existing customers use them too. A visitor
without an account who follows one is sent to sign in and can make an account from there, so step 2
undercounts interest; their source still reaches step 3.

Step 3 counts every account someone made for themselves, by password, GitHub, or an app's sign-in.
It is sent when the account is created, before its email address is verified.

Steps 1 and 2 form a funnel in PostHog, saved as
[Landing page to sign-up, by source](https://eu.posthog.com/project/296980/insights/hF1ACFc8). Step
3 is reported by the app, without a person, so PostHog cannot follow one visitor from step 2 into
it. Instead the sign-up link carries the visit's source along, and step 3 reports it: compare the
steps per source.

### Where visitors come from

Break the funnel down by a session property. The event properties of the same name are missing for
visitors who have not accepted cookies, who are most of them:

- **Entry referring domain** (`$entry_referring_domain`) is the site the visitor arrived from, such
  as `www.linkedin.com` or `www.google.com`. It is `$direct` when the browser named none.
- **Entry UTM source** (`$entry_utm_source`) is the `utm_source` of the link they arrived by.

A link opened from WhatsApp, an email client, or most other apps names no referring site, so it
counts as `$direct`, together with people who typed the address. To tell them apart, share links
that say where they were shared:

| Shared in | Link                                      |
| --------- | ----------------------------------------- |
| WhatsApp  | `https://leyway.com/?utm_source=whatsapp` |
| Email     | `https://leyway.com/?utm_source=email`    |
| LinkedIn  | `https://leyway.com/?utm_source=linkedin` |

LinkedIn names itself as the referring site, but a tagged link also separates what we posted from
what others shared.

### Sign-ups per source

`sign_up_completed` carries the source of the visit it came from:

- **`referring_domain`** is the site the visitor arrived at the landing site from.
- **`utm_source`** is the `utm_source` of the link they arrived by.

Both are null for a direct visit, and for an account made without the landing site, such as from a
sign-up link someone sent. Count `sign_up_completed` broken down by either, beside the funnel broken
down by the session property of the same meaning, to see which sources turn visits into accounts.

The landing site reads the source when a page loads and keeps it for as long as the visitor moves
around the site, then adds it as `ref` and `utm_source` to any link into the app when they click:
the sign-up links, and the ones that open the app. The sign-up page passes it on with the account,
by password or GitHub alike. A visitor who opened the app without an account is sent to the login
page, which reads the source from the link they followed and passes it to its own sign-up link and
to GitHub sign-in. When GitHub turns them away, as it does for a new person without an access code,
they return to a login page that still holds that link, so the account they then make keeps its
source.

### Limits

- **Visitors are counted per day until they accept cookies.** Without consent the site runs
  cookieless: PostHog recognizes a visitor within a day, not across days. Someone who visits on
  Monday and clicks on Thursday counts as two visitors, one of whom converted.
- **Steps 2 and 3 are matched by source, not by person.** The visitor who clicked and the account
  that followed are unrelated to PostHog: the sign-up is counted without a person, so that where
  someone came from is never kept on their account. A source's sign-ups can be compared with its
  clicks, but one account cannot be traced to one visit.
- **The source is what the browser says.** Anyone can write `ref` or `utm_source` on a sign-up link,
  so they are labels to count by, not facts about a person.
- **A reload inside the site loses the referring site.** The source is kept in memory, not stored,
  so a visitor who reloads a page before clicking is reported with their `utm_source` only if it is
  still in the address, and with no referring site.
- **Sign-ups that verify later lose nothing, but a restart does.** Auth keeps the source in memory
  between creating an account and reporting it, a moment later. If it restarts in between, the
  account is reported without a source or method.
- **Our own visits are included.** Nothing filters out the team's traffic to the landing site.

## Sign-up to first workflow

How many people who start setting up their account finish, which question they stop at, and how many
then send an agent their first message, set up an integration, and set up a workflow.

| Step | What happened                        | Event                          | Sent by | Filter                                                           |
| ---- | ------------------------------------ | ------------------------------ | ------- | ---------------------------------------------------------------- |
| 1    | Onboarding showed its first question | `onboarding_question_shown`    | Server  | none                                                             |
| 2    | They answered a question             | `onboarding_question_answered` | Server  | none                                                             |
| 3    | They finished onboarding             | `onboarding_completed`         | Server  | none                                                             |
| 4    | They sent an agent a message         | `agent_prompt_admitted`        | Server  | none                                                             |
| 5    | They set up their first integration  | `integration_set_up`           | Server  | none                                                             |
| 6    | They ran their first workflow        | `workflow_instance_finished`   | Server  | `workflow_program_source` is `saved`, `triggered_by` is `person` |

The funnel is saved in PostHog as
[Sign-up to first workflow](https://eu.posthog.com/project/296980/insights/yuvewmf7). Every step is
sent by the server under the person's user ID, so the funnel follows one person and does not depend
on their browser or their consent. Step 4 has no event of its own: a funnel counts each person at
the first `agent_prompt_admitted` after they finished onboarding, which is their first message.

Step 6 counts what the Workflows page shows: a saved workflow that ran, with or without a route to
start it. Its filter leaves out the scripts agents run once while working and the workflows Leyway
ships, and the runs a schedule or an event started. A workflow that has a route and has not run yet
is not counted; `automation_route_created` reports those.

To see which question people stop at, compare `onboarding_question_shown` with
`onboarding_question_answered`, both broken down by `question`. Which questions someone is asked
depends on their answers: only an agency is asked for clients.

### Limits

- **Setting up is not connecting.** Step 5 counts the setup a person, or an agent acting for them,
  asked for, including one still waiting on their consent at the provider. Compare it with
  `integration_connected` to see how many setups end in a working connection.
- **Three integrations have pages of their own.** GitHub, Telegram and Resend can be configured on
  their own pages, which are not counted in step 5; the same integrations set up through Connect or
  by an agent are.
- **The steps are in order.** Someone who sets up a workflow before an integration does not reach
  step 6.
- **It starts after sign-up.** `sign_up_completed` is counted without a person, so the funnel cannot
  begin there. Someone who makes an account and never opens onboarding is missing from step 1;
  compare the two counts to see them.
- **A question waits on setup.** Onboarding shows a question only once its workflow has run, so
  someone who leaves while the page is still getting ready is not in step 1.
- **Accounts an organization made onboard too.** They skip some questions, and are in this funnel
  though they never signed up.
