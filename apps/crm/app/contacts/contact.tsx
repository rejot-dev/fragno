import { Button, ButtonLink } from "@fragno-private/design-system/controls/button";
import { Callout } from "@fragno-private/design-system/feedback/callout";
import { env } from "cloudflare:workers";
import { Form } from "react-router";

import { requestFollowUp, type FollowUpOutcome } from "../../workers/backoffice/follow-up";
import { assertSameOrigin, requireUser } from "../auth/session.server";
import type { Route } from "./+types/contact";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.contact.name ?? "Contact"} · CRM` }];
}

async function loadContact(id: string) {
  const contact = await env.CRM.getByName("crm").getContact(id);
  if (!contact) {
    throw new Response("Not Found", { status: 404 });
  }
  return contact;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const user = await requireUser(request);
  const contact = await loadContact(params.contactId);
  const crm = env.CRM.getByName("crm");
  const connection = await crm.connection();
  return {
    contact,
    notes: await crm.listNotes(contact.id),
    // Only admins link a Leyway account, so only they ask Leyway to follow up.
    canAskLeyway: user.role === "admin" && connection.status === "connected",
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  assertSameOrigin(request);
  const user = await requireUser(request);
  if (user.role !== "admin") {
    throw new Response("Only CRM admins ask Leyway to follow up.", { status: 403 });
  }
  return await requestFollowUp(env, user, await loadContact(params.contactId));
}

const OUTCOMES: Record<
  FollowUpOutcome["status"],
  { tone: "live" | "failed" | "waiting"; title: string; body: string }
> = {
  requested: {
    tone: "live",
    title: "Leyway will follow up",
    body: "Leyway's automations received the request as coming from you. Once the CRM agent drafts the follow-up, it appears under Notes.",
  },
  "not-connected": {
    tone: "failed",
    title: "The CRM is not connected to Leyway",
    body: "Connect it under Leyway settings first.",
  },
  "not-linked": {
    tone: "waiting",
    title: "Link your Leyway account first",
    body: "Leyway follows up as you, so it needs to know who you are there.",
  },
  relink: {
    tone: "waiting",
    title: "Link your Leyway account again",
    body: "Leyway no longer accepts the link, for example because it was revoked there.",
  },
  unavailable: {
    tone: "failed",
    title: "Leyway could not be reached",
    body: "Nothing was sent. Try again shortly.",
  },
  refused: { tone: "failed", title: "Leyway refused the request", body: "" },
  unconfirmed: {
    tone: "waiting",
    title: "Leyway may not have received it",
    body: "Check Leyway before asking again.",
  },
};

/** In UTC, so the server's render and the browser's agree. */
function formatTime(iso: string) {
  const time = new Date(iso).toLocaleString("en-GB", {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${time} UTC`;
}

export default function ContactPage({ loaderData, actionData }: Route.ComponentProps) {
  const { contact, notes, canAskLeyway } = loaderData;
  const outcome = actionData && OUTCOMES[actionData.status];
  return (
    <main className="page">
      <h1>{contact.name}</h1>
      <dl className="panel">
        <dt className="muted">Email</dt>
        <dd>{contact.email}</dd>
        <dt className="muted">Company</dt>
        <dd>{contact.company || "—"}</dd>
        <dt className="muted">Added by</dt>
        <dd>
          {contact.addedBy}
          {contact.addedThrough === "leyway" && " through Leyway"}
        </dd>
      </dl>
      {notes.length > 0 && (
        <section className="panel">
          <h2>Notes</h2>
          <ul className="notes">
            {notes.map((note) => (
              <li key={note.id}>
                <p className="note-text">{note.text}</p>
                <p className="muted">
                  {note.addedBy} · {formatTime(note.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canAskLeyway && (
        <Form method="post" className="panel">
          <h2>Follow up</h2>
          <p className="muted">
            Ask Leyway's automations to follow up with {contact.name}, as you.
          </p>
          <Button variant="solid" type="submit">
            Ask Leyway to follow up
          </Button>
        </Form>
      )}
      {actionData && outcome && (
        <Callout tone={outcome.tone} title={outcome.title}>
          {actionData.status === "refused" ? actionData.message : outcome.body}
          {(actionData.status === "not-linked" || actionData.status === "relink") && (
            <ButtonLink variant="secondary" to="/settings/leyway">
              Leyway settings
            </ButtonLink>
          )}
        </Callout>
      )}
    </main>
  );
}
