import type {
  ProjectConnectorTriggerAccountGateway,
  ProjectConnectorTriggerEventPayload,
} from "@fragno-dev/project-connector-fragment/definition";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import type { BackofficeUserContextScope } from "@leyway/api/v0/shared/scope";

import type {
  AutomationsCommands,
  BackofficeRpcContext,
} from "@/backoffice-runtime/object-registry";
import { receivedEmailSenderAddress } from "@/lib/email-address";

import { encodeConnectorConnectionId } from "./connector-connection-id";
import { connectorTriggerTranslatorOf } from "./connector-trigger-events";

/**
 * Records one delivery as its translated event in the account owner's scope, as the delivery's
 * account: its owner is the principal, and the subject names the connection and its address.
 * A payload the translator refuses is dropped, since a retry would be refused again.
 */
export async function recordConnectorTriggerEvent(
  automations: Pick<AutomationsCommands, "ingestEvent">,
  {
    scope,
    delivery,
    gateway,
  }: {
    scope: BackofficeUserContextScope;
    delivery: ProjectConnectorTriggerEventPayload;
    gateway: ProjectConnectorTriggerAccountGateway;
  },
  context: BackofficeRpcContext,
) {
  const translator = connectorTriggerTranslatorOf(delivery.triggerId);
  if (!translator) {
    console.warn("Connector trigger has no translator", { triggerId: delivery.triggerId });
    return;
  }
  const translated = await translator.translate(delivery, gateway);
  if (!translated) {
    console.warn("Connector trigger payload was refused by its translator", {
      triggerId: delivery.triggerId,
      eventId: delivery.eventId,
    });
    return;
  }
  const { account } = delivery;
  const profile = await gateway.getProfile();
  await automations.ingestEvent(
    {
      // The gateway's envelope ID, so a redelivery, here or forwarded, is recorded once.
      id: delivery.eventId,
      scopeRestriction: null,
      scope,
      source: translator.service,
      eventType: translator.eventType,
      occurredAt: translated.occurredAt,
      sequence: null,
      payload: translated.payload,
      allocation: UNALLOCATED,
      actors: {
        // Anyone can write any From address, so the sender stays an external address.
        initiator: {
          scope: "external",
          source: translator.service,
          type: "sender",
          id: receivedEmailSenderAddress(translated.sender) ?? translated.sender,
          role: "initiator",
        },
        // Set here, from the object's own scope, so no payload can pose as a member's mailbox.
        principal: { scope: "internal", type: "user", id: scope.userId, role: "principal" },
        delegation: [],
      },
      subject: {
        scope,
        userId: scope.userId,
        connectionId: encodeConnectorConnectionId([
          "named",
          account.projectId,
          account.providerConfigId,
          account.connectionName,
        ]),
        account: profile.profile.email,
      },
      causation: { kind: "origin" },
    },
    context,
  );
}
