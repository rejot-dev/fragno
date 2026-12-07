import {
  BackofficeApiRequestError,
  BackofficeApiUnreachableError,
  type BackofficeApiClient,
} from "@fragno-dev/backoffice-api/v0/client";
import { DurableObject } from "cloudflare:workers";

import { installAgentPackage, installsAgent } from "../backoffice/agent-package";
import { BackofficeUnavailableError, connectAsInstallation } from "../backoffice/client";
import {
  CONTACT_CREATED_EVENT,
  firesEvents,
  type Installation,
  type LeywayConnection,
} from "../backoffice/connection";
import { applyMigrations } from "../migrations";
import crmMigration from "./migrations/0001-crm.sql?raw";
import notesMigration from "./migrations/0002-notes.sql?raw";

const migrations = [crmMigration, notesMigration];

/** How long a "Connect to Leyway" may take before its state expires. */
const CONNECT_REQUEST_TTL_MS = 10 * 60_000;

/** How long the CRM waits before trying Leyway again after it could not be reached. */
const DELIVERY_RETRY_MS = 30_000;

export type Contact = {
  id: string;
  name: string;
  email: string;
  company: string;
  createdAt: string;
  /** The CRM user who added it, or `Leyway` for an agent or automation no CRM user stands behind. */
  addedBy: string;
  addedThrough: "crm" | "leyway";
};

export type Note = {
  id: string;
  contactId: string;
  text: string;
  createdAt: string;
  /** The CRM user who wrote it, or `Leyway` for an agent no linked CRM user stands behind. */
  addedBy: string;
};

type InstallationRow = {
  installationId: string;
  owner: string;
  grantedPermissions: string;
  resourceScope: string;
  activation: number;
  connectedAt: string;
  connectedBy: string;
  disconnectedAt: string | null;
};

/**
 * The CRM's data in one SQLite Durable Object: its contacts, and its connection to Leyway. The
 * alarm does the CRM's work in Leyway, so no page waits for it and none is lost while Leyway is
 * down: it delivers the outbox of events, and installs the CRM's agent package when Leyway does not
 * have the version the CRM ships.
 */
export class Crm extends DurableObject<CloudflareEnv> {
  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      applyMigrations(ctx, migrations);
      // Leyway knows which version is installed, so every start checks: after a deploy shipping
      // another version, that upgrades it.
      const connection = this.connection();
      if (connection.status === "connected" && installsAgent(connection.installation)) {
        await ctx.storage.setAlarm(Date.now());
      }
    });
  }

  listContacts(): Contact[] {
    return this.ctx.storage.sql
      .exec<Contact>(`SELECT * FROM "contact" ORDER BY "name", "id"`)
      .toArray();
  }

  getContact(id: string): Contact | null {
    const [row] = this.ctx.storage.sql
      .exec<Contact>(`SELECT * FROM "contact" WHERE "id" = ?`, id)
      .toArray();
    return row ?? null;
  }

  /** A contact's notes, oldest first. */
  listNotes(contactId: string): Note[] {
    return this.ctx.storage.sql
      .exec<Note>(
        `SELECT * FROM "note" WHERE "contactId" = ? ORDER BY "createdAt", "id"`,
        contactId,
      )
      .toArray();
  }

  /** Adds a note to a contact; null when there is no such contact. */
  addNote(input: Omit<Note, "id" | "createdAt">): Note | null {
    if (!this.getContact(input.contactId)) {
      return null;
    }
    const note: Note = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...input };
    this.ctx.storage.sql.exec(
      `INSERT INTO "note" ("id", "contactId", "text", "createdAt", "addedBy") VALUES (?, ?, ?, ?, ?)`,
      note.id,
      note.contactId,
      note.text,
      note.createdAt,
      note.addedBy,
    );
    return note;
  }

  /** Adds a contact and, when the installation fires events, tells Leyway about it. */
  addContact(input: Omit<Contact, "id" | "createdAt">): Contact {
    const contact: Contact = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...input,
    };
    const connection = this.connection();
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO "contact" ("id", "name", "email", "company", "createdAt", "addedBy", "addedThrough")
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        contact.id,
        contact.name,
        contact.email,
        contact.company,
        contact.createdAt,
        contact.addedBy,
        contact.addedThrough,
      );
      if (connection.status === "connected" && firesEvents(connection.installation)) {
        this.ctx.storage.sql.exec(
          `INSERT INTO "outbox" ("id", "eventType", "payload", "createdAt") VALUES (?, ?, ?, ?)`,
          contact.id,
          CONTACT_CREATED_EVENT,
          JSON.stringify({
            contactId: contact.id,
            name: contact.name,
            email: contact.email,
            company: contact.company,
            addedBy: contact.addedBy,
          }),
          contact.createdAt,
        );
      }
    });
    if (connection.status === "connected" && firesEvents(connection.installation)) {
      void this.ctx.storage.setAlarm(Date.now());
    }
    return contact;
  }

  connection(): LeywayConnection {
    const [row] = this.ctx.storage.sql
      .exec<InstallationRow>(`SELECT * FROM "installation"`)
      .toArray();
    if (!row) {
      return { status: "not-connected" };
    }
    const installation: Installation = {
      installationId: row.installationId,
      owner: JSON.parse(row.owner),
      grantedPermissions: JSON.parse(row.grantedPermissions),
      resourceScope: JSON.parse(row.resourceScope),
      activation: row.activation,
      connectedAt: row.connectedAt,
      connectedBy: row.connectedBy,
    };
    return row.disconnectedAt === null
      ? { status: "connected", installation }
      : { status: "disconnected", installation, disconnectedAt: row.disconnectedAt };
  }

  /** Starts connecting to Leyway for the admin `userId`. Returns the state the callback brings back. */
  startConnect(userId: string): string {
    const state = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO "connect_request" ("state", "userId", "expiresAt") VALUES (?, ?, ?)`,
      state,
      userId,
      Date.now() + CONNECT_REQUEST_TTL_MS,
    );
    return state;
  }

  /** Whether `state` is an unexpired connection `userId` started; either way, it is used up. */
  consumeConnectRequest(state: string, userId: string): boolean {
    const [request] = this.ctx.storage.sql
      .exec<{ userId: string; expiresAt: number }>(
        `DELETE FROM "connect_request" WHERE "state" = ? RETURNING "userId", "expiresAt"`,
        state,
      )
      .toArray();
    return request?.userId === userId && request.expiresAt > Date.now();
  }

  /**
   * Records the installation the CRM claimed, replacing any earlier one, and installs the agent
   * package there: connecting again is how an admin retries a failed install.
   */
  async saveInstallation(installation: Installation): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO "installation" ("singleton", "installationId", "owner", "grantedPermissions", "resourceScope", "activation", "connectedAt", "connectedBy", "disconnectedAt")
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      installation.installationId,
      JSON.stringify(installation.owner),
      JSON.stringify(installation.grantedPermissions),
      JSON.stringify(installation.resourceScope),
      installation.activation,
      installation.connectedAt,
      installation.connectedBy,
    );
    if (installsAgent(installation)) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  /** Does the CRM's work in Leyway as the installation: the outbox, then the agent package. */
  async alarm(): Promise<void> {
    const connection = this.connection();
    if (connection.status !== "connected") {
      return;
    }
    const { installation } = connection;
    let client;
    try {
      client = await connectAsInstallation(this.env, installation);
    } catch (error) {
      if (error instanceof BackofficeUnavailableError) {
        await this.ctx.storage.setAlarm(Date.now() + DELIVERY_RETRY_MS);
        return;
      }
      throw error;
    }
    if (client === null) {
      this.disconnect();
      return;
    }
    try {
      await this.#deliverOutbox(client, installation.owner);
      if (installsAgent(installation)) {
        await installAgentPackage(client, installation.owner);
      }
    } catch (error) {
      if (
        error instanceof BackofficeApiUnreachableError ||
        (error instanceof BackofficeApiRequestError && error.code === null)
      ) {
        // What Leyway did is unknown; each step is safe to try again.
        await this.ctx.storage.setAlarm(Date.now() + DELIVERY_RETRY_MS);
        return;
      }
      if (error instanceof BackofficeApiRequestError && error.code === "authentication_failed") {
        // Uninstalled since the credential was issued.
        this.disconnect();
        return;
      }
      throw error;
    }
  }

  /** Delivers the outbox to Leyway, oldest first. */
  async #deliverOutbox(client: BackofficeApiClient, scope: Installation["owner"]): Promise<void> {
    const pending = this.ctx.storage.sql
      .exec<{ id: string; eventType: string; payload: string }>(
        `SELECT "id", "eventType", "payload" FROM "outbox" ORDER BY rowid`,
      )
      .toArray();
    for (const event of pending) {
      try {
        // One at a time, so events reach Leyway in the order they happened.
        // oxlint-disable-next-line no-await-in-loop
        await client.call(scope, "events.fire", {
          eventType: event.eventType,
          payload: JSON.parse(event.payload),
          idempotencyKey: event.id,
        });
      } catch (error) {
        // An unknown outcome is tried again, which the idempotency key makes safe, and a refused
        // credential disconnects; the alarm handles both.
        if (
          !(error instanceof BackofficeApiRequestError) ||
          error.code === null ||
          error.code === "authentication_failed"
        ) {
          throw error;
        }
        // Leyway decided not to record it, as when the owner withdrew `events.emit`; trying again
        // would not change that.
      }
      this.ctx.storage.sql.exec(`DELETE FROM "outbox" WHERE "id" = ?`, event.id);
    }
  }

  /**
   * Leyway refused the installation. The events waiting for it are dropped: they were about an
   * installation that is gone, and a reconnected one starts from what happens next.
   */
  private disconnect(): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE "installation" SET "disconnectedAt" = ? WHERE "disconnectedAt" IS NULL`,
        new Date().toISOString(),
      );
      this.ctx.storage.sql.exec(`DELETE FROM "outbox"`);
    });
  }
}
