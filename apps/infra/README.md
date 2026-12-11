# Infra

Leyway's infrastructure as code, managed with [Pulumi](https://www.pulumi.com/). For now it defines
the alerts that tell us Leyway is broken, the Worker that relays them to PagerDuty, and the AWS
access Backoffice runs Claude on Bedrock with. Leyway's own Workers are still configured by their
Wrangler files and deployed with Wrangler.

## Overview

How an alert gets from a failing Worker to the on-call person and the investigation in #prd-alerts.

```mermaid
flowchart LR
  subgraph workers["Leyway Workers"]
    direction TB
    w1["rejot-backoffice"]
    w2["rejot-backoffice-web"]
    w3["cf-sandbox-bridge"]
  end

  subgraph cf["Cloudflare"]
    direction TB
    issues["Workers Issues<br/>Workers with observability.issues.enabled"]
    status["Cloudflare status<br/>Workers · Durable Objects · R2 · Workers AI"]
    p1["Policy: Leyway: new Worker issue"]
    p2["Policy: Leyway: Cloudflare incident<br/>major or critical"]
    p3["Policy: Leyway: test alert<br/>fired by hand"]
    relay["Worker leyway-pagerduty-relay"]
    issues -- "new issue" --> p1
    status -- "incident" --> p2
    p1 & p2 & p3 -- "webhook" --> relay
  end

  subgraph ph["PostHog (EU)"]
    direction TB
    et["Error tracking issues"]
    spike["Alert: Issue spiking · PagerDuty/Leyway"]
    insight["3 insight alerts<br/>Backoffice durable hook health"]
    et -- "issue spikes" --> spike
  end

  w1 & w2 & w3 -- "exceptions" --> issues
  w1 & w2 -- "captureException<br/>and events" --> et
  w1 -- "durable hook events" --> insight
  browser["Leyway in the browser"] -- "captureException" --> et

  email["Email"]
  p1 & p2 & p3 -- "alertEmails" --> email
  insight -- "subscribed users" --> email

  subgraph pd["PagerDuty: service Leyway"]
    direction TB
    int1["Events API v2 integration"]
    int2["PostHog integration"]
    incident["Incident"]
    int1 & int2 --> incident
  end

  relay -- "trigger or resolve<br/>dedup key = Cloudflare alert_correlation_id" --> int1
  spike -- "trigger<br/>dedup key = posthog-et-issue id" --> int2

  slack["Slack #prd-alerts"]
  incident -- "PagerDuty app posts it" --> slack

  workflow["Leyway prd-alert-investigation workflow<br/>org ReJot"]
  slack -- "new top-level message" --> workflow
  workflow -- "started, report or failure<br/>in the alert's thread" --> slack
  workflow -. "reads the Worker's telemetry" .-> issues
```

A failure in `rejot-backoffice` or `rejot-backoffice-web` can page twice: once when Workers Issues
first sees it, and once when its PostHog issue spikes. The two use different dedup keys, so they
open separate incidents, and each gets its own investigation.

## How it is set up

| Part           | Where                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------- |
| Pulumi project | `Pulumi.yaml`: project `leyway-infra`, a Node.js program in `src/index.ts`                          |
| Stack          | `prod`, the only one. Its config is in `Pulumi.prod.yaml`                                           |
| State          | The `leyway-pulumi-state` R2 bucket on the ReJot account, through R2's S3 API                       |
| Secrets        | Encrypted in the state with a passphrase (`PULUMI_CONFIG_PASSPHRASE`)                               |
| Cloudflare     | The ReJot account (`cda934461b3c3f24b4899fc8a100ffe6`), through `@pulumi/cloudflare`                |
| AWS            | The ReJot account (`574771023649`), through `@pulumi/aws`, with the caller's AWS credentials        |
| Deploys        | Locally with `pnpm apply`, and by the [Infra workflow](../../.github/workflows/infra.yml) on `main` |

Some things that are not obvious:

- **The state bucket is not managed by Pulumi.** It was created by hand, since a stack cannot keep
  its state in a bucket it manages itself. Its URL is `backend.url` in `Pulumi.yaml`.
- **Pulumi runs the TypeScript directly.** `typescript: false` in `Pulumi.yaml` makes Pulumi hand
  `src/index.ts` to Node, which strips the types. `pnpm types:check` is the only type check.
- **Pulumi always runs through `scripts/pulumi.ts`.** Pulumi reads the state bucket through R2's S3
  API, which takes S3 keys instead of an API token. R2
  [derives them from the token](https://developers.cloudflare.com/r2/api/tokens/#get-s3-api-credentials-from-an-api-token),
  so the script computes them from `CLOUDFLARE_API_TOKEN` and then runs the CLI. Run Pulumi commands
  with `pnpm pulumi <command>` instead of `pulumi`.
- **The state bucket and the AWS provider take their credentials from different places.** The AWS
  provider validates whatever is in `AWS_ACCESS_KEY_ID` before it reads a profile, so that holds the
  caller's AWS credentials: keys already in the environment (CI), or whatever the AWS CLI resolves
  (`aws configure export-credentials`: a profile, SSO, or `aws login`). The backend URL names the
  `leyway-pulumi-state` profile instead, of an AWS config file the script writes for the run, whose
  `credential_process` (`scripts/state-credentials.ts`) prints the R2 keys from the environment. No
  credential reaches a file or the state, and the provider refuses any account but `awsAccountId` in
  `Pulumi.prod.yaml`. Commands that touch only the state, such as `stack output`, need no AWS
  credentials.
- **Some alerts bypass the Cloudflare provider.** `cloudflare.NotificationPolicy` only accepts the
  alert types its provider was generated with. `RawNotificationPolicy`
  (`src/raw-notification-policy.ts`) is a
  [dynamic resource](https://www.pulumi.com/docs/iac/concepts/resources/dynamic-providers/) that
  manages newer types through the Cloudflare API instead, with the same `CLOUDFLARE_API_TOKEN`.
- **Alerts reach PagerDuty through a Worker.** Cloudflare's own PagerDuty destination needs a zone
  on the Business plan. Instead, every alert also goes to a webhook destination pointing at the
  `leyway-pagerduty-relay` Worker (`src/pagerduty-relay-worker.ts`), which turns it into a
  [PagerDuty Events API v2](https://developer.pagerduty.com/docs/events-api-v2/overview) event.
  Pulumi uploads that file with its types stripped, so it cannot import anything.

## Alerts

All alerts email the addresses in `alertEmails` in `Pulumi.prod.yaml`, and open an incident on the
Leyway service in PagerDuty. When Cloudflare reports that an alert has ended, the relay resolves the
incident.

- **New Worker issue** (`workers_observability_real_time_issue`):
  [Workers Issues](https://developers.cloudflare.com/workers/observability/issues/) detected a new
  failure in `rejot-backoffice`, `rejot-backoffice-web` or `cf-sandbox-bridge`. This alert type
  cannot be filtered: it covers every Worker that sets `observability.issues.enabled` in its
  Wrangler config, so only Leyway's Workers should turn that on.
- **Cloudflare incident** (`incident_alert`): a major or critical Cloudflare incident affects
  Workers, Durable Objects, R2 or Workers AI.
- **Test alert**: never fires on its own. Fire it to check that alerts reach us:

  ```sh
  # Cloudflare answers 500 when the request has no JSON body.
  curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" --json '{}' \
    "https://api.cloudflare.com/client/v4/accounts/cda934461b3c3f24b4899fc8a100ffe6/alerting/v3/policies/$(pnpm --silent pulumi stack output testAlertPolicyId --stack prod)/test"
  ```

Our zones are on the Free plan, so HTTP error-rate alerts and Health Checks are not available.

## Bedrock

Backoffice runs Claude on Amazon Bedrock with the access key of the `leyway-bedrock` IAM user
(`src/bedrock.ts`). Its policy allows calling Claude Opus 5.5 and Sonnet 5.5 only through the `eu.`,
`us.`, and `global.` inference profiles, from the region Backoffice calls each from, so no call can
run in a region its profile does not keep. Backoffice picks the profile by the scope's jurisdiction;
see [the Pi README](../backoffice/app/fragno/pi/README.md#agent-definitions).

Two things are made by hand, outside the stack, since CI deploys with them:

- **The `LeywayBedrockBoundary` policy**, the permissions boundary of `leyway-bedrock`: invoking
  Anthropic models on Bedrock and nothing else. Whatever policy a deploy gives the user, it can do
  no more.
- **The `leyway-infra-deploy` IAM user**, whose access key CI deploys with (see
  [Deploys](#deploys)). It may manage `leyway-bedrock` only, may only create it with that boundary,
  and may not remove it.

Once per AWS account, before the first call, in the Bedrock console:

1. Submit Anthropic's use case details (**Model catalog**, any Claude model).
2. Run Claude Opus 5.5 and Sonnet 5.5 once in the playground as an administrator: the first call
   subscribes the account to Anthropic's AWS Marketplace offers, which `leyway-bedrock` may not do.

After an apply creates the key, give it to the `rejot-backoffice` Worker, which runs the Pi agents:
run the Infra workflow from the Actions tab with **Set the Bedrock key on the Worker** checked, or
locally:

```sh
pnpm bedrock:worker-secrets
```

The script sends both secrets in one request, so no version of the Worker has half of a key pair,
and only when the stack has both, since Wrangler deletes a secret it is given as null. It is never
automatic: new secrets deploy a new version of the Worker, which restarts its Durable Objects and
interrupts their running agents.

To rotate it, add a second `aws.iam.AccessKey`, apply, give the Worker the new key and check a
Claude turn, then remove the old one. Replacing the key in place deletes the old one in the same
apply, before the Worker has the new one.

Pi bills each turn itself, at the profile's price. For AWS's side, tokens per profile from
CloudWatch, and the cost from Cost Explorer with what credits covered:

```sh
pnpm bedrock:usage      # the last 30 days
pnpm bedrock:usage 7
```

These are the account's figures, not Leyway's alone: anyone else's calls on the same profiles, such
as a developer's own agent or a playground call, are in them. It needs `cloudwatch:GetMetricData` in
eu-central-1 and us-east-1, and `ce:GetCostAndUsage`, which AWS charges $0.01 a page for.

## Running it locally

Everyone runs Pulumi with their own Cloudflare API token, so changes show up under their name in the
audit log. One token covers both the Cloudflare API and the state bucket:

| Resource | Permission                     | Access                                    |
| -------- | ------------------------------ | ----------------------------------------- |
| Account  | Notifications                  | Edit                                      |
| Account  | Workers Scripts                | Edit                                      |
| Account  | Workers R2 Storage Bucket Item | Edit, on the `leyway-pulumi-state` bucket |

1. Install the Pulumi CLI: `brew install pulumi`.
2. Create the token under **My Profile → API Tokens → Create Custom Token**, with the permissions
   above on the ReJot account.
3. Get `PULUMI_CONFIG_PASSPHRASE` from the password manager.
4. Put `CLOUDFLARE_API_TOKEN` and `PULUMI_CONFIG_PASSPHRASE` in `apps/infra/.env`, which Git
   ignores. The package scripts load it.
5. Sign in to AWS as an identity that may manage the `leyway-bedrock` user (see
   [Deploys](#deploys)), for example with `aws login`.
6. Preview and apply: `pnpm preview`, then `pnpm apply`.

## PagerDuty

PagerDuty is on the Free plan, set up by hand: the **Leyway** service, its escalation policy, and an
**Events API v2** integration on that service. The relay sends events with the integration's routing
key, which is the encrypted `pagerdutyRoutingKey` in `Pulumi.prod.yaml`. To change it:

```sh
pnpm pulumi config set --secret pagerdutyRoutingKey <integration key> --stack prod
```

The secret Cloudflare sends the relay in the `cf-webhook-auth` header is generated by Pulumi.

PostHog sends to the same service through a second **Events API v2** integration, named **PostHog**.
Its sender is the PostHog error tracking alert **Issue spiking · PagerDuty/Leyway**, which opens an
incident when an issue spikes and keeps one incident per issue. Both are set up by hand, outside
Pulumi, and the alert only fires while spike detection is on in PostHog's error tracking settings.

## Deploys

The [Infra workflow](../../.github/workflows/infra.yml) runs `pnpm apply` on the `prod` stack when a
change to `apps/infra` lands on `main`, and can be started by hand from the Actions tab. It reads
these repository secrets:

- `INFRA_CLOUDFLARE_API_TOKEN`: a Cloudflare API token with the permissions in
  [Running it locally](#running-it-locally).
- `INFRA_PULUMI_CONFIG_PASSPHRASE`: the stack passphrase.
- `INFRA_AWS_ACCESS_KEY_ID` and `INFRA_AWS_SECRET_ACCESS_KEY`: the access key of the
  `leyway-infra-deploy` IAM user, whose inline policy `manage-leyway-bedrock` is:

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      {
        "Sid": "ManageLeywayBedrock",
        "Effect": "Allow",
        "Action": "iam:*",
        "Resource": "arn:aws:iam::574771023649:user/leyway-bedrock"
      },
      {
        "Sid": "OnlyWithItsBoundary",
        "Effect": "Deny",
        "Action": ["iam:CreateUser", "iam:PutUserPermissionsBoundary"],
        "Resource": "*",
        "Condition": {
          "StringNotEquals": {
            "iam:PermissionsBoundary": "arn:aws:iam::574771023649:policy/LeywayBedrockBoundary"
          }
        }
      },
      {
        "Sid": "KeepItsBoundary",
        "Effect": "Deny",
        "Action": "iam:DeleteUserPermissionsBoundary",
        "Resource": "*"
      },
      {
        "Sid": "CheckAccount",
        "Effect": "Allow",
        "Action": "sts:GetCallerIdentity",
        "Resource": "*"
      }
    ]
  }
  ```

> [!WARNING]
>
> `INFRA_CLOUDFLARE_API_TOKEN` is currently Niklas's personal API token. Replace it with a dedicated
> account-owned token (**Manage Account → Account API Tokens**), so deploys do not break when that
> token is rolled or its owner leaves the account.

## Adding resources

Add resources to `src/index.ts`. When a new resource type needs a permission the tokens lack,
`pnpm preview` fails with a permission error. Add that permission to your own token and to the one
in `INFRA_CLOUDFLARE_API_TOKEN`, and list it in the table above.
