import { Button } from "@fragno-private/design-system/controls/button";
import { Field } from "@fragno-private/design-system/controls/field";
import { Input } from "@fragno-private/design-system/controls/input";
import { env } from "cloudflare:workers";
import { Form, Link } from "react-router";
import { z } from "zod";

import { assertSameOrigin, requireUser } from "../auth/session.server";
import type { Route } from "./+types/contacts";

export function meta() {
  return [{ title: "Contacts · CRM" }];
}

const newContactSchema = z.object({
  name: z.string().trim().min(1, "Give the contact a name."),
  email: z.email("Give a valid email address."),
  company: z.string().trim(),
});

export async function loader({ request }: Route.LoaderArgs) {
  await requireUser(request);
  return { contacts: await env.CRM.getByName("crm").listContacts() };
}

export async function action({ request }: Route.ActionArgs) {
  assertSameOrigin(request);
  const user = await requireUser(request);
  const input = newContactSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!input.success) {
    return { status: "invalid" as const, message: input.error.issues[0].message };
  }
  const contact = await env.CRM.getByName("crm").addContact({
    ...input.data,
    addedBy: user.name,
    addedThrough: "crm",
  });
  return { status: "added" as const, contactId: contact.id };
}

export default function Contacts({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main className="page">
      <h1>Contacts</h1>
      {loaderData.contacts.length === 0 ? (
        <p className="muted">No contacts yet. Add the first one below.</p>
      ) : (
        <ul className="panel">
          {loaderData.contacts.map((contact) => (
            <li key={contact.id}>
              <Link to={`/contacts/${contact.id}`}>{contact.name}</Link>{" "}
              <span className="muted">
                {contact.email}
                {contact.company && ` · ${contact.company}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Form method="post" className="panel form" key={loaderData.contacts.length}>
        <h2>Add a contact</h2>
        <Field label="Name">
          <Input name="name" required />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" required />
        </Field>
        <Field label="Company">
          <Input name="company" />
        </Field>
        {actionData?.status === "invalid" && (
          <p role="alert" className="muted">
            {actionData.message}
          </p>
        )}
        <Button variant="solid" type="submit">
          Add contact
        </Button>
      </Form>
    </main>
  );
}
