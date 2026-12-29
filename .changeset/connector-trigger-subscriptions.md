---
"@fragno-dev/project-connector-fragment": minor
---

feat: Connected accounts subscribe to the gateway's triggers, such as a new Gmail message. Routes
list, create, pause, resume, and delete an account's subscriptions; an account holds one per
trigger, which every use shares. Creating one takes the polling interval for a polled trigger, or
null for the trigger type's default; `PATCH` changes it, or pauses and resumes the subscription.
`POST /trigger-events` takes the gateway's signed `trigger.message` deliveries, checked against the
new `webhookSecret` config, records each envelope once, and fires `onTriggerEvent` with the payload
and a gateway client acting as the account. Disconnecting an account deletes its subscriptions at
the gateway.

BREAKING: `webhookSecret` is a required config field; pass `null` to receive no deliveries.
