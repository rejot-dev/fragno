-- Notes on a contact, such as the follow-ups the CRM's Leyway agent drafts.
CREATE TABLE "note" (
  "id" text NOT NULL PRIMARY KEY,
  "contactId" text NOT NULL REFERENCES "contact" ("id"),
  "text" text NOT NULL,
  "createdAt" text NOT NULL,
  -- The CRM user who wrote it, or `Leyway` for an agent no linked CRM user stands behind.
  "addedBy" text NOT NULL
);

CREATE INDEX "note_contact" ON "note" ("contactId", "createdAt");
