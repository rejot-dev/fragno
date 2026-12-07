import {
  BackofficeApiRequestError,
  BackofficeApiUnreachableError,
} from "@fragno-dev/backoffice-api/v0/client";

import type { SessionUser } from "../auth/auth";
import type { Contact } from "../crm/crm";
import { BackofficeUnavailableError, exchangeForScope } from "./client";
import { FOLLOW_UP_REQUESTED_EVENT } from "./connection";

export type FollowUpOutcome =
  | { status: "requested" }
  | { status: "not-connected" }
  | { status: "not-linked" }
  /** The admin's Leyway grant is gone: they link their account again. */
  | { status: "relink" }
  | { status: "unavailable" }
  /** Leyway decided not to record it, e.g. the admin's account cannot act in the organization. */
  | { status: "refused"; message: string }
  /** Leyway may or may not have recorded it. */
  | { status: "unconfirmed" };

/**
 * An admin asks Leyway to follow up on a contact. The event is fired as the admin's linked Leyway
 * account, so automations act with what that person may do there, attributed to them. When Leyway
 * refuses the person, nothing is fired: the installation's authority does not stand in for theirs.
 */
export async function requestFollowUp(
  env: CloudflareEnv,
  admin: SessionUser,
  contact: Contact,
): Promise<FollowUpOutcome> {
  const connection = await env.CRM.getByName("crm").connection();
  if (connection.status !== "connected") {
    return { status: "not-connected" };
  }
  const token = await env.AUTH.getByName("auth").backofficeAccessToken(admin.id);
  switch (token.status) {
    case "not-linked":
      return { status: "not-linked" };
    case "reauthorization-required":
      return { status: "relink" };
    case "backoffice-unavailable":
      return { status: "unavailable" };
    case "authorized":
      break;
  }
  const { installation } = connection;
  const scope = installation.owner;
  let credential;
  try {
    credential = await exchangeForScope(env, { oauthAccessToken: token.accessToken, installation });
  } catch (error) {
    if (error instanceof BackofficeUnavailableError) {
      return { status: "unavailable" };
    }
    throw error;
  }
  if (credential.status === "unauthorized") {
    return { status: "relink" };
  }
  if (credential.status === "refused") {
    return {
      status: "refused",
      message:
        "Your Leyway account cannot act in the organization the CRM is connected to, or the CRM is no longer installed there.",
    };
  }
  try {
    await credential.client.call(scope, "events.fire", {
      eventType: FOLLOW_UP_REQUESTED_EVENT,
      payload: {
        contactId: contact.id,
        name: contact.name,
        email: contact.email,
        company: contact.company,
        requestedBy: admin.name,
      },
    });
    return { status: "requested" };
  } catch (error) {
    if (
      error instanceof BackofficeApiUnreachableError ||
      (error instanceof BackofficeApiRequestError && error.code === null)
    ) {
      return { status: "unconfirmed" };
    }
    if (error instanceof BackofficeApiRequestError) {
      return { status: "refused", message: error.message };
    }
    throw error;
  }
}
