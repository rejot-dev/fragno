CREATE TABLE "contact" (
  "id" text NOT NULL PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "company" text NOT NULL,
  "createdAt" text NOT NULL,
  -- The CRM user who added it, or `Leyway` for an agent or automation no CRM user stands behind.
  "addedBy" text NOT NULL,
  -- `crm` or `leyway`.
  "addedThrough" text NOT NULL
);

-- A pending "Connect to Leyway". The state is single-use and bound to the admin who started it, so
-- a callback cannot be replayed or hijacked.
CREATE TABLE "connect_request" (
  "state" text NOT NULL PRIMARY KEY,
  "userId" text NOT NULL,
  "expiresAt" integer NOT NULL
);

-- The installation the CRM claimed. The CRM is one tenant, so there is at most one.
CREATE TABLE "installation" (
  "singleton" integer NOT NULL PRIMARY KEY CHECK ("singleton" = 1),
  "installationId" text NOT NULL,
  "owner" text NOT NULL,
  "grantedPermissions" text NOT NULL,
  "resourceScope" text NOT NULL,
  "activation" integer NOT NULL,
  "connectedAt" text NOT NULL,
  "connectedBy" text NOT NULL,
  -- When Leyway refused the installation; null while it works.
  "disconnectedAt" text
);

-- Events for Leyway, fired as the installation, oldest first. Each keeps its ID as the idempotency
-- key, so a delivery whose answer was lost is retried without firing twice.
CREATE TABLE "outbox" (
  "id" text NOT NULL PRIMARY KEY,
  "eventType" text NOT NULL,
  "payload" text NOT NULL,
  "createdAt" text NOT NULL
);
