import { sql, type Kysely } from "kysely";

import betterAuthSchemaSql from "./migrations/better-auth.sql?raw";

/** Current application-owned Better Auth schema version stored by the Auth Durable Object. */
export const BACKOFFICE_BETTER_AUTH_SCHEMA_VERSION = "better-auth-v8";

function readBetterAuthGeneratedMigrationStatements(migrationSql: string): string[] {
  const trimmedMigration = migrationSql.trim();
  if (!trimmedMigration.endsWith(";")) {
    throw new Error("Better Auth generated migration must end with a semicolon.");
  }

  // Better Auth's SQL generator separates statements with a semicolon and one blank line.
  return trimmedMigration
    .slice(0, -1)
    .split(/;\r?\n\r?\n/u)
    .map((statement) => statement.trim());
}

/** v3 lets an organization be managed by another; the committed SQL creates it for new databases. */
async function addManagingOrganization<Database>(database: Kysely<Database>): Promise<void> {
  await sql`
    ALTER TABLE "organization"
    ADD COLUMN "managingOrganizationId" text REFERENCES "organization" ("id") ON DELETE SET NULL
  `.execute(database);
  await sql`
    CREATE INDEX "organization_managingOrganizationId_idx"
    ON "organization" ("managingOrganizationId")
  `.execute(database);
}

/**
 * v4 records where users' and organizations' Durable Objects are kept, and when users finished
 * onboarding. Those that existed before keep no jurisdiction, which is where their objects already
 * are, and count as onboarded, so onboarding asks only people who sign up after it.
 */
async function addJurisdictionsAndOnboarding<Database>(database: Kysely<Database>): Promise<void> {
  await sql`ALTER TABLE "user" ADD COLUMN "jurisdiction" text`.execute(database);
  await sql`ALTER TABLE "user" ADD COLUMN "onboardedAt" date`.execute(database);
  await sql`UPDATE "user" SET "onboardedAt" = "createdAt"`.execute(database);
  await sql`ALTER TABLE "organization" ADD COLUMN "jurisdiction" text`.execute(database);
}

/**
 * v5 drops the account issuer that Better Auth 1.7.0 through 1.7.2 required and 1.7.3 stopped
 * writing; a required column it never fills would reject every new account. Every earlier version
 * was created by 1.7.1, so each has the column and its index.
 * https://www.better-auth.com/docs/guides/1-7-upgrade-guide#account-identity-keeps-the-provider-key
 */
async function dropAccountIssuer<Database>(database: Kysely<Database>): Promise<void> {
  await sql`DROP INDEX "account_issuer_accountId_uidx"`.execute(database);
  await sql`ALTER TABLE "account" DROP COLUMN "issuer"`.execute(database);
}

/**
 * v6 records when a user's jurisdiction was fixed, which creates their personal scope, apart from
 * when they finished onboarding: an organization that creates an account fixes it before its owner
 * signs in. Until now finishing onboarding fixed it, so onboarded users' was fixed then.
 */
async function addJurisdictionFixedAt<Database>(database: Kysely<Database>): Promise<void> {
  await sql`ALTER TABLE "user" ADD COLUMN "jurisdictionFixedAt" date`.execute(database);
  await sql`UPDATE "user" SET "jurisdictionFixedAt" = "onboardedAt"`.execute(database);
}

/**
 * v7 records whether a user allows analytics in Backoffice, and when they chose. Users who existed
 * before count as allowing it without having chosen, so their time stays null; Settings, Privacy
 * changes it.
 */
async function addAnalyticsConsent<Database>(database: Kysely<Database>): Promise<void> {
  await sql`ALTER TABLE "user" ADD COLUMN "analyticsConsent" text`.execute(database);
  await sql`ALTER TABLE "user" ADD COLUMN "analyticsConsentAt" date`.execute(database);
  await sql`UPDATE "user" SET "analyticsConsent" = 'granted'`.execute(database);
}

/**
 * v8 records how far the assistant has guided each user since onboarding, and when it last moved
 * on. Users who existed before onboarded without it, so it has finished guiding them, at no time.
 */
async function addAssistantGuide<Database>(database: Kysely<Database>): Promise<void> {
  await sql`ALTER TABLE "user" ADD COLUMN "assistantGuide" text NOT NULL DEFAULT 'welcome'`.execute(
    database,
  );
  await sql`ALTER TABLE "user" ADD COLUMN "assistantGuideAt" date`.execute(database);
  await sql`UPDATE "user" SET "assistantGuide" = 'finished'`.execute(database);
}

/** Applies the committed Better Auth SQL schema to a fresh database, or upgrades an older one. */
export async function applyBackofficeBetterAuthSchemaMigrations<Database>(
  database: Kysely<Database>,
  installedVersion: string | null,
): Promise<void> {
  switch (installedVersion) {
    case BACKOFFICE_BETTER_AUTH_SCHEMA_VERSION:
      return;
    // v2 added the password-reset outbox trigger, installed by installBetterAuthDurableHooks in
    // the same migration transaction, so v1 tables are v2 tables.
    case "better-auth-v1":
    case "better-auth-v2":
      await addManagingOrganization(database);
      await addJurisdictionsAndOnboarding(database);
      await dropAccountIssuer(database);
      await addJurisdictionFixedAt(database);
      await addAnalyticsConsent(database);
      await addAssistantGuide(database);
      return;
    case "better-auth-v3":
      await addJurisdictionsAndOnboarding(database);
      await dropAccountIssuer(database);
      await addJurisdictionFixedAt(database);
      await addAnalyticsConsent(database);
      await addAssistantGuide(database);
      return;
    case "better-auth-v4":
      await dropAccountIssuer(database);
      await addJurisdictionFixedAt(database);
      await addAnalyticsConsent(database);
      await addAssistantGuide(database);
      return;
    case "better-auth-v5":
      await addJurisdictionFixedAt(database);
      await addAnalyticsConsent(database);
      await addAssistantGuide(database);
      return;
    case "better-auth-v6":
      await addAnalyticsConsent(database);
      await addAssistantGuide(database);
      return;
    case "better-auth-v7":
      await addAssistantGuide(database);
      return;
    case null:
      for (const statement of readBetterAuthGeneratedMigrationStatements(betterAuthSchemaSql)) {
        await sql.raw(statement).execute(database);
      }
      return;
    default:
      throw new Error(
        `Backoffice Better Auth schema version '${installedVersion}' has no migration path.`,
      );
  }
}
