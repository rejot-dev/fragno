import {
  AppActionRequestError,
  createAppActionVerifier,
  type AppActionTokenClaims,
} from "@fragno-dev/backoffice-api/v0/app-actions";
import type { AppAction } from "@fragno-dev/backoffice-api/v0/apps";
import {
  backofficeScopePathSegment,
  backofficeScopeRootOwner,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { z } from "zod";

import { CRM_TENANT } from "./connection";

/** Where Leyway sends the CRM's declared actions; registration names this URL. */
export const BACKOFFICE_ACTIONS_PATH = "/api/backoffice/actions";

const contactSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    email: { type: "string" },
    company: { type: "string" },
    addedBy: { type: "string" },
  },
  required: ["id", "name", "email", "company", "addedBy"],
};

const noteSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    text: { type: "string" },
    createdAt: { type: "string" },
    addedBy: { type: "string" },
  },
  required: ["id", "text", "createdAt", "addedBy"],
};

const contactInputSchema = z.strictObject({
  name: z.string().trim().min(1),
  email: z.email(),
  company: z.string().trim(),
});

const contactIdInputSchema = z.strictObject({ contactId: z.string().min(1) });

const noteInputSchema = z.strictObject({
  contactId: z.string().min(1),
  text: z.string().trim().min(1).max(10_000),
});

/** The actions the CRM registers with Leyway; the handler below serves each one. */
export const CRM_BACKOFFICE_ACTIONS: AppAction[] = [
  {
    id: "contacts.list",
    label: "List contacts",
    description: "Every contact in the CRM, with their email, company, and who added them.",
    inputSchema: { type: "object", additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: { contacts: { type: "array", items: contactSchema } },
      required: ["contacts"],
    },
  },
  {
    id: "contacts.create",
    label: "Add a contact",
    description:
      "Adds a contact to the CRM. It is credited to the CRM user who linked the calling Leyway account, or to Leyway.",
    inputSchema: z.toJSONSchema(contactInputSchema),
    outputSchema: contactSchema,
  },
  {
    id: "contacts.get",
    label: "Read a contact",
    description: "One contact, with its notes, oldest first.",
    inputSchema: z.toJSONSchema(contactIdInputSchema),
    outputSchema: {
      type: "object",
      properties: { ...contactSchema.properties, notes: { type: "array", items: noteSchema } },
      required: [...contactSchema.required, "notes"],
    },
  },
  {
    id: "contacts.add-note",
    label: "Add a note to a contact",
    description:
      "Records a note on a contact, such as a drafted follow-up, which the CRM shows on the contact's page. It is credited like an added contact.",
    inputSchema: z.toJSONSchema(noteInputSchema),
    outputSchema: noteSchema,
  },
];

let verifier: ReturnType<typeof createAppActionVerifier> | null = null;

/**
 * Who a change Leyway asks for is credited to: the CRM user who linked the calling Leyway account,
 * or Leyway. A Leyway user is not a CRM user; only a link an admin made says who they are here.
 */
async function creditedTo(env: CloudflareEnv, claims: AppActionTokenClaims): Promise<string> {
  const linked =
    claims.actor.kind === "user"
      ? await env.AUTH.getByName("auth").linkedUserOf(claims.actor.userId)
      : null;
  return linked?.name ?? "Leyway";
}

function message(status: number, text: string) {
  return Response.json({ message: text }, { status });
}

/**
 * Serves the actions the CRM declares in its Leyway registration. Leyway signs every request for
 * one installation; the CRM serves the one it claimed, in the activation it claimed.
 */
export async function handleBackofficeAction(
  request: Request,
  env: CloudflareEnv,
): Promise<Response> {
  // The verifier caches Leyway's signing keys, so it lives as long as the isolate.
  verifier ??= createAppActionVerifier({
    backofficeOrigin: new URL(env.BACKOFFICE_BASE_URL).origin,
    endpointUrl: new URL(BACKOFFICE_ACTIONS_PATH, env.CRM_BASE_URL).toString(),
    fetch,
  });
  let verified;
  try {
    verified = await verifier(request);
  } catch (error) {
    if (error instanceof AppActionRequestError) {
      return message(error.status, error.message);
    }
    throw error;
  }
  const { claims, request: call } = verified;
  const crm = env.CRM.getByName("crm");
  const connection = await crm.connection();
  const owner = backofficeScopeRootOwner(claims.scopeRestriction);
  if (
    claims.installation.externalAccount.id !== CRM_TENANT.id ||
    connection.status !== "connected" ||
    connection.installation.activation !== claims.installation.activation ||
    backofficeScopePathSegment(connection.installation.owner) !== backofficeScopePathSegment(owner)
  ) {
    return message(403, "This CRM is not connected to that installation.");
  }
  if (call.type === "ping") {
    return Response.json({ ok: true });
  }
  if (call.type === "event") {
    return message(404, "The CRM does not take Leyway events.");
  }
  switch (call.actionId) {
    case "contacts.list":
      return Response.json({
        contacts: (await crm.listContacts()).map(({ id, name, email, company, addedBy }) => ({
          id,
          name,
          email,
          company,
          addedBy,
        })),
      });
    case "contacts.get": {
      const input = contactIdInputSchema.safeParse(call.input);
      if (!input.success) {
        return message(400, z.prettifyError(input.error));
      }
      const contact = await crm.getContact(input.data.contactId);
      if (!contact) {
        return message(404, `The CRM has no contact '${input.data.contactId}'.`);
      }
      const notes = await crm.listNotes(contact.id);
      return Response.json({
        id: contact.id,
        name: contact.name,
        email: contact.email,
        company: contact.company,
        addedBy: contact.addedBy,
        notes: notes.map(({ id, text, createdAt, addedBy }) => ({ id, text, createdAt, addedBy })),
      });
    }
    case "contacts.add-note": {
      const input = noteInputSchema.safeParse(call.input);
      if (!input.success) {
        return message(400, z.prettifyError(input.error));
      }
      const note = await crm.addNote({ ...input.data, addedBy: await creditedTo(env, claims) });
      if (!note) {
        return message(404, `The CRM has no contact '${input.data.contactId}'.`);
      }
      return Response.json({
        id: note.id,
        text: note.text,
        createdAt: note.createdAt,
        addedBy: note.addedBy,
      });
    }
    case "contacts.create": {
      const input = contactInputSchema.safeParse(call.input);
      if (!input.success) {
        return message(400, z.prettifyError(input.error));
      }
      const contact = await crm.addContact({
        ...input.data,
        addedBy: await creditedTo(env, claims),
        addedThrough: "leyway",
      });
      return Response.json({
        id: contact.id,
        name: contact.name,
        email: contact.email,
        company: contact.company,
        addedBy: contact.addedBy,
      });
    }
    default:
      return message(404, `The CRM has no action '${call.actionId}'.`);
  }
}
