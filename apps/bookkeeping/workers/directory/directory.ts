import type { OrganizationRole } from "@fragno-dev/backoffice-api/v0/organization";
import { DurableObject } from "cloudflare:workers";

import {
  advanceAgentPackages,
  type AgentPackagePlacement,
  type AgentPackageStep,
} from "../backoffice/agent-packages";
import { AGENT_PACKAGES } from "../backoffice/agents";
import { withdrawFormerRequests } from "../backoffice/management";
import { applyMigrations } from "../migrations";
import directoryMigration from "./migrations/0001-directory.sql?raw";
import operatorsMigration from "./migrations/0002-operators.sql?raw";
import firmAgentsMigration from "./migrations/0003-firm-agents.sql?raw";
import firmAccessMigration from "./migrations/0004-firm-access.sql?raw";
import unmanagedClientsMigration from "./migrations/0005-unmanaged-clients.sql?raw";
import managerGenerationsMigration from "./migrations/0006-manager-generations.sql?raw";
import firmAgentDefinitionsMigration from "./migrations/0007-firm-agent-definitions.sql?raw";
import administrationAgentsMigration from "./migrations/0008-administration-agents.sql?raw";
import firmQuestionsMigration from "./migrations/0009-firm-questions.sql?raw";
import agentPackagesMigration from "./migrations/0010-agent-packages.sql?raw";

/** How long a withdrawal that failed waits before it is tried again. */
const WITHDRAWAL_RETRY_MS = 60_000;

/** How soon Bookkeeping asks again how an agent package's install it started stands. */
const AGENT_PACKAGE_POLL_MS = 5_000;
/**
 * How long an agent package's step waits after Backoffice refused or failed it; each failure in a
 * row doubles the wait, up to an hour, as for a project whose members defined an agent of the
 * package's name, or uninstalled Bookkeeping.
 */
const AGENT_PACKAGE_RETRY_MS = 10_000;
const AGENT_PACKAGE_RETRY_MAX_MS = 3_600_000;
/** How many projects one alarm steps, so the sweep after a deploy runs as many short alarms. */
const AGENT_PACKAGE_BATCH = 20;

/**
 * The agent projects whose package is not the version Bookkeeping ships, or whose install it has not
 * seen finish, as `AgentPackagePlacement` columns: the firm's agent project holds the bookkeeping
 * agent, and each administration's project its books agent. An install still running counts even
 * when the version installed before is the shipped one, as after a rollback: it may still replace
 * it. Binds the shipped versions of both, then what the caller's conditions bind.
 */
const LAGGING_AGENT_PACKAGES = `
  WITH "shipped" ("package", "version") AS (VALUES ('bookkeeper', ?), ('books', ?)),
  "placement" AS (
    SELECT 'bookkeeper' AS "package", "projectId", "firmId" AS "orgId" FROM "firm_agent"
    UNION ALL
    SELECT 'books', "id", "clientId" FROM "administration"
  )
  SELECT p."package", p."projectId", p."orgId", v."version" AS "shippedVersion",
    s."installingVersion", s."workflowInstanceId",
    COALESCE(s."failures", 0) AS "failures", COALESCE(s."nextStepAt", 0) AS "nextStepAt"
  FROM "placement" p
  JOIN "shipped" v ON v."package" = p."package"
  LEFT JOIN "agent_package" s ON s."projectId" = p."projectId"
  WHERE (s."installedVersion" IS NOT v."version" OR s."installingVersion" IS NOT NULL)`;

/** How long a step waits after `failures` refused or failed ones in a row. */
function agentPackageRetryDelay(failures: number): number {
  return Math.min(AGENT_PACKAGE_RETRY_MS * 2 ** failures, AGENT_PACKAGE_RETRY_MAX_MS);
}

type LaggingAgentPackageRow = {
  package: AgentPackagePlacement["package"];
  projectId: string;
  orgId: string;
  shippedVersion: string;
  installingVersion: string | null;
  workflowInstanceId: string | null;
  failures: number;
  nextStepAt: number;
};

/**
 * Operators run Bookkeeping; a firm keeps the books of its clients; a client is one business whose
 * books it keeps.
 */
export type OrganizationKind = "operator" | "firm" | "client";

/**
 * A Backoffice organization Bookkeeping is installed in. A client names the firm managing it, as
 * Backoffice last said; null once no firm Bookkeeping knows manages it, when its own members keep
 * its books without a firm.
 */
export type Organization = { id: string; slug: string; name: string } & (
  | { kind: "operator" }
  | { kind: "firm" }
  | { kind: "client"; firmId: string | null }
);

/**
 * Who manages a client, as Bookkeeping last recorded it: the firm, or none, and its generation,
 * how many times that changed. A request records the generation it was asked under, which tells
 * the requests of a former firm from those of the firm managing the client now, even one that
 * managed it before.
 */
export type ClientManagement = { firmId: string | null; generation: number };

/** The organizations Bookkeeping creates; Backoffice's administrator creates the operators'. */
export type ProvisionedOrganization = Extract<Organization, { kind: "firm" | "client" }>;

/**
 * How someone reaches an organization: as one of its members, or as a member of the firm managing
 * it, with their role in the firm, owners as admins.
 */
export type MembershipThrough = "membership" | "firm";

/** Someone's membership, as Backoffice last confirmed it at `confirmedAt` (epoch milliseconds). */
export type Membership = {
  roles: OrganizationRole[];
  through: MembershipThrough;
  confirmedAt: number;
};

export type OrganizationMembership = Membership & { organization: Organization };

/** What Backoffice confirmed about one person in one organization. */
export type MembershipConfirmation = Membership & {
  /** The organization as Backoffice named it then. */
  organization: Pick<Organization, "id" | "slug" | "name">;
  /** The Backoffice user's ID. */
  userId: string;
};

/** An invitation Bookkeeping created in Backoffice, to an organization it knows. */
export type Invitation = {
  /** The Backoffice invitation's ID. */
  id: string;
  organization: Organization;
  email: string;
  roles: OrganizationRole[];
  /** The inviting person's name. */
  invitedBy: string;
  /** When Backoffice stops accepting it, in epoch milliseconds. */
  expiresAt: number;
};

/** The books of one business; `id` is its Backoffice project's, which names its books. */
export type Administration = { id: string; clientId: string; slug: string; name: string };

/** The firm's answer to a question, as it is delivered: the first answer, whoever retries. */
export type FirmAnswer = { text: string; answeredBy: string };

/**
 * A question an administration's agent asks the firm, which waits until the firm's answer reached
 * the conversation; `answer` is the answer kept while it has not.
 */
export type WaitingQuestion = {
  id: string;
  question: string;
  askedAt: number;
  client: { slug: string; name: string };
  administration: { slug: string; name: string };
  answer: FirmAnswer | null;
};

type OrganizationRow = {
  id: string;
  slug: string;
  name: string;
  kind: OrganizationKind;
  firmId: string | null;
};
type MembershipRow = OrganizationRow & {
  roles: string;
  through: MembershipThrough;
  confirmedAt: number;
};
type InvitationRow = OrganizationRow & {
  invitationId: string;
  email: string;
  roles: string;
  invitedBy: string;
  expiresAt: number;
};

const ORGANIZATION_COLUMNS = `o."id", o."slug", o."name", o."kind", o."firmId"`;
const MEMBERSHIP_QUERY = `SELECT ${ORGANIZATION_COLUMNS}, m."roles", m."through", m."confirmedAt"
  FROM "membership" m JOIN "organization" o ON o."id" = m."organizationId"`;
const INVITATION_QUERY = `SELECT ${ORGANIZATION_COLUMNS}, i."id" AS "invitationId", i."email",
    i."roles", i."invitedBy", i."expiresAt"
  FROM "invitation" i JOIN "organization" o ON o."id" = i."organizationId"`;

function toOrganization(row: OrganizationRow): Organization {
  const { id, slug, name } = row;
  // The table's CHECK constraint gives only clients a firm.
  return row.kind === "client"
    ? { id, slug, name, kind: "client", firmId: row.firmId }
    : { id, slug, name, kind: row.kind };
}

// Roles are written only from Backoffice responses, parsed at the edge.
function parseRoles(roles: string): OrganizationRole[] {
  return JSON.parse(roles) as OrganizationRole[];
}

function toMembership(row: MembershipRow): OrganizationMembership {
  return {
    organization: toOrganization(row),
    roles: parseRoles(row.roles),
    through: row.through,
    confirmedAt: row.confirmedAt,
  };
}

function toInvitation(row: InvitationRow): Invitation {
  return {
    id: row.invitationId,
    organization: toOrganization(row),
    email: row.email,
    roles: parseRoles(row.roles),
    invitedBy: row.invitedBy,
    expiresAt: row.expiresAt,
  };
}

/**
 * The organizations Bookkeeping knows, a read-only copy of their memberships, the invitations it
 * created, and its clients' administrations. Backoffice is authoritative: Bookkeeping records what
 * Backoffice confirms and forgets what Backoffice refuses.
 */
export class Directory extends DurableObject<CloudflareEnv> {
  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      applyMigrations(ctx, [
        directoryMigration,
        operatorsMigration,
        firmAgentsMigration,
        firmAccessMigration,
        unmanagedClientsMigration,
        managerGenerationsMigration,
        firmAgentDefinitionsMigration,
        administrationAgentsMigration,
        firmQuestionsMigration,
        agentPackagesMigration,
      ]);
      // After a deploy, the projects whose package another version replaced.
      await this.#wakeForAgentPackages();
    });
  }

  findOrganization(slug: string): Organization | null {
    const [row] = this.ctx.storage.sql
      .exec<OrganizationRow>(
        `SELECT ${ORGANIZATION_COLUMNS} FROM "organization" o WHERE o."slug" = ?`,
        slug,
      )
      .toArray();
    return row ? toOrganization(row) : null;
  }

  /** The operator organization, once an operator's membership was confirmed. */
  findOperators(id: string): Organization | null {
    const [row] = this.ctx.storage.sql
      .exec<OrganizationRow>(
        `SELECT ${ORGANIZATION_COLUMNS} FROM "organization" o
         WHERE o."id" = ? AND o."kind" = 'operator'`,
        id,
      )
      .toArray();
    return row ? toOrganization(row) : null;
  }

  findMembership(input: { organizationId: string; userId: string }): Membership | null {
    const [row] = this.ctx.storage.sql
      .exec<MembershipRow>(
        `${MEMBERSHIP_QUERY} WHERE m."organizationId" = ? AND m."userId" = ?`,
        input.organizationId,
        input.userId,
      )
      .toArray();
    return row
      ? { roles: parseRoles(row.roles), through: row.through, confirmedAt: row.confirmedAt }
      : null;
  }

  /**
   * The organizations the user belongs to: operators, then firms, then clients, by name. Clients
   * they reach through their firm are its, not theirs.
   */
  listMemberships(userId: string): OrganizationMembership[] {
    return this.ctx.storage.sql
      .exec<MembershipRow>(
        `${MEMBERSHIP_QUERY} WHERE m."userId" = ? AND m."through" = 'membership'
         ORDER BY CASE o."kind" WHEN 'operator' THEN 0 WHEN 'firm' THEN 1 ELSE 2 END,
           o."name", o."slug"`,
        userId,
      )
      .toArray()
      .map(toMembership);
  }

  /** Every firm Bookkeeping created, by name. */
  listFirms(): Organization[] {
    return this.ctx.storage.sql
      .exec<OrganizationRow>(
        `SELECT ${ORGANIZATION_COLUMNS} FROM "organization" o
         WHERE o."kind" = 'firm' ORDER BY o."name", o."slug"`,
      )
      .toArray()
      .map(toOrganization);
  }

  /** A firm's clients, by name. */
  listClients(firmId: string): Organization[] {
    return this.ctx.storage.sql
      .exec<OrganizationRow>(
        `SELECT ${ORGANIZATION_COLUMNS} FROM "organization" o
         WHERE o."firmId" = ? ORDER BY o."name", o."slug"`,
        firmId,
      )
      .toArray()
      .map(toOrganization);
  }

  /** What Bookkeeping tells Backoffice about one of its organizations. */
  describeOrganization(
    id: string,
  ): (Pick<Organization, "id" | "slug" | "name" | "kind"> & { memberCount: number }) | null {
    const [row] = this.ctx.storage.sql
      .exec<OrganizationRow & { memberCount: number }>(
        `SELECT ${ORGANIZATION_COLUMNS},
           (SELECT COUNT(*) FROM "membership" m
             WHERE m."organizationId" = o."id" AND m."through" = 'membership') AS "memberCount"
         FROM "organization" o WHERE o."id" = ?`,
        id,
      )
      .toArray();
    return row
      ? { id: row.id, slug: row.slug, name: row.name, kind: row.kind, memberCount: row.memberCount }
      : null;
  }

  /**
   * Records an organization Bookkeeping provisioned, with the owner Backoffice made of it, or none
   * while its owner is invited or when it already existed. Recording it again, after a retried
   * provisioning, keeps its kind and firm.
   */
  recordProvisioned(input: {
    organization: ProvisionedOrganization;
    ownerUserId: string | null;
  }): void {
    const { organization } = input;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO "organization" ("id", "slug", "name", "kind", "firmId")
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT ("id") DO UPDATE SET "slug" = excluded."slug", "name" = excluded."name"`,
        organization.id,
        organization.slug,
        organization.name,
        organization.kind,
        organization.kind === "client" ? organization.firmId : null,
      );
      if (input.ownerUserId !== null) {
        this.#recordMembership(organization.id, {
          userId: input.ownerUserId,
          roles: ["owner"],
          through: "membership",
          confirmedAt: Date.now(),
        });
      }
    });
  }

  /**
   * Records an operator's membership Backoffice confirmed. Bookkeeping learns of the operator
   * organization this way: Backoffice's administrator creates it, not Bookkeeping.
   */
  confirmOperator(confirmation: MembershipConfirmation): void {
    const { id, slug, name } = confirmation.organization;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO "organization" ("id", "slug", "name", "kind", "firmId")
         VALUES (?, ?, ?, 'operator', NULL)
         ON CONFLICT ("id") DO UPDATE SET "slug" = excluded."slug", "name" = excluded."name"`,
        id,
        slug,
        name,
      );
      this.#recordMembership(id, confirmation);
    });
  }

  /** Records what Backoffice confirmed about one person in an organization Bookkeeping knows. */
  confirmMembership(confirmation: MembershipConfirmation): void {
    this.ctx.storage.transactionSync(() => {
      this.#renameOrganization(confirmation.organization);
      this.#recordMembership(confirmation.organization.id, confirmation);
    });
  }

  /** Who manages the client, or null for an organization that is no client Bookkeeping knows. */
  findClient(clientId: string): ClientManagement | null {
    const [row] = this.ctx.storage.sql
      .exec<{ firmId: string | null; managerGeneration: number }>(
        `SELECT "firmId", "managerGeneration" FROM "organization"
         WHERE "id" = ? AND "kind" = 'client'`,
        clientId,
      )
      .toArray();
    return row ? { firmId: row.firmId, generation: row.managerGeneration } : null;
  }

  /**
   * Records the firm Backoffice says manages the client, by its `managingOrganizationId`: that
   * organization, or none when it is no firm Bookkeeping knows. Only while the client's firm is
   * still `expectedFirmId`, read before asking Backoffice: an answer that arrives after a newer one
   * changed the firm changes nothing, and the next confirmation asks again. A change starts a new
   * generation and marks the former firm's requests to withdraw, which this object's alarm retries
   * until they are. Returns who manages the client now and whether requests of earlier generations
   * are still to withdraw, or null for an organization that is no client Bookkeeping knows.
   */
  async followManager(input: {
    clientId: string;
    expectedFirmId: string | null;
    managingOrganizationId: string | null;
  }): Promise<(ClientManagement & { withdrawalPending: boolean }) | null> {
    const client = this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE "organization" AS c
         SET "firmId" = m."id", "withdrawalPending" = 1,
             "managerGeneration" = c."managerGeneration" + 1
         FROM (SELECT (SELECT f."id" FROM "organization" f
                       WHERE f."id" = ? AND f."kind" = 'firm') AS "id") AS m
         WHERE c."id" = ? AND c."kind" = 'client' AND c."firmId" IS ? AND c."firmId" IS NOT m."id"`,
        input.managingOrganizationId,
        input.clientId,
        input.expectedFirmId,
      );
      const [row] = this.ctx.storage.sql
        .exec<{ firmId: string | null; managerGeneration: number; withdrawalPending: number }>(
          `SELECT "firmId", "managerGeneration", "withdrawalPending" FROM "organization"
           WHERE "id" = ? AND "kind" = 'client'`,
          input.clientId,
        )
        .toArray();
      return row
        ? {
            firmId: row.firmId,
            generation: row.managerGeneration,
            withdrawalPending: row.withdrawalPending === 1,
          }
        : null;
    });
    if (client?.withdrawalPending) {
      // Set before anyone tries the withdrawal: whoever changed the firm may fail before trying,
      // and the client may have nobody left whose visit would.
      await this.#retryWithdrawalsLater();
    }
    return client;
  }

  /**
   * Records that the requests asked before the client's management reached `generation` were
   * withdrawn. A newer change keeps its own withdrawal pending.
   */
  endWithdrawal(input: { clientId: string; generation: number }): void {
    this.ctx.storage.sql.exec(
      `UPDATE "organization" SET "withdrawalPending" = 0
       WHERE "id" = ? AND "managerGeneration" = ?`,
      input.clientId,
      input.generation,
    );
  }

  /**
   * Installs the project's agent package again, as when its agent is missing because the project's
   * owners uninstalled Bookkeeping, removed the package, and installed Bookkeeping again. The
   * shipped version's install recorded for it is forgotten too: Backoffice may say it completed,
   * though what it installed is gone, and installing that version again while it runs starts no
   * other. Another version's is followed first, as it may still replace what the next one installs.
   */
  async reinstallAgentPackage(projectId: string): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO "agent_package" ("projectId") VALUES (?)
       ON CONFLICT ("projectId") DO UPDATE SET "installedVersion" = NULL, "failures" = 0,
         "nextStepAt" = 0`,
      projectId,
    );
    this.ctx.storage.sql.exec(
      `UPDATE "agent_package" SET "installingVersion" = NULL, "workflowInstanceId" = NULL
       WHERE "projectId" IN (
         SELECT "projectId" FROM (${LAGGING_AGENT_PACKAGES} AND p."projectId" = ?)
         WHERE "installingVersion" = "shippedVersion"
       )`,
      AGENT_PACKAGES.bookkeeper.version,
      AGENT_PACKAGES.books.version,
      projectId,
    );
    await this.#stepAgentPackages(`AND p."projectId" = ?`, projectId);
  }

  /**
   * Withdraws and steps agent packages side by side. A step that throws, such as on a misconfigured
   * OAuth client, fails the alarm, so Cloudflare retries it, once the withdrawals are done.
   */
  async alarm(): Promise<void> {
    const results = await Promise.allSettled([
      this.#withdrawPending(),
      this.#stepAgentPackages(
        `AND COALESCE(s."nextStepAt", 0) <= ? ORDER BY "nextStepAt" LIMIT ?`,
        Date.now(),
        AGENT_PACKAGE_BATCH,
      ),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        throw result.reason;
      }
    }
  }

  /**
   * Takes a step toward the shipped version in each lagging agent project the conditions select,
   * then wakes for the next step due. A step Backoffice refused or failed is tried again later.
   */
  async #stepAgentPackages(conditions: string, ...bindings: unknown[]): Promise<void> {
    const rows = this.ctx.storage.sql
      .exec<LaggingAgentPackageRow>(
        `${LAGGING_AGENT_PACKAGES} ${conditions}`,
        AGENT_PACKAGES.bookkeeper.version,
        AGENT_PACKAGES.books.version,
        ...bindings,
      )
      .toArray();
    // A step that throws leaves waking to Cloudflare's retries of the alarm, so a misconfiguration
    // does not wake it at once again.
    await advanceAgentPackages(
      this.env,
      rows.map((row) => ({
        package: row.package,
        orgId: row.orgId,
        projectId: row.projectId,
        installing:
          row.installingVersion === null
            ? null
            : { version: row.installingVersion, workflowInstanceId: row.workflowInstanceId },
      })),
      (index, step) => {
        this.#recordAgentPackageStep(rows[index], step, Date.now());
      },
    );
    await this.#wakeForAgentPackages();
  }

  #recordAgentPackageStep(row: LaggingAgentPackageRow, step: AgentPackageStep, now: number): void {
    switch (step.kind) {
      case "installed":
        this.ctx.storage.sql.exec(
          `INSERT INTO "agent_package" ("projectId", "installedVersion") VALUES (?, ?)
           ON CONFLICT ("projectId") DO UPDATE SET "installedVersion" = excluded."installedVersion",
             "installingVersion" = NULL, "workflowInstanceId" = NULL, "failures" = 0,
             "nextStepAt" = 0`,
          row.projectId,
          step.version,
        );
        return;
      // Failures count until an install finishes, so one that keeps failing waits longer each time.
      case "installing":
        this.ctx.storage.sql.exec(
          `INSERT INTO "agent_package" ("projectId", "installingVersion", "workflowInstanceId",
             "nextStepAt") VALUES (?, ?, ?, ?)
           ON CONFLICT ("projectId") DO UPDATE SET
             "installingVersion" = excluded."installingVersion",
             "workflowInstanceId" = excluded."workflowInstanceId",
             "nextStepAt" = excluded."nextStepAt"`,
          row.projectId,
          step.install.version,
          step.install.workflowInstanceId,
          now + AGENT_PACKAGE_POLL_MS,
        );
        return;
      case "install-failed":
        this.ctx.storage.sql.exec(
          `UPDATE "agent_package" SET "installingVersion" = NULL, "workflowInstanceId" = NULL,
             "failures" = ?, "nextStepAt" = ?
           WHERE "projectId" = ?`,
          row.failures + 1,
          now + agentPackageRetryDelay(row.failures),
          row.projectId,
        );
        return;
      case "failed":
        this.ctx.storage.sql.exec(
          `INSERT INTO "agent_package" ("projectId", "failures", "nextStepAt") VALUES (?, ?, ?)
           ON CONFLICT ("projectId") DO UPDATE SET "failures" = excluded."failures",
             "nextStepAt" = excluded."nextStepAt"`,
          row.projectId,
          row.failures + 1,
          now + agentPackageRetryDelay(row.failures),
        );
        return;
    }
  }

  /** Wakes when the next lagging agent project's step is due, if any is. */
  async #wakeForAgentPackages(): Promise<void> {
    const [next] = this.ctx.storage.sql
      .exec<{ nextStepAt: number }>(
        `SELECT "nextStepAt" FROM (${LAGGING_AGENT_PACKAGES}) ORDER BY "nextStepAt" LIMIT 1`,
        AGENT_PACKAGES.bookkeeper.version,
        AGENT_PACKAGES.books.version,
      )
      .toArray();
    if (next) {
      await this.#wakeAt(next.nextStepAt);
    }
  }

  /** Withdraws what is still to withdraw, and tries again later while any of it fails. */
  async #withdrawPending(): Promise<void> {
    const pending = () =>
      this.ctx.storage.sql
        .exec<{ clientId: string; generation: number }>(
          `SELECT "id" AS "clientId", "managerGeneration" AS "generation" FROM "organization"
           WHERE "withdrawalPending" = 1`,
        )
        .toArray();
    await Promise.all(
      pending().map((client) =>
        withdrawFormerRequests(this.env, client).catch((error: unknown) => {
          console.warn("Bookkeeping could not withdraw a former firm's requests yet.", error);
        }),
      ),
    );
    if (pending().length > 0) {
      await this.#retryWithdrawalsLater();
    }
  }

  async #retryWithdrawalsLater(): Promise<void> {
    await this.#wakeAt(Date.now() + WITHDRAWAL_RETRY_MS);
  }

  /**
   * The alarm runs whatever is due, so it wakes for the earliest. Work due in the past, such as a
   * project with no step yet, is due now: Cloudflare refuses alarm times of 0.
   */
  async #wakeAt(due: number): Promise<void> {
    const at = Math.max(due, Date.now());
    const scheduled = await this.ctx.storage.getAlarm();
    if (scheduled === null || scheduled > at) {
      await this.ctx.storage.setAlarm(at);
    }
  }

  /**
   * Replaces the copy of an organization's memberships with Backoffice's full list of its members,
   * confirmed at `confirmedAt`. Any member missing from it was removed; people reaching it through
   * its firm are not listed, and keep their own confirmation.
   */
  confirmMembers(input: {
    organizationId: string;
    members: Pick<MembershipConfirmation, "userId" | "roles">[];
    confirmedAt: number;
  }): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `DELETE FROM "membership" WHERE "organizationId" = ? AND "through" = 'membership'
         AND "userId" NOT IN (SELECT "value" FROM json_each(?))`,
        input.organizationId,
        JSON.stringify(input.members.map(({ userId }) => userId)),
      );
      for (const { userId, roles } of input.members) {
        this.#recordMembership(input.organizationId, {
          userId,
          roles,
          through: "membership",
          confirmedAt: input.confirmedAt,
        });
      }
    });
  }

  /**
   * Backoffice no longer lets the user into the organization: they were removed, or Bookkeeping
   * was uninstalled there.
   */
  removeMembership(input: { organizationId: string; userId: string }): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM "membership" WHERE "organizationId" = ? AND "userId" = ?`,
      input.organizationId,
      input.userId,
    );
  }

  /** Records an invitation Backoffice created; recording it again changes nothing. */
  addInvitation(input: Omit<Invitation, "organization"> & { organizationId: string }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO "invitation" ("id", "organizationId", "email", "roles", "invitedBy", "expiresAt")
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT ("id") DO NOTHING`,
      input.id,
      input.organizationId,
      input.email,
      JSON.stringify(input.roles),
      input.invitedBy,
      input.expiresAt,
    );
  }

  findInvitation(id: string): Invitation | null {
    const [row] = this.ctx.storage.sql
      .exec<InvitationRow>(`${INVITATION_QUERY} WHERE i."id" = ?`, id)
      .toArray();
    return row ? toInvitation(row) : null;
  }

  /** The invitations Bookkeeping created to an organization, pending or not. */
  listInvitations(organizationId: string): Invitation[] {
    return this.ctx.storage.sql
      .exec<InvitationRow>(`${INVITATION_QUERY} WHERE i."organizationId" = ?`, organizationId)
      .toArray()
      .map(toInvitation);
  }

  /**
   * The unexpired invitations Bookkeeping created to `email`. Backoffice and Bookkeeping both keep
   * emails lowercased. Backoffice may have withdrawn one since; accepting it says so.
   */
  listInvitationsTo(email: string, now: number): Invitation[] {
    return this.ctx.storage.sql
      .exec<InvitationRow>(
        `${INVITATION_QUERY} WHERE i."email" = ? AND i."expiresAt" > ? ORDER BY i."expiresAt"`,
        email,
        now,
      )
      .toArray()
      .map(toInvitation);
  }

  /** It was accepted, or Backoffice no longer offers it. */
  removeInvitation(id: string): void {
    this.ctx.storage.sql.exec(`DELETE FROM "invitation" WHERE "id" = ?`, id);
  }

  /**
   * Records an administration once its books are open, and starts installing its agent's package
   * in its project; recording it again changes nothing.
   */
  async recordAdministration(administration: Administration): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO "administration" ("id", "clientId", "slug", "name") VALUES (?, ?, ?, ?)
       ON CONFLICT ("id") DO NOTHING`,
      administration.id,
      administration.clientId,
      administration.slug,
      administration.name,
    );
    await this.#stepAgentPackages(`AND p."projectId" = ?`, administration.id);
  }

  /** The client's administrations, by name. */
  listAdministrations(clientId: string): Administration[] {
    return this.ctx.storage.sql
      .exec<Administration>(
        `SELECT "id", "clientId", "slug", "name" FROM "administration"
         WHERE "clientId" = ? ORDER BY "name", "slug"`,
        clientId,
      )
      .toArray();
  }

  /** The client's administration with this slug, or with this ID: its Backoffice project's. */
  findAdministration(
    input: { clientId: string } & ({ slug: string } | { id: string }),
  ): Administration | null {
    const [column, value] = "slug" in input ? ["slug", input.slug] : ["id", input.id];
    const [row] = this.ctx.storage.sql
      .exec<Administration>(
        `SELECT "id", "clientId", "slug", "name" FROM "administration"
         WHERE "clientId" = ? AND "${column}" = ?`,
        input.clientId,
        value,
      )
      .toArray();
    return row ?? null;
  }

  /** The administration whose Backoffice project is `id`, whichever client's it is. */
  findAdministrationById(id: string): Administration | null {
    const [row] = this.ctx.storage.sql
      .exec<Administration>(
        `SELECT "id", "clientId", "slug", "name" FROM "administration" WHERE "id" = ?`,
        id,
      )
      .toArray();
    return row ?? null;
  }

  /**
   * The administration `id` of one of the firm's clients, or null when no client of the firm has
   * it: what the firm's bookkeeping agent may keep.
   */
  findFirmAdministration(input: { firmId: string; id: string }): Administration | null {
    const [row] = this.ctx.storage.sql
      .exec<Administration>(
        `SELECT a."id", a."clientId", a."slug", a."name" FROM "administration" a
         JOIN "organization" o ON o."id" = a."clientId"
         WHERE a."id" = ? AND o."firmId" = ?`,
        input.id,
        input.firmId,
      )
      .toArray();
    return row ?? null;
  }

  /**
   * Records the project holding the firm's bookkeeping agent, and starts installing the agent's
   * package there; recording it again changes nothing.
   */
  async recordFirmAgent(input: { firmId: string; projectId: string }): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO "firm_agent" ("firmId", "projectId") VALUES (?, ?)
       ON CONFLICT ("firmId") DO NOTHING`,
      input.firmId,
      input.projectId,
    );
    await this.#stepAgentPackages(`AND p."projectId" = ?`, input.projectId);
  }

  /** The ID of the project holding the firm's bookkeeping agent, once an owner or admin set it up. */
  findFirmAgent(firmId: string): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ projectId: string }>(
        `SELECT "projectId" FROM "firm_agent" WHERE "firmId" = ?`,
        firmId,
      )
      .toArray();
    return row?.projectId ?? null;
  }

  /** Records a question the administration's agent asks the firm keeping its books. */
  askFirm(input: {
    id: string;
    administrationId: string;
    question: string;
    askedAt: number;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO "firm_question" ("id", "administrationId", "question", "askedAt")
       VALUES (?, ?, ?, ?)`,
      input.id,
      input.administrationId,
      input.question,
      input.askedAt,
    );
  }

  /**
   * The questions the firm's clients' agents ask it, oldest first, until their answer reached the
   * conversation.
   */
  listWaitingQuestions(firmId: string): WaitingQuestion[] {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        question: string;
        askedAt: number;
        clientSlug: string;
        clientName: string;
        administrationSlug: string;
        administrationName: string;
        answer: string | null;
        answeredBy: string | null;
      }>(
        `SELECT q."id", q."question", q."askedAt", o."slug" AS "clientSlug",
                o."name" AS "clientName", a."slug" AS "administrationSlug",
                a."name" AS "administrationName", q."answer", q."answeredBy"
         FROM "firm_question" q
         JOIN "administration" a ON a."id" = q."administrationId"
         JOIN "organization" o ON o."id" = a."clientId"
         WHERE o."firmId" = ? AND q."deliveredAt" IS NULL
         ORDER BY q."askedAt", q."id"`,
        firmId,
      )
      .toArray()
      .map((row) => ({
        id: row.id,
        question: row.question,
        askedAt: row.askedAt,
        client: { slug: row.clientSlug, name: row.clientName },
        administration: { slug: row.administrationSlug, name: row.administrationName },
        answer:
          row.answer === null || row.answeredBy === null
            ? null
            : { text: row.answer, answeredBy: row.answeredBy },
      }));
  }

  /**
   * Keeps `answer` as the firm's answer to a question its client's agent asked, unless one is kept
   * already, and returns the answer kept, which is the one to deliver, with the question and its
   * administration, and whether it is `answer`; with no `answer`, only returns the one kept. Null
   * once the answer was delivered, for a question that has none to deliver, and for another firm's.
   */
  claimAnswer(input: {
    firmId: string;
    id: string;
    answer: (FirmAnswer & { answeredAt: number }) | null;
  }): {
    question: string;
    answer: FirmAnswer;
    administration: Administration;
    kept: boolean;
  } | null {
    const [row] = this.ctx.storage.sql
      .exec<
        Administration & { question: string; answer: string | null; answeredBy: string | null }
      >(
        `SELECT q."question", q."answer", q."answeredBy", a."id", a."clientId", a."slug", a."name"
         FROM "firm_question" q
         JOIN "administration" a ON a."id" = q."administrationId"
         JOIN "organization" o ON o."id" = a."clientId"
         WHERE q."id" = ? AND o."firmId" = ? AND q."deliveredAt" IS NULL`,
        input.id,
        input.firmId,
      )
      .toArray();
    if (!row) {
      return null;
    }
    const { question, answer: keptText, answeredBy: keptBy, ...administration } = row;
    if (keptText !== null && keptBy !== null) {
      return {
        question,
        answer: { text: keptText, answeredBy: keptBy },
        administration,
        kept: false,
      };
    }
    if (input.answer === null) {
      return null;
    }
    // The object reads and writes in one go, so no other answer comes between.
    this.ctx.storage.sql.exec(
      `UPDATE "firm_question" SET "answer" = ?, "answeredBy" = ?, "answeredAt" = ? WHERE "id" = ?`,
      input.answer.text,
      input.answer.answeredBy,
      input.answer.answeredAt,
      input.id,
    );
    const { text, answeredBy } = input.answer;
    return { question, answer: { text, answeredBy }, administration, kept: true };
  }

  /** Records that the answer kept for a question reached the administration's conversation. */
  markAnswerDelivered(input: { id: string; deliveredAt: number }): void {
    this.ctx.storage.sql.exec(
      `UPDATE "firm_question" SET "deliveredAt" = ? WHERE "id" = ? AND "deliveredAt" IS NULL`,
      input.deliveredAt,
      input.id,
    );
  }

  /** The project holding the bookkeeping agent of the firm managing the client, once set up. */
  findClientsFirmAgent(clientId: string): { firmId: string; projectId: string } | null {
    const [row] = this.ctx.storage.sql
      .exec<{ firmId: string; projectId: string }>(
        `SELECT a."firmId", a."projectId" FROM "organization" o
         JOIN "firm_agent" a ON a."firmId" = o."firmId" WHERE o."id" = ?`,
        clientId,
      )
      .toArray();
    return row ?? null;
  }

  #renameOrganization(organization: Pick<Organization, "id" | "slug" | "name">): void {
    this.ctx.storage.sql.exec(
      `UPDATE "organization" SET "slug" = ?, "name" = ? WHERE "id" = ?`,
      organization.slug,
      organization.name,
      organization.id,
    );
  }

  #recordMembership(
    organizationId: string,
    membership: Omit<MembershipConfirmation, "organization">,
  ): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO "membership" ("organizationId", "userId", "roles", "through", "confirmedAt")
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT ("organizationId", "userId") DO UPDATE SET "roles" = excluded."roles",
         "through" = excluded."through", "confirmedAt" = excluded."confirmedAt"`,
      organizationId,
      membership.userId,
      JSON.stringify(membership.roles),
      membership.through,
      membership.confirmedAt,
    );
  }
}
