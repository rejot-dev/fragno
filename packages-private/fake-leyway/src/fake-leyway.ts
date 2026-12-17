import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { BACKOFFICE_API_ERROR_STATUS, type BackofficeApiErrorCode } from "@leyway/api/errors";
import { backofficeApiV0 } from "@leyway/api/v0";
import {
  APP_ACTION_TOKEN_LIFETIME_SECONDS,
  appActionBodySha256,
  BACKOFFICE_TOKEN_ISSUER,
  type AppActionTokenClaims,
} from "@leyway/api/v0/app-actions";
import {
  backofficeAppInstallationClaimErrorSchema,
  backofficeAppInstallationClaimRequestSchema,
  backofficeAppInstallationClaimResultSchema,
  type BackofficeAppInstallationClaimError,
} from "@leyway/api/v0/apps";
import {
  marketplacePackageDeclarationSchema,
  type MarketplacePackageDeclaration,
} from "@leyway/api/v0/marketplace";
import type {
  OrganizationAccessRecord,
  OrganizationMembershipRecord,
} from "@leyway/api/v0/organization";
import type {
  PiAgentActivity,
  PiAgentDefinition,
  PiAgentDefinitionCreate,
  PiPromptStatus,
} from "@leyway/api/v0/pi";
import { backofficeProvisioningOperations } from "@leyway/api/v0/provisioning";
import {
  BACKOFFICE_ALLOCATION_HEADER,
  backofficeAllocationRequestSchema,
  type BackofficeAllocationRequest,
} from "@leyway/api/v0/shared/allocation";
import { FILE_ROOTS, workspacePath } from "@leyway/api/v0/shared/file-system";
import {
  backofficeContextScopeSchema,
  backofficeScopeRootOwner,
  backofficeScopePathSegment,
  isBackofficeRoutableScope,
  parseBackofficeScopePathSegment,
  type BackofficeContextScope,
  type BackofficeRoutableScope,
} from "@leyway/api/v0/shared/scope";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { z } from "zod";

/**
 * The key Backoffice signs action requests with, one for the whole test run as a deployment has
 * one: the app's verifier caches signing keys for as long as its isolate lives.
 */
const ACTION_SIGNING_KEY_ID = "scenario-action-key";
const actionSigningKey = generateKeyPair("ES256");

type Role = "owner" | "admin" | "member";
type Permission = { namespace: string; permission: string };
type ExternalAccount = { id: string; label: string };

/**
 * How Backoffice trusts the app, as its registration declares. A third-party app's installations
 * hold what their owners granted of the permissions it requests, which this fake checks where it
 * models them; a first-party app's follow what it requests, which this fake does not check.
 */
export type FakeBackofficeTrust =
  | { kind: "first-party" }
  | { kind: "third-party"; requestedPermissions: Permission[] };

/** The app Backoffice serves in a scenario: its OAuth client, where it runs, and its trust. */
export type FakeBackofficeApp = {
  /** Its permanent slug, which also names its OAuth client. */
  slug: string;
  origin: string;
  /** Where OAuth returns people on the app's origin, e.g. `/api/auth/callback/backoffice`. */
  callbackPath: string;
  trust: FakeBackofficeTrust;
};

/** The app's installation in an organization, as the install page and claims leave it. */
type Installation = {
  status: "active" | "uninstalled";
  /** Increments on reinstallation; credentials and codes of an earlier one stop working. */
  activation: number;
  grantedPermissions: Permission[];
  /** The app's own tenant the installation is linked to; null until the app claims it. */
  externalAccount: ExternalAccount | null;
};
type User = { id: string; email: string; name: string };
type Organization = {
  id: string;
  externalId: string;
  name: string;
  slug: string;
  createdAt: string;
  members: Map<string, { roles: Role[]; joinedAt: string }>;
  /** The organization whose members act in this one, as a firm does in its clients. */
  managingOrganizationId: string | null;
  /** The app's installation; null where nobody installed it. */
  installation: Installation | null;
  /** Projects the app provisioned, by its identifier for them. */
  projects: Map<string, { id: string; slug: string; name: string }>;
};
type Invitation = {
  id: string;
  organizationId: string;
  inviterId: string;
  email: string;
  roles: Role[];
  status: "pending" | "accepted";
  expiresAt: string;
  createdAt: string;
};
/** A prompt an agent received, and how far the agent got with it. */
type Prompt = {
  scope: string;
  agentName: string;
  requestId: string;
  content: string;
  /** Whether it runs in a subagent of the agent, beside its other work. */
  subagent: boolean;
  /** What it does while the agent runs, or once someone stopped it, as asked; null when not asked. */
  whenBusy: string | null;
  whenPaused: string | null;
  prompter: Principal;
  /** What the app allocated the prompt's work to, or that of the run that sent it. */
  allocation: BackofficeAllocationRequest | null;
  status: PiPromptStatus;
  /** The tools the agent ran answering it, as `pi.agent.activity` reads a subagent's. */
  activity: PiAgentActivity;
};
type Share = {
  shareId: string;
  from: BackofficeRoutableScope;
  /** The key prefix of the blobs it opens. */
  prefix: string;
  with: BackofficeRoutableScope;
  sharedAt: string;
};
type AcceptedShare = {
  shareId: string;
  name: string;
  from: BackofficeRoutableScope;
  /** The shared blobs' key prefix, as the sharing scope named it. */
  prefix: string;
  /** The accepting scope's workspace key. */
  scope: string;
  acceptedAt: string;
};
type StoredBlob = { bytes: Uint8Array<ArrayBuffer>; contentType: string; etag: string };
/** A package install run: its workspace, listing, version, and how it ended, or null while it runs. */
type InstallRun = {
  scope: string;
  listingId: string;
  version: string;
  outcome: { error: string | null } | null;
};
/**
 * Who a credential acts as: a user who authorized the app, or the app itself; or the
 * automation route whose work this is, such as a run a route started.
 */
type Principal =
  | { kind: "user"; userId: string }
  | { kind: "app" }
  | { kind: "route"; routeId: string };
/** An event an app fired into a workspace, by the workspace's key. */
type StoredEvent = {
  scope: string;
  /** Who fired it, as a credential names them; Backoffice for its own events. */
  firedBy: Principal | { kind: "backoffice" };
  id: string;
  source: string;
  eventType: string;
  /** What the event is about, as `pi` events name the agent and prompt; null for the app's. */
  subject: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  occurredAt: string;
  /** What the app allocated the work the event starts to; null for Backoffice's own events. */
  allocation: BackofficeAllocationRequest | null;
};
/** Usage an organization's ledger recorded for the app's allocated work. */
/** What an agent's turns cost, in nano-USD, for an allocation. */
type AllocatedUsage = {
  organizationId: string;
  allocation: BackofficeAllocationRequest;
  period: string;
  nanoUsd: bigint;
};
/**
 * A run of a workflow an installed package's route started, running the package's own script. It
 * waits for events a route sends it, which arrive in `inbox` until a step waits for their type.
 */
type WorkflowRun = {
  status: "running" | "waiting" | "complete" | "errored";
  output: unknown;
  error: string | null;
  inbox: { type: string; payload: unknown }[];
  waiting: { type: string; resolve: (event: { type: string; payload: unknown }) => void } | null;
};

class ApiError extends Error {
  readonly code: BackofficeApiErrorCode;

  constructor(code: BackofficeApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(24)));
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
}

const MANAGING_ROLES = new Set<Role>(["owner", "admin"]);

/**
 * Backoffice as one app sees it over HTTP: OAuth sign-in and consent, the install page and claims,
 * the credential exchange, the v0 operations the app calls, and a first-party app's provisioning.
 * Inputs and outputs go through `@leyway/api`'s schemas, so the fake cannot drift
 * from the published contract. Scenarios change what only Backoffice's own UI could, such as
 * removing a member.
 */
export class FakeBackoffice {
  readonly origin: string;
  readonly client: { id: string; secret: string };
  readonly #app: FakeBackofficeApp;
  readonly #redirectUri: string;
  /** Invitation emails Backoffice sent in the app's name. */
  readonly sentInvitations: { to: string; url: string }[] = [];
  #emailConfigured = true;
  readonly #users = new Map<string, User>();
  readonly #organizations = new Map<string, Organization>();
  readonly #invitations = new Map<string, Invitation>();
  /** Users who authorized the app; first-party apps are authorized without asking. */
  readonly #consents = new Set<string>();
  readonly #codes = new Map<string, { userId: string; challenge: string }>();
  /** Codes the install page returned the app, by code: one activation's approval, for five minutes. */
  readonly #installCodes = new Map<
    string,
    { organizationId: string; activation: number; expiresAt: number }
  >();
  readonly #accessTokens = new Map<string, Principal>();
  readonly #refreshTokens = new Map<string, string>();
  readonly #executionTokens = new Map<
    string,
    {
      principal: Principal;
      scope: BackofficeContextScope;
      organizationId: string;
      /** The installation's activation it was issued in. */
      activation: number;
    }
  >();
  /** Blobs by scope and key, e.g. the documents the app stores in a project. */
  readonly #blobs = new Map<string, StoredBlob>();
  /**
   * Uploads not completed yet, by upload ID, with the bytes storage took for them, if any. As in
   * Backoffice, another upload of the same key replaces one, which then cannot complete.
   */
  readonly #uploads = new Map<
    string,
    { blobKey: string; contentType: string; bytes: Uint8Array<ArrayBuffer> | null }
  >();
  /** What each download URL reads, by its token: whatever the blob holds when it is read. */
  readonly #downloads = new Map<string, string>();
  /** The app's ID in Backoffice's registry, which names the source of the events it fires. */
  readonly appId: string;
  /**
   * What each release in the app's Marketplace declares, by listing ID and version: its agents,
   * routes, event definitions, and the permissions its installer approves.
   */
  readonly #appPackages = new Map<string, MarketplacePackageDeclaration>();
  /** Each release's files, which never change once published. */
  readonly #appPackageFiles = new Map<string, Record<string, string>>();
  /**
   * The packages installed in each workspace, by scope and listing ID, with the run that installed
   * them, which completes at once unless installs are held.
   */
  readonly #installations = new Map<
    string,
    {
      version: string;
      workflowInstanceId: string;
      declaration: MarketplacePackageDeclaration;
      files: Record<string, string>;
    }
  >();
  /** Workflow runs routes started, by workspace and instance ID. */
  readonly #runs = new Map<string, WorkflowRun>();
  /** Events fired into workspaces, in the order they arrived. */
  readonly #events: StoredEvent[] = [];
  /**
   * Each event type's state in a workspace, for types defined with a key path: each key's latest
   * event, by workspace, source, event type, and key.
   */
  readonly #eventStates = new Map<string, StoredEvent>();
  /** Install runs, by workflow instance ID. */
  readonly #installRuns = new Map<string, InstallRun>();
  /** Whether install runs wait for `finishInstalls`, and the runs waiting, in the order started. */
  #installsHeld = false;
  readonly #heldInstalls: (() => void)[] = [];
  /** Agents defined in each workspace, by scope and name. */
  readonly #agents = new Map<string, PiAgentDefinition>();
  /** Prompts agents received, in the order they arrived. */
  readonly #prompts: Prompt[] = [];
  /** What ledgers recorded of the app's allocated work; unallocated usage is not kept. */
  readonly #usage: AllocatedUsage[] = [];
  /** Agents someone stopped and nobody resumed since, by scope and name. */
  readonly #stoppedAgents = new Set<string>();
  /** The tickets opening agents' sockets, and whose they are. */
  readonly #watchTickets = new Map<
    string,
    { scope: string; agentName: string; prompter: Principal }
  >();
  /** Agents' conversations before their active context, oldest first, by scope and name. */
  readonly #histories = new Map<string, readonly { id: number }[]>();
  /** Who read agents' earlier history, in the order they read it. */
  readonly #historyReads: { scope: string; agentName: string; reader: Principal }[] = [];
  readonly #realtimeTickets: {
    scope: string;
    transcriber: Principal;
    allocation: BackofficeAllocationRequest | null;
  }[] = [];
  /**
   * Blobs one scope shares with another, by share ID; revoking the share deletes it. The app
   * shares no folders, so neither does this fake.
   */
  readonly #shares = new Map<string, Share>();
  /** Shares scopes accepted, by the accepting scope and the name they mount the share under. */
  readonly #acceptedShares = new Map<string, AcceptedShare>();
  #reachable = true;
  /** Provisioning operations whose next response is lost after Backoffice did the work. */
  readonly #failNextResponse = new Set<string>();
  /** Operations whose next request is lost before it reaches Backoffice. */
  readonly #failNextRequest = new Set<string>();
  /** Operations every request for fails before reaching Backoffice, until restored. */
  readonly #failingRequests = new Set<string>();
  /** How many requests for each scoped operation reached Backoffice. */
  readonly #operationCounts = new Map<string, number>();
  /** What happens elsewhere while Backoffice works on the next request for an operation. */
  readonly #beforeNextAnswer = new Map<string, () => Promise<void>>();
  /** What happens elsewhere after Backoffice answered the next request, before the answer arrives. */
  readonly #beforeNextDelivery = new Map<string, () => Promise<void>>();

  constructor({ origin, app }: { origin: string; app: FakeBackofficeApp }) {
    this.origin = origin;
    this.#app = app;
    // Each Backoffice its own secret, as each deployment's: the app holds on to the tokens one
    // issued, which another would not accept.
    this.client = { id: app.slug, secret: randomToken() };
    this.appId = `${app.slug}-app`;
    this.#redirectUri = `${app.origin}${app.callbackPath}`;
  }

  /**
   * The person at Backoffice's sign-in page enters `email` and the code emailed to them, and
   * returns to the app. A first-party app's sign-in creates their account the first time and
   * records their consent without asking; a third-party app's needs an existing account, whose
   * owner approves the consent page. Returns the app's callback URL.
   */
  completeSignIn(authorizationUrl: string, email: string): string {
    const url = this.#authorizationRequest(authorizationUrl);
    let user = this.#userByEmail(email);
    if (!user) {
      if (this.#app.trust.kind === "third-party") {
        throw new Error(
          `Backoffice has no user ${email}; a third-party app cannot sign people up.`,
        );
      }
      user = this.#createUser(email);
    }
    this.#consents.add(user.id);
    const code = randomToken();
    this.#codes.set(code, { userId: user.id, challenge: url.searchParams.get("code_challenge")! });
    const callback = new URL(this.#redirectUri);
    callback.searchParams.set("code", code);
    callback.searchParams.set("state", url.searchParams.get("state")!);
    return callback.toString();
  }

  /**
   * The person signed in as `email` denies a third-party app on the consent page. Returns the app's
   * callback URL, which carries the denial.
   */
  denySignIn(authorizationUrl: string, email: string): string {
    if (this.#app.trust.kind === "first-party") {
      throw new Error("Backoffice asks no consent for a first-party app.");
    }
    const url = this.#authorizationRequest(authorizationUrl);
    this.userId(email);
    const callback = new URL(this.#redirectUri);
    callback.searchParams.set("error", "access_denied");
    callback.searchParams.set("state", url.searchParams.get("state")!);
    return callback.toString();
  }

  #authorizationRequest(authorizationUrl: string): URL {
    const url = new URL(authorizationUrl);
    assertEqual(url.origin + url.pathname, `${this.origin}/api/auth/oauth2/authorize`);
    assertEqual(url.searchParams.get("client_id"), this.client.id);
    assertEqual(url.searchParams.get("redirect_uri"), this.#redirectUri);
    assertEqual(url.searchParams.get("code_challenge_method"), "S256");
    return url;
  }

  /**
   * `email`, an owner or admin of the organization at `organization`, approves installing the app
   * there on the install page the app sent them to, granting `grantedPermissions` of what it
   * requests. Installing again where it is active changes the grants; after an uninstall it starts
   * a new activation, linked to nothing. Returns the app's `redirect_uri`, with the code it claims.
   */
  completeInstall(
    installUrl: string,
    input: { email: string; organization: string; grantedPermissions: Permission[] },
  ): string {
    const request = this.#installRequest(installUrl);
    const organization = this.#organizationBySlug(input.organization);
    const roles = organization.members.get(this.userId(input.email))?.roles ?? [];
    if (!roles.some((role) => MANAGING_ROLES.has(role))) {
      throw new Error(`${input.email} does not own or administer ${organization.slug}.`);
    }
    const requested =
      this.#app.trust.kind === "third-party" ? this.#app.trust.requestedPermissions : [];
    const unrequested = input.grantedPermissions.filter(
      (granted) => !requested.some((permission) => isDeepStrictEqual(permission, granted)),
    );
    if (unrequested.length > 0) {
      throw new Error(`The app does not request ${JSON.stringify(unrequested)}.`);
    }
    const current = organization.installation;
    organization.installation =
      current?.status === "active"
        ? { ...current, grantedPermissions: input.grantedPermissions }
        : {
            status: "active",
            activation: (current?.activation ?? 0) + 1,
            grantedPermissions: input.grantedPermissions,
            externalAccount: null,
          };
    const code = randomToken();
    this.#installCodes.set(code, {
      organizationId: organization.id,
      activation: organization.installation.activation,
      expiresAt: Date.now() + 5 * 60_000,
    });
    request.redirect.searchParams.set("code", code);
    request.redirect.searchParams.set("state", request.state);
    return request.redirect.toString();
  }

  /** The person on the install page cancels. Returns the app's `redirect_uri`, with the refusal. */
  cancelInstall(installUrl: string): string {
    const request = this.#installRequest(installUrl);
    request.redirect.searchParams.set("error", "access_denied");
    request.redirect.searchParams.set("state", request.state);
    return request.redirect.toString();
  }

  #installRequest(installUrl: string): { redirect: URL; state: string } {
    const url = new URL(installUrl);
    assertEqual(url.origin + url.pathname, `${this.origin}/backoffice/apps/install`);
    assertEqual(url.searchParams.get("client_id"), this.client.id);
    const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
    // As in Backoffice, the install page returns only to an origin the client registered.
    assertEqual(redirect.origin, this.#app.origin);
    const state = url.searchParams.get("state");
    if (!state) {
      throw new Error("The install page needs the app's state.");
    }
    return { redirect, state };
  }

  /** The app's installation in the organization at `slug`, as Backoffice holds it. */
  installation(slug: string): Installation | null {
    return structuredClone(this.#organizationBySlug(slug).installation);
  }

  /** The events apps fired into the organization at `slug`, oldest first, and who fired each. */
  events(slug: string): {
    eventType: string;
    payload: Record<string, unknown>;
    /** The email of the person it was fired as, or `installation` for the app itself. */
    firedBy: string;
  }[] {
    const scope = `${backofficeScopePathSegment({
      kind: "org",
      orgId: this.#organizationBySlug(slug).id,
      jurisdiction: null,
    })} `;
    return this.#events
      .filter((event) => event.scope === scope)
      .map((event) => ({
        eventType: event.eventType,
        payload: event.payload,
        firedBy: event.firedBy.kind === "backoffice" ? "backoffice" : this.#who(event.firedBy),
      }));
  }

  /** Someone who already has a Backoffice account, e.g. one they signed up for in Backoffice. */
  addUser(user: { email: string; name: string }): void {
    const created = { id: crypto.randomUUID(), ...user };
    this.#users.set(created.id, created);
  }

  userId(email: string): string {
    const user = this.#userByEmail(email);
    if (!user) {
      throw new Error(`Backoffice has no user ${email}.`);
    }
    return user.id;
  }

  /** The organization Backoffice holds for one of the app's workspaces. */
  organization(slug: string): {
    id: string;
    name: string;
    members: Map<string, Role[]>;
    projects: string[];
  } {
    const organization = this.#organizationBySlug(slug);
    return {
      id: organization.id,
      name: organization.name,
      projects: [...organization.projects.values()].map(({ name }) => name),
      members: new Map(
        [...organization.members].map(([userId, { roles }]) => [
          this.#users.get(userId)!.email,
          roles,
        ]),
      ),
    };
  }

  /** The person withdraws the app's authorization in Backoffice; their tokens stop working. */
  revokeAuthorization(email: string): void {
    const userId = this.userId(email);
    this.#consents.delete(userId);
    for (const [token, principal] of this.#accessTokens) {
      if (principal.kind === "user" && principal.userId === userId) {
        this.#accessTokens.delete(token);
      }
    }
    for (const [token, owner] of this.#refreshTokens) {
      if (owner === userId) {
        this.#refreshTokens.delete(token);
      }
    }
  }

  /** A Backoffice without email delivery, as a local one usually is, fails to send emails. */
  setEmailConfigured(configured: boolean): void {
    this.#emailConfigured = configured;
  }

  /** While Backoffice is unreachable, every request fails as a network failure does. */
  setReachable(reachable: boolean): void {
    this.#reachable = reachable;
  }

  /** Install runs started from now on run until `finishInstalls`, as a busy Backoffice's do. */
  holdInstalls(): void {
    this.#installsHeld = true;
  }

  /** The held install runs finish, in the order they started, and later ones complete at once. */
  finishInstalls(): void {
    this.#installsHeld = false;
    for (const finish of this.#heldInstalls.splice(0)) {
      finish();
    }
  }

  /** Backoffice does the next `operationId` it is asked to, but the app never hears the answer. */
  failNextResponse(operationId: string): void {
    this.#failNextResponse.add(operationId);
  }

  /** How many requests for the scoped operation `operationId` reached Backoffice. */
  operationCount(operationId: string): number {
    return this.#operationCounts.get(operationId) ?? 0;
  }

  /** The next request for `operationId` fails as a network failure does, before Backoffice sees it. */
  failNextRequest(operationId: string): void {
    this.#failNextRequest.add(operationId);
  }

  /**
   * Every request for `operationId` fails as a network failure does, before Backoffice sees it,
   * until the returned function is called.
   */
  failRequests(operationId: string): () => void {
    this.#failingRequests.add(operationId);
    return () => {
      this.#failingRequests.delete(operationId);
    };
  }

  /**
   * `happen` runs while Backoffice works on the next request for `operationId`, before it answers,
   * e.g. an agent answering while the app asks how far it got.
   */
  beforeNextAnswer(operationId: string, happen: () => Promise<void>): void {
    this.#beforeNextAnswer.set(operationId, happen);
  }

  /**
   * `happen` runs after Backoffice answered the next request for `operationId`, before the answer
   * reaches the caller, e.g. a newer request overtaking a slow one.
   */
  beforeNextDelivery(operationId: string, happen: () => Promise<void>): void {
    this.#beforeNextDelivery.set(operationId, happen);
  }

  /** Whether an agent's conversation started: its first prompt starts it, but not a subagent's. */
  #provisioned(scope: string, agentName: string): boolean {
    return this.#prompts.some(
      (prompt) => prompt.scope === scope && prompt.agentName === agentName && !prompt.subagent,
    );
  }

  /** The declarations of the packages installed in a workspace, by its key. */
  #declarationsIn(scope: string): MarketplacePackageDeclaration[] {
    return [...this.#installations].flatMap(([key, { declaration }]) =>
      key.startsWith(scope) ? [declaration] : [],
    );
  }

  /** Keeps the event as its key's latest, when an installed package defines its type with a key path. */
  #keepEventState(event: StoredEvent): void {
    const definition = this.#declarationsIn(event.scope)
      .flatMap(({ eventDefinitions }) => eventDefinitions)
      .find(({ source, eventType }) => source === event.source && eventType === event.eventType);
    if (!definition?.keyPath) {
      return;
    }
    const stateKey = String(readPath(event.payload, definition.keyPath));
    const id = `${event.scope}|${event.source}|${event.eventType}|${stateKey}`;
    const latest = this.#eventStates.get(id);
    if (!latest || latest.occurredAt <= event.occurredAt) {
      this.#eventStates.set(id, event);
    }
  }

  /** The packages installed in a workspace, by its key. */
  #installedIn(scope: string) {
    return [...this.#installations].flatMap(([key, installation]) =>
      key.startsWith(scope) ? [installation] : [],
    );
  }

  /**
   * Runs the installed packages' routes the event matches. The fake knows the actions the app's
   * packages declare: starting a run of a package's workflow, and sending a run an event.
   */
  #routeEvent(event: StoredEvent): void {
    for (const { declaration, files } of this.#installedIn(event.scope)) {
      for (const route of declaration.routes) {
        const { trigger, action } = route;
        if (
          trigger.kind !== "event" ||
          trigger.source !== event.source ||
          trigger.eventType !== event.eventType ||
          (trigger.matcher !== null && !matches(trigger.matcher, event))
        ) {
          continue;
        }
        if (action.kind === "start_workflow") {
          const instanceId = render(action.instanceIdTemplate, event);
          const script = files[action.workflowScriptPath];
          if (script === undefined) {
            throw new Error(`The package has no workflow ${action.workflowScriptPath}.`);
          }
          this.#startRun(event, instanceId, script, { kind: "route", routeId: route.id });
        } else if (action.kind === "send_workflow_event") {
          if (action.target.kind !== "instance_id") {
            throw new Error("The fake Backoffice sends events to runs by instance ID only.");
          }
          const run = this.#runs.get(`${event.scope}|${render(action.target.template, event)}`);
          run?.inbox.push({ type: action.eventType, payload: event });
          this.#deliver(run);
        } else {
          throw new Error(`The fake Backoffice runs no ${action.kind} routes.`);
        }
      }
    }
  }

  /**
   * Starts a run of a package's workflow script, unless the instance ID has one, as Backoffice's
   * routes keep a run that exists. Its steps run at once; a wait holds the run until a route sends
   * the event it waits for. The script calls `pi` as the route that started it.
   */
  #startRun(event: StoredEvent, instanceId: string, script: string, prompter: Principal): void {
    const id = `${event.scope}|${instanceId}`;
    if (this.#runs.has(id)) {
      return;
    }
    const run: WorkflowRun = {
      status: "running",
      output: null,
      error: null,
      inbox: [],
      waiting: null,
    };
    this.#runs.set(id, run);
    const pi = {
      submitPrompt: (input: {
        agentName: string;
        requestId: string;
        content: string;
        subagent: boolean;
      }) =>
        this.#submitPrompt(event.scope, {
          ...input,
          whenBusy: null,
          whenPaused: null,
          prompter,
          // The run's work is for whom the event that started it was.
          allocation: event.allocation,
        }),
      getPrompt: ({ agentName, requestId }: { agentName: string; requestId: string }) =>
        this.#prompts.find(
          (prompt) =>
            prompt.scope === event.scope &&
            prompt.agentName === agentName &&
            prompt.requestId === requestId,
        )?.status ?? null,
    };
    const step = {
      do: async (_name: string, callback: () => Promise<unknown>) => await callback(),
      waitForEvent: (_name: string, { type }: { type: string }) =>
        new Promise((resolve) => {
          run.status = "waiting";
          run.waiting = { type, resolve };
          this.#deliver(run);
        }),
    };
    // The script is the package's module, whose default export is its definition, run as Backoffice
    // runs it, with its globals.
    // oxlint-disable-next-line typescript/no-implied-eval -- runs the package's own workflow script
    const definition = new Function(
      "defineWorkflow",
      "pi",
      script.replace("export default ", "return "),
    )(
      (_options: unknown, body: (event: unknown, step: unknown) => Promise<unknown>) => body,
      pi,
    ) as (event: unknown, step: unknown) => Promise<unknown>;
    definition({ instanceId, payload: event.payload }, step).then(
      (output) => {
        run.status = "complete";
        run.output = output;
      },
      (error: unknown) => {
        run.status = "errored";
        run.error = error instanceof Error ? error.message : String(error);
      },
    );
  }

  /** Hands a waiting run the first event of the type it waits for. */
  #deliver(run: WorkflowRun | undefined): void {
    const waiting = run?.waiting;
    if (!run || !waiting) {
      return;
    }
    const index = run.inbox.findIndex(({ type }) => type === waiting.type);
    if (index === -1) {
      return;
    }
    const [event] = run.inbox.splice(index, 1);
    run.status = "running";
    run.waiting = null;
    waiting.resolve(event);
  }

  /** Queues a prompt for an agent, once per request ID. */
  #submitPrompt(
    scope: string,
    input: Pick<
      Prompt,
      | "agentName"
      | "requestId"
      | "content"
      | "subagent"
      | "whenBusy"
      | "whenPaused"
      | "prompter"
      | "allocation"
    >,
  ): { requestId: string; status: "queued" } {
    if (!this.#agents.has(`${scope}${input.agentName}`)) {
      throw new ApiError("not_found", `No agent in this scope is named '${input.agentName}'.`);
    }
    if (input.whenPaused === "resume") {
      this.#stoppedAgents.delete(`${scope}${input.agentName}`);
    }
    // An agent queues a request ID once.
    if (
      !this.#prompts.some(
        (prompt) =>
          prompt.scope === scope &&
          prompt.agentName === input.agentName &&
          prompt.requestId === input.requestId,
      )
    ) {
      this.#prompts.push({
        scope,
        ...input,
        status: { requestId: input.requestId, status: "queued" },
        activity: { tools: [], omitted: 0 },
      });
    }
    return { requestId: input.requestId, status: "queued" };
  }

  /**
   * A run a route started in one of the organization's projects, or in the organization's own
   * workspace when `project` is null, once its steps ran as far as they can: how it stands, and its
   * output once complete.
   */
  async workflowRun(
    slug: string,
    project: string | null,
    instanceId: string,
  ): Promise<Pick<WorkflowRun, "status" | "output" | "error"> | null> {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    const run = this.#runs.get(`${this.#workspaceKey(slug, project, "")}|${instanceId}`);
    return run ? { status: run.status, output: run.output, error: run.error } : null;
  }

  /**
   * An event type's state in one of the organization's projects, or its own workspace when
   * `project` is null: each key's latest event's payload, by key.
   */
  eventStates(slug: string, project: string | null, eventType: string): Map<string, unknown> {
    const prefix = `${this.#workspaceKey(slug, project, "")}|app:${this.appId}|${eventType}|`;
    return new Map(
      [...this.#eventStates]
        .filter(([id]) => id.startsWith(prefix))
        .map(([id, event]) => [id.slice(prefix.length), event.payload]),
    );
  }

  /**
   * The packages installed in the workspace of one of the organization's projects, or in its own
   * when `project` is null.
   */
  installedPackages(
    slug: string,
    project: string | null,
  ): { listingId: string; version: string }[] {
    const prefix = this.#workspaceKey(slug, project, "");
    return [...this.#installations].flatMap(([key, { version }]) =>
      key.startsWith(prefix) ? [{ listingId: key.slice(prefix.length), version }] : [],
    );
  }

  /**
   * The agents defined in the workspace of one of the organization's projects, or in its own when
   * `project` is null.
   */
  agents(slug: string, project: string | null): PiAgentDefinition[] {
    const prefix = this.#workspaceKey(slug, project, "");
    return [...this.#agents].flatMap(([key, agent]) => (key.startsWith(prefix) ? [agent] : []));
  }

  /**
   * The prompts the agents of one of the organization's projects received, or of its own workspace
   * when `project` is null, oldest first.
   */
  prompts(
    slug: string,
    project: string | null,
  ): {
    agentName: string;
    requestId: string;
    content: string;
    subagent: boolean;
    whenBusy: string | null;
    whenPaused: string | null;
    /** The email of the user who prompted, or `installation` for the app itself. */
    prompter: string;
    allocation: BackofficeAllocationRequest | null;
    status: string;
  }[] {
    const scope = this.#workspaceKey(slug, project, "");
    return this.#prompts
      .filter((prompt) => prompt.scope === scope)
      .map((prompt) => ({
        agentName: prompt.agentName,
        requestId: prompt.requestId,
        content: prompt.content,
        subagent: prompt.subagent,
        whenBusy: prompt.whenBusy,
        whenPaused: prompt.whenPaused,
        prompter: this.#who(prompt.prompter),
        allocation: prompt.allocation,
        status: prompt.status.status,
      }));
  }

  /**
   * The prompts subagents of the agents of one of the organization's projects received, oldest
   * first, as `prompts` gives them: each runs one request.
   */
  subagentPrompts(slug: string, project: string): ReturnType<FakeBackoffice["prompts"]> {
    return this.prompts(slug, project).filter((prompt) => prompt.subagent);
  }

  /** Whether someone stopped one of the agents of a project of the organization, and nobody resumed it. */
  agentStopped(slug: string, project: string, agentName: string): boolean {
    return this.#stoppedAgents.has(this.#workspaceKey(slug, project, agentName));
  }

  /**
   * The agent a ticket opens the socket of in one of the organization's projects, and who asked for
   * it, as `prompts` names them; null for no ticket Backoffice issued there.
   */
  watchTicket(
    slug: string,
    project: string,
    ticket: string,
  ): { agentName: string; watcher: string } | null {
    const issued = this.#watchTickets.get(ticket);
    return issued?.scope === this.#workspaceKey(slug, project, "")
      ? { agentName: issued.agentName, watcher: this.#who(issued.prompter) }
      : null;
  }

  /** Gives an agent in one of the organization's projects history before its active context. */
  setHistory(
    slug: string,
    project: string,
    agentName: string,
    entries: readonly { id: number }[],
  ): void {
    this.#histories.set(this.#workspaceKey(slug, project, agentName), entries);
  }

  /** Who read the earlier history of agents in one of the organization's projects, as `prompts` names them. */
  historyReaders(slug: string, project: string): { agentName: string; reader: string }[] {
    const scope = this.#workspaceKey(slug, project, "");
    return this.#historyReads
      .filter((read) => read.scope === scope)
      .map((read) => ({ agentName: read.agentName, reader: this.#who(read.reader) }));
  }

  /**
   * Who asked for Reson8 realtime tickets in one of the organization's projects, as `prompts`
   * names them, and the allocation Backoffice bills the streams they open to.
   */
  transcribers(
    slug: string,
    project: string,
  ): { transcriber: string; allocation: BackofficeAllocationRequest | null }[] {
    const scope = this.#workspaceKey(slug, project, "");
    return this.#realtimeTickets
      .filter((ticket) => ticket.scope === scope)
      .map((ticket) => ({
        transcriber: this.#who(ticket.transcriber),
        allocation: ticket.allocation,
      }));
  }

  /**
   * The agent answering the prompt submitted as `requestId` used `nanoUsd` of AI on its turns, which
   * the ledger of the organization it runs in records for the prompt's allocation, as Backoffice
   * does: as AI cost, and as cost of agents' turns.
   */
  useAi(requestId: string, nanoUsd: bigint): void {
    const prompt = this.#prompts.find((candidate) => candidate.requestId === requestId);
    if (!prompt) {
      throw new Error(`No agent received prompt ${requestId}.`);
    }
    if (prompt.allocation === null) {
      return;
    }
    const owner = backofficeScopeRootOwner(parseBackofficeScopePathSegment(prompt.scope.trim()));
    if (owner?.kind !== "org") {
      throw new Error("The fake Backoffice keeps ledgers of organizations only.");
    }
    this.#usage.push({
      organizationId: owner.orgId,
      allocation: prompt.allocation,
      period: new Date().toISOString().slice(0, 7),
      nanoUsd,
    });
  }

  /** `billing.allocations.branch` in the organization's ledger. */
  #readUsage(organizationId: string, operationId: string, body: unknown): Response {
    if (operationId !== "billing.allocations.branch") {
      throw new ApiError("not_found", `Operation '${operationId}' is not available here.`);
    }
    return respond(
      "billing.allocations.branch",
      body,
      ({ axis, path, periods, children: { periods: childPeriods, limit } }) => {
        // The usage under the node, with the segment of the child it is in; null for its own.
        const under = this.#usage.flatMap((usage) => {
          const allocated = usage.allocation.paths[axis];
          return usage.organizationId === organizationId &&
            allocated !== undefined &&
            path.every((segment, index) => allocated[index] === segment)
            ? [{ ...usage, child: allocated[path.length] ?? null }]
            : [];
        });
        // Each charge is an agent's turn, as `useAi` records them.
        const cost = (usages: readonly AllocatedUsage[], period: string) => {
          const nanoUsd = usages
            .filter((usage) => usage.period === period)
            .reduce((sum, usage) => sum + usage.nanoUsd, 0n)
            .toString();
          return {
            total: nanoUsd,
            agents: nanoUsd,
            models: "0",
            workersAi: "0",
            webSearch: "0",
            uncategorized: "0",
            transcription: { audioMs: "0", nanoEur: "0" },
          };
        };
        const spent = (child: string, period: string) =>
          under
            .filter((usage) => usage.child === child && usage.period === period)
            .reduce((sum, usage) => sum + usage.nanoUsd, 0n);
        // Costliest over the periods they are read in first, as Backoffice ranks them.
        const children = [...new Set(under.flatMap(({ child }) => child ?? []))]
          .filter((child) => childPeriods.some((period) => spent(child, period) > 0n))
          .sort((left, right) => {
            const [leftCost, rightCost] = [left, right].map((child) =>
              childPeriods.reduce((sum, period) => sum + spent(child, period), 0n),
            );
            return leftCost === rightCost
              ? left.localeCompare(right)
              : leftCost > rightCost
                ? -1
                : 1;
          });
        const others = new Set(children.slice(limit));
        return {
          periods: periods.map((period) => ({ period, cost: cost(under, period) })),
          own: childPeriods.map((period) => ({
            period,
            cost: cost(
              under.filter(({ child }) => child === null),
              period,
            ),
          })),
          otherChildren: {
            count: others.size,
            periods: childPeriods.map((period) => ({
              period,
              cost: cost(
                under.filter((usage) => usage.child !== null && others.has(usage.child)),
                period,
              ),
            })),
          },
          children: children.slice(0, limit).map((child) => ({
            segment: child,
            periods: childPeriods.map((period) => ({
              period,
              cost: cost(
                under.filter((usage) => usage.child === child),
                period,
              ),
            })),
          })),
        };
      },
    );
  }

  #who(principal: Principal): string {
    if (principal.kind === "user") {
      return this.#users.get(principal.userId)!.email;
    }
    return principal.kind === "route" ? `route ${principal.routeId}` : "installation";
  }

  /** The agent gets as far as `status` with the prompt submitted as `requestId`. */
  settlePrompt(
    requestId: string,
    status:
      | { status: "running" }
      | { status: "completed"; answer: string | null }
      | { status: "failed"; reason: string },
  ): void {
    const prompt = this.#prompts.find((candidate) => candidate.requestId === requestId);
    if (!prompt) {
      throw new Error(`No agent received prompt ${requestId}.`);
    }
    prompt.status = { requestId, ...status };
    // As in Backoffice, a turn that ends is recorded as a pi event, which routes may send on.
    if (status.status !== "running") {
      this.#routeEvent({
        scope: prompt.scope,
        firedBy: { kind: "backoffice" },
        id: crypto.randomUUID(),
        source: "pi",
        eventType: status.status === "completed" ? "turn.completed" : "turn.failed",
        subject: { agentName: prompt.agentName, requestId },
        payload: status.status === "failed" ? { reason: status.reason } : {},
        occurredAt: new Date().toISOString(),
        allocation: prompt.allocation,
      });
    }
  }

  /** The agent answering the prompt submitted as `requestId` has run `activity` so far. */
  reportActivity(requestId: string, activity: PiAgentActivity): void {
    const prompt = this.#prompts.find((candidate) => candidate.requestId === requestId);
    if (!prompt) {
      throw new Error(`No agent received prompt ${requestId}.`);
    }
    prompt.activity = activity;
  }

  /**
   * The shares one of the organization's projects accepted and may read, by name, with the key
   * prefix each opens: those whose sharing scope has not revoked them.
   */
  mountedShares(slug: string, project: string): { name: string; prefix: string }[] {
    const scope = this.#workspaceKey(slug, project, "");
    return [...this.#acceptedShares.values()].flatMap((accepted) => {
      const share = this.#shares.get(accepted.shareId);
      return accepted.scope === scope && share
        ? [{ name: accepted.name, prefix: share.prefix }]
        : [];
    });
  }

  /** The key prefixes one of the organization's projects shares and has not revoked. */
  standingShares(slug: string, project: string): string[] {
    const scope = this.#workspaceKey(slug, project, "");
    return [...this.#shares.values()].flatMap((share) =>
      `${backofficeScopePathSegment(share.from)} ` === scope ? [share.prefix] : [],
    );
  }

  organizationCount(): number {
    return this.#organizations.size;
  }

  /** The organization's pending invitations, with who sent them. */
  pendingInvitations(slug: string): { email: string; roles: Role[]; inviter: string }[] {
    return this.#pendingInvitations(this.#organizationBySlug(slug)).map((invitation) => ({
      email: invitation.email,
      roles: invitation.roles,
      inviter: this.#users.get(invitation.inviterId)!.email,
    }));
  }

  /** The bytes of one of the organization's projects' blobs, if it has one under `key`. */
  blob(slug: string, project: string, key: string): Uint8Array | undefined {
    return this.#blobs.get(this.#workspaceKey(slug, project, key))?.bytes;
  }

  /** The keys of every blob of one of the organization's projects. */
  blobKeys(slug: string, project: string): string[] {
    const prefix = this.#workspaceKey(slug, project, "");
    return [...this.#blobs.keys()].flatMap((key) =>
      key.startsWith(prefix) ? [key.slice(prefix.length)] : [],
    );
  }

  /** An owner changes things in Backoffice's own UI. */
  readonly admin = {
    /**
     * The administrator rotates the app's OAuth client secret, leaving the app the old one,
     * and revokes the tokens it issued the app with it.
     */
    rotateClientSecret: () => {
      this.client.secret = randomToken();
      this.admin.revokeAppTokens();
    },
    /** The administrator revokes the tokens Backoffice issued the app itself. */
    revokeAppTokens: () => {
      for (const [token, principal] of this.#accessTokens) {
        if (principal.kind === "app") {
          this.#accessTokens.delete(token);
        }
      }
    },
    /**
     * A member defines an agent in one of the organization's projects, or in its own workspace when
     * `project` is null.
     */
    defineAgent: (slug: string, project: string | null, definition: PiAgentDefinitionCreate) => {
      this.#agents.set(this.#workspaceKey(slug, project, definition.agentName), {
        ...definition,
        steward: { kind: "members" },
      });
    },
    /**
     * A member deletes an agent of one of the organization's projects, or of its own workspace when
     * `project` is null.
     */
    deleteAgent: (slug: string, project: string | null, agentName: string) => {
      this.#agents.delete(this.#workspaceKey(slug, project, agentName));
    },
    /**
     * Backoffice's administrator publishes a release in the app's Marketplace, as
     * `backoffice:connect` does. Published releases never change.
     */
    publishAppPackage: (input: {
      listingId: string;
      version: string;
      files: Record<string, string>;
    }) => {
      const release = `${input.listingId}@${input.version}`;
      const declaration = marketplacePackageDeclarationSchema.parse(
        JSON.parse(input.files[".marketplace/installation.json"] ?? "{}"),
      );
      const published = this.#appPackageFiles.get(release);
      if (published && !isDeepStrictEqual(published, input.files)) {
        throw new Error(`${release} is published with other files.`);
      }
      this.#appPackageFiles.set(release, input.files);
      this.#appPackages.set(release, declaration);
    },
    /**
     * A member uninstalls a package from a project, which deletes the agents it defines. As in
     * Backoffice, the app's packages are its own while it is installed: members uninstall it.
     */
    uninstallPackage: (slug: string, project: string, listingId: string) => {
      if (this.#organizationBySlug(slug).installation?.status === "active") {
        throw new Error(`${listingId} belongs to the app. Uninstall the app to remove it.`);
      }
      this.#installations.delete(this.#workspaceKey(slug, project, listingId));
      for (const [key, agent] of this.#agents) {
        if (
          key.startsWith(this.#workspaceKey(slug, project, "")) &&
          agent.steward.kind === "package" &&
          agent.steward.listingId === listingId
        ) {
          this.#agents.delete(key);
        }
      }
    },
    /** Someone replaces one of a project's blobs, or deletes it with null. */
    replaceBlob: (slug: string, project: string, key: string, bytes: Uint8Array | null) => {
      const blobKey = this.#workspaceKey(slug, project, key);
      if (bytes === null) {
        this.#blobs.delete(blobKey);
      } else {
        this.#blobs.set(blobKey, {
          bytes: new Uint8Array(bytes),
          contentType: "application/octet-stream",
          etag: crypto.randomUUID(),
        });
      }
    },
    /**
     * A global administrator creates an organization owned by these people, and installs a
     * first-party app there, as `backoffice:connect` does for the operators; owners install a
     * third-party app themselves, through the install page. Returns its ID.
     */
    createOrganization: (name: string, ownerEmails: string[]): string => {
      const now = new Date().toISOString();
      const slug = nextSlug(
        name,
        [...this.#organizations.values()].map(({ slug }) => slug),
      );
      const organization: Organization = {
        id: crypto.randomUUID(),
        externalId: `admin:${slug}`,
        name,
        slug,
        createdAt: now,
        members: new Map(
          ownerEmails.map((email) => [this.userId(email), { roles: ["owner"], joinedAt: now }]),
        ),
        managingOrganizationId: null,
        installation:
          this.#app.trust.kind === "first-party"
            ? firstPartyInstallation(1, { id: `admin:${slug}`, label: name })
            : null,
        projects: new Map(),
      };
      this.#organizations.set(organization.id, organization);
      return organization.id;
    },
    addMember: (slug: string, email: string, roles: Role[]) => {
      this.#organizationBySlug(slug).members.set(this.userId(email), {
        roles,
        joinedAt: new Date().toISOString(),
      });
    },
    removeMember: (slug: string, email: string) => {
      this.#organizationBySlug(slug).members.delete(this.userId(email));
    },
    setRoles: (slug: string, email: string, roles: Role[]) => {
      this.#organizationBySlug(slug).members.get(this.userId(email))!.roles = roles;
    },
    rename: (slug: string, name: string) => {
      this.#organizationBySlug(slug).name = name;
    },
    /**
     * A global administrator has the organization at `managerSlug` manage the one at `slug`, or
     * ends its management with null.
     */
    setManager: (slug: string, managerSlug: string | null) => {
      this.#organizationBySlug(slug).managingOrganizationId =
        managerSlug === null ? null : this.#organizationBySlug(managerSlug).id;
    },
    /** An owner uninstalls the app, which clears the account it was linked to. */
    uninstall: (slug: string) => {
      const organization = this.#organizationBySlug(slug);
      if (organization.installation?.status !== "active") {
        throw new Error(`The app is not installed in ${slug}.`);
      }
      organization.installation = {
        ...organization.installation,
        status: "uninstalled",
        grantedPermissions: [],
        externalAccount: null,
      };
    },
    /**
     * An owner installs a first-party app again, after uninstalling it, linked to the organization
     * the app provisioned as before. A third-party app is installed again through the install page.
     */
    reinstall: (slug: string) => {
      const organization = this.#organizationBySlug(slug);
      if (this.#app.trust.kind !== "first-party" || organization.installation === null) {
        throw new Error("Owners install a third-party app again through the install page.");
      }
      organization.installation = firstPartyInstallation(organization.installation.activation + 1, {
        id: organization.externalId,
        label: organization.name,
      });
    },
    /** A project made in Backoffice itself, which the app did not provision. */
    createProject: (slug: string, name: string) => {
      const organization = this.#organizationBySlug(slug);
      const project = { id: crypto.randomUUID(), slug: slugify(name), name };
      organization.projects.set(`backoffice:${project.id}`, project);
    },
  };

  /**
   * Backoffice calls the app's action endpoint at `endpointUrl` with `body`, as
   * `integrations.execute` does: for a member's agent, or for an automation as the installation,
   * in one of the organization's projects or, with `project` null, in the organization. Returns
   * the signed request.
   */
  async actionRequest(input: {
    endpointUrl: string;
    actor: { email: string } | "installation";
    organization: string;
    project: string | null;
    body: unknown;
  }): Promise<Request> {
    const organization = this.#organizationBySlug(input.organization);
    const installation = organization.installation;
    if (installation?.status !== "active" || installation.externalAccount === null) {
      throw new Error(
        `Backoffice calls the app's actions only where it is installed and claimed, not in ${organization.slug}.`,
      );
    }
    const actor: AppActionTokenClaims["actor"] =
      input.actor === "installation"
        ? { kind: "installation" }
        : { kind: "user", userId: this.userId(input.actor.email) };
    if (actor.kind === "user" && !this.#access(organization, actor.userId)) {
      throw new Error(`Backoffice runs no actions for an outsider in ${organization.slug}.`);
    }
    const orgScope = { kind: "org" as const, orgId: organization.id, jurisdiction: null };
    let scopeRestriction: AppActionTokenClaims["scopeRestriction"] = orgScope;
    if (input.project !== null) {
      const project = [...organization.projects.values()].find(
        ({ name }) => name === input.project,
      );
      if (!project) {
        throw new Error(`${organization.slug} has no project ${input.project}.`);
      }
      scopeRestriction = { kind: "project", owner: orgScope, projectId: project.id };
    }
    const body = JSON.stringify(input.body);
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      actor,
      installation: {
        appId: this.appId,
        activation: installation.activation,
        externalAccount: installation.externalAccount,
      },
      scopeRestriction,
      bodySha256: await appActionBodySha256(body),
    } satisfies Omit<AppActionTokenClaims, "iss" | "aud" | "iat" | "exp" | "jti" | "sub">)
      .setProtectedHeader({ alg: "ES256", kid: ACTION_SIGNING_KEY_ID })
      .setIssuer(BACKOFFICE_TOKEN_ISSUER)
      .setAudience(input.endpointUrl)
      .setSubject(actor.kind === "user" ? actor.userId : `app:${this.client.id}`)
      .setJti(randomToken())
      .setIssuedAt(now)
      .setExpirationTime(now + APP_ACTION_TOKEN_LIFETIME_SECONDS)
      .sign((await actionSigningKey).privateKey);
    return new Request(input.endpointUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.#reachable) {
      throw new TypeError("fetch failed");
    }
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/auth/oauth2/token") {
        return await this.#token(request);
      }
      if (url.pathname === "/api/auth/oauth2/userinfo") {
        return this.#userInfo(request);
      }
      if (url.pathname === "/api/auth/jwks") {
        const publicJwk = await exportJWK((await actionSigningKey).publicKey);
        return Response.json({
          keys: [{ ...publicJwk, kid: ACTION_SIGNING_KEY_ID, alg: "ES256", use: "sig" }],
        });
      }
      if (url.pathname === "/api/backoffice/execution-token") {
        return await this.#executionToken(request);
      }
      if (url.pathname === "/api/backoffice/app-installations/claim") {
        return await this.#claim(request);
      }
      // Presigned storage URLs, which hold their authority: no credential.
      const storage = /^\/storage\/(uploads|downloads)\/([^/]+)$/u.exec(url.pathname);
      if (storage) {
        return await this.#storage(request, storage[1] === "uploads", storage[2]);
      }
      const provisioning = /^\/api\/v0\/provisioning\/([^/]+)$/u.exec(url.pathname);
      if (provisioning) {
        const response = await this.#provision(request, provisioning[1]);
        if (this.#failNextResponse.delete(provisioning[1])) {
          throw new TypeError("fetch failed");
        }
        return response;
      }
      const operation = /^\/api\/v0\/scopes\/([^/]+)\/([^/]+)$/u.exec(url.pathname);
      if (operation) {
        if (this.#failNextRequest.delete(operation[2]) || this.#failingRequests.has(operation[2])) {
          throw new TypeError("fetch failed");
        }
        this.#operationCounts.set(operation[2], this.operationCount(operation[2]) + 1);
        const happen = this.#beforeNextAnswer.get(operation[2]);
        this.#beforeNextAnswer.delete(operation[2]);
        await happen?.();
        const response = await this.#operate(request, operation[1], operation[2]);
        if (this.#failNextResponse.delete(operation[2])) {
          throw new TypeError("fetch failed");
        }
        const delivery = this.#beforeNextDelivery.get(operation[2]);
        this.#beforeNextDelivery.delete(operation[2]);
        await delivery?.();
        return response;
      }
      throw new ApiError("not_found", `Backoffice does not serve ${url.pathname}.`);
    } catch (error) {
      if (error instanceof ApiError) {
        return Response.json(
          { error: { code: error.code, message: error.message } },
          { status: BACKOFFICE_API_ERROR_STATUS[error.code] },
        );
      }
      throw error;
    }
  }

  /**
   * The app's server links an installation an owner approved on the install page to one of its own
   * accounts: the code proves the approval, the client-credentials token proves the app.
   */
  async #claim(request: Request): Promise<Response> {
    const refuse = (status: number, error: BackofficeAppInstallationClaimError) =>
      Response.json(backofficeAppInstallationClaimErrorSchema.parse(error), { status });
    if (this.#accessTokens.get(bearer(request))?.kind !== "app") {
      return refuse(401, {
        error: "authentication_failed",
        message: "A client-credentials bearer token is required.",
      });
    }
    const input = backofficeAppInstallationClaimRequestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) {
      return refuse(400, {
        error: "invalid_request",
        message: "The body must contain a code and an externalAccount with an id and label.",
      });
    }
    const code = this.#installCodes.get(input.data.code);
    if (!code || code.expiresAt <= Date.now()) {
      return refuse(400, {
        error: "invalid_code",
        message: "The installation code is invalid for this app.",
      });
    }
    const organization = this.#organizations.get(code.organizationId)!;
    const installation = organization.installation;
    if (installation?.status !== "active") {
      return refuse(409, {
        error: "app_installation_inactive",
        message: "Backoffice app is not installed here.",
      });
    }
    if (installation.activation !== code.activation) {
      return refuse(409, {
        error: "app_installation_activation_stale",
        message: "Backoffice app was reinstalled since this installation was approved.",
      });
    }
    if (
      installation.externalAccount !== null &&
      installation.externalAccount.id !== input.data.externalAccount.id
    ) {
      return refuse(409, {
        error: "app_installation_already_claimed",
        message:
          "Backoffice app installation is already linked to another account; uninstall it first.",
      });
    }
    installation.externalAccount = input.data.externalAccount;
    return Response.json(
      backofficeAppInstallationClaimResultSchema.parse({
        id: `installation-${organization.id}`,
        appId: this.appId,
        owner: { kind: "org", orgId: organization.id, jurisdiction: null },
        grantedPermissions: installation.grantedPermissions,
        resourceScope: { kind: "owner" },
        externalAccount: installation.externalAccount,
        activation: installation.activation,
      }),
    );
  }

  async #storage(request: Request, upload: boolean, token: string): Promise<Response> {
    if (upload && request.method === "PUT") {
      const pending = this.#uploads.get(token);
      if (!pending || request.headers.get("content-type") !== pending.contentType) {
        return new Response(null, { status: 403 });
      }
      pending.bytes = new Uint8Array(await request.arrayBuffer());
      return new Response(null, { status: 200 });
    }
    const blobKey = upload ? undefined : this.#downloads.get(token);
    const blob = blobKey === undefined ? undefined : this.#blobs.get(blobKey);
    if (request.method !== "GET" || blobKey === undefined) {
      return new Response(null, { status: 403 });
    }
    return blob
      ? new Response(blob.bytes, { headers: { "Content-Type": blob.contentType } })
      : new Response(null, { status: 404 });
  }

  #blobOf(key: string, blob: StoredBlob) {
    return {
      key,
      sizeBytes: blob.bytes.byteLength,
      contentType: blob.contentType,
      etag: blob.etag,
    };
  }

  async #token(request: Request): Promise<Response> {
    const basic = /^Basic (.+)$/u.exec(request.headers.get("authorization") ?? "");
    const [clientId, clientSecret] = atob(basic?.[1] ?? "").split(":");
    if (clientId !== this.client.id || clientSecret !== this.client.secret) {
      return Response.json({ error: "invalid_client" }, { status: 401 });
    }
    const form = new URLSearchParams(await request.text());
    switch (form.get("grant_type")) {
      case "authorization_code": {
        const code = this.#codes.get(form.get("code") ?? "");
        this.#codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        if (
          !code ||
          base64url(createHash("sha256").update(verifier).digest()) !== code.challenge ||
          form.get("redirect_uri") !== this.#redirectUri
        ) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        return this.#issueUserTokens(code.userId);
      }
      case "refresh_token": {
        const userId = this.#refreshTokens.get(form.get("refresh_token") ?? "");
        if (!userId || !this.#consents.has(userId)) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        return this.#issueUserTokens(userId);
      }
      case "client_credentials": {
        const accessToken = randomToken();
        this.#accessTokens.set(accessToken, { kind: "app" });
        return Response.json({ access_token: accessToken, token_type: "Bearer", expires_in: 3600 });
      }
      case null:
      default:
        return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
    }
  }

  #issueUserTokens(userId: string): Response {
    const accessToken = randomToken();
    const refreshToken = randomToken();
    this.#accessTokens.set(accessToken, { kind: "user", userId });
    this.#refreshTokens.set(refreshToken, userId);
    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: 3600,
      scope: "openid profile email offline_access backoffice",
    });
  }

  #userInfo(request: Request): Response {
    const principal = this.#accessTokens.get(bearer(request));
    if (principal?.kind !== "user") {
      return new Response(null, { status: 401 });
    }
    const user = this.#users.get(principal.userId)!;
    return Response.json({
      sub: user.id,
      name: user.name,
      email: user.email,
      email_verified: true,
      picture: null,
    });
  }

  /**
   * An app credential for one organization, as Backoffice issues it: the app must be
   * installed there, and a user's credential needs the user to act there now, as a member or a
   * member of the organization managing it.
   */
  async #executionToken(request: Request): Promise<Response> {
    const principal = this.#accessTokens.get(bearer(request));
    if (!principal) {
      throw new ApiError("authentication_failed", "A valid OAuth bearer token is required.");
    }
    const { scope } = z.object({ scope: backofficeContextScopeSchema }).parse(await request.json());
    const organizationId =
      scope.kind === "org"
        ? scope.orgId
        : scope.kind === "project" && scope.owner.kind === "org"
          ? scope.owner.orgId
          : null;
    if (organizationId === null) {
      return scopeUnavailable("The app only works in organizations and their projects.");
    }
    const organization = this.#organizations.get(organizationId);
    if (organization?.installation?.status !== "active") {
      return scopeUnavailable("This app is not installed by the requested scope's owner.");
    }
    if (
      scope.kind === "project" &&
      ![...organization.projects.values()].some(({ id }) => id === scope.projectId)
    ) {
      return scopeUnavailable("The organization has no such project.");
    }
    if (principal.kind === "user" && !this.#access(organization, principal.userId)) {
      return scopeUnavailable("You are not a member of this organization or of its manager.");
    }
    const accessToken = randomToken();
    this.#executionTokens.set(accessToken, {
      principal,
      scope,
      organizationId: organization.id,
      activation: organization.installation.activation,
    });
    return Response.json({
      accessToken,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      scope,
      installation: {
        appId: this.appId,
        activation: organization.installation.activation,
        externalAccount: organization.installation.externalAccount,
      },
    });
  }

  async #operate(request: Request, scopeSegment: string, operationId: string): Promise<Response> {
    const credential = this.#executionTokens.get(bearer(request));
    if (!credential) {
      throw new ApiError("authentication_failed", "The execution credential is invalid.");
    }
    const scope = parseBackofficeScopePathSegment(scopeSegment);
    if (backofficeScopePathSegment(scope) !== backofficeScopePathSegment(credential.scope)) {
      throw new ApiError("forbidden", "The credential is bound to another scope.");
    }
    const organization = this.#organizations.get(credential.organizationId)!;
    const installation = organization.installation;
    if (installation?.status !== "active" || installation.activation !== credential.activation) {
      throw new ApiError("authentication_failed", "The installation is no longer active.");
    }
    const { principal } = credential;
    const member = principal.kind === "user" ? this.#access(organization, principal.userId) : null;
    const body = request.headers.get("content-type") ? await request.json() : undefined;
    const allocationHeader = request.headers.get(BACKOFFICE_ALLOCATION_HEADER);
    const allocation =
      allocationHeader === null
        ? null
        : backofficeAllocationRequestSchema.parse(JSON.parse(allocationHeader));
    if (operationId === "events.fire") {
      if (principal.kind === "user" && !member) {
        throw new ApiError("forbidden", "You no longer act in this organization.");
      }
      return this.#fireEvent(scope, body, principal, installation, allocation);
    }
    // As in Backoffice, an installed app reads the usage it allocated, as itself; members are
    // denied it.
    if (operationId.startsWith("billing.")) {
      if (principal.kind !== "app") {
        throw new ApiError("forbidden", "Only the installation reads the usage it allocated.");
      }
      return this.#readUsage(organization.id, operationId, body);
    }
    // The installation works in the projects it was installed for, as a member does, and in the
    // organization's own workspace.
    if (
      (scope.kind === "project" && (member || principal.kind === "app")) ||
      (scope.kind === "org" && principal.kind === "app")
    ) {
      // A third-party installation does only what its owner granted it.
      const operation: { permissions: readonly Permission[] } | undefined =
        backofficeApiV0.operations[operationId as keyof Operations];
      const missing = (operation?.permissions ?? []).filter(
        (required) =>
          this.#app.trust.kind === "third-party" &&
          !installation.grantedPermissions.some(
            (granted) =>
              granted.namespace === required.namespace &&
              granted.permission === required.permission,
          ),
      );
      if (missing.length > 0) {
        throw new ApiError(
          "forbidden",
          `The installation was not granted ${missing.map(({ namespace, permission }) => `${namespace}.${permission}`).join(", ")}.`,
        );
      }
      return this.#operateInWorkspace(scope, operationId, body, principal, allocation);
    }
    // Organization operations act as a user; Backoffice offers them only to a user's credential.
    if (!member) {
      throw new ApiError("not_found", `Operation '${operationId}' is not available here.`);
    }
    switch (operationId) {
      case "org.get":
        return respond("org.get", undefined, () => this.#accessRecord(organization, member));
      case "org.invitations.list":
        return respond("org.invitations.list", body, () => ({
          invitations: this.#pendingInvitations(organization).map((invitation) => ({
            invitationId: invitation.id,
            organizationId: invitation.organizationId,
            email: invitation.email,
            roles: invitation.roles,
            expiresAt: invitation.expiresAt,
            createdAt: invitation.createdAt,
            url: `${this.origin}/invitations/${invitation.id}`,
          })),
          nextCursor: null,
          hasNextPage: false,
        }));
      case "org.members.list":
        return respond("org.members.list", body, () => ({
          members: [...organization.members].map(([memberId, { roles, joinedAt }]) => {
            const user = this.#users.get(memberId)!;
            return { userId: user.id, name: user.name, email: user.email, roles, joinedAt };
          }),
          nextCursor: null,
          hasNextPage: false,
        }));
      default:
        throw new ApiError("not_found", `Operation '${operationId}' is not available here.`);
    }
  }

  /** The workspace operations the app calls in a project, as the person or as itself. */
  #operateInWorkspace(
    scope: BackofficeContextScope,
    operationId: string,
    body: unknown,
    principal: Principal,
    allocation: BackofficeAllocationRequest | null,
  ): Response {
    const key = (path: string) => `${backofficeScopePathSegment(scope)} ${path}`;
    switch (operationId) {
      case "pi.agent.get":
        return respond("pi.agent.get", body, ({ agentName }) => {
          const definition = this.#agents.get(key(agentName));
          if (!definition) {
            throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
          }
          return { ...definition, provisioned: this.#provisioned(key(""), agentName) };
        });
      case "packages.install":
        return respond("packages.install", body, (input) => {
          if (input.visibility !== "app" || principal.kind !== "app") {
            throw new ApiError("forbidden", "Only the app installs from its Marketplace.");
          }
          // The app names the version it ships; Backoffice would install the latest otherwise.
          const version = input.version;
          if (version === undefined) {
            throw new ApiError("invalid_request", "The fake installs only a named version.");
          }
          const declaration = this.#appPackages.get(`${input.listingId}@${version}`);
          if (!declaration) {
            throw new ApiError("operation_failed", "Marketplace listing is not published.");
          }
          const { agents } = declaration;
          const owner = backofficeScopeRootOwner(scope);
          if (owner?.kind !== "org") {
            throw new ApiError("forbidden", "Packages install through an organization.");
          }
          // As in Backoffice, the run fails, defining nothing, when the package would take over an
          // agent it does not manage, unless the members' agent is identical to the package's.
          const workflowInstanceId = `install:${key(input.listingId)}@${version}`;
          // As in Backoffice, asking again for an install still running answers with its run.
          const running = this.#installRuns.get(workflowInstanceId);
          if (running?.outcome === null) {
            return {
              listingId: input.listingId,
              version,
              workflowInstanceId,
              action: "unchanged" as const,
              workflowStatus: "active" as const,
              installationRoot: input.installationRoot,
              workflowScope: owner,
            };
          }
          const run: InstallRun = {
            scope: key(""),
            listingId: input.listingId,
            version,
            outcome: null,
          };
          this.#installRuns.set(workflowInstanceId, run);
          const finish = () => {
            const approved = (permissions: readonly { namespace: string; permission: string }[]) =>
              permissions.map(({ namespace, permission }) => `${namespace}.${permission}`).sort();
            if (
              !isDeepStrictEqual(approved(declaration.permissions), approved(input.permissions))
            ) {
              run.outcome = {
                error: `This release declares the permissions ${approved(declaration.permissions).join(", ")}, but the installation approved ${approved(input.permissions).join(", ")}. Approve exactly the declared permissions to install it.`,
              };
              return;
            }
            const steward = { kind: "package" as const, listingId: input.listingId };
            const taken = agents.find((agent) => {
              const existing = this.#agents.get(key(agent.agentName));
              if (!existing || existing.steward.kind === "package") {
                return false;
              }
              const { steward: _steward, ...definition } = existing;
              return existing.steward.kind !== "members" || !isDeepStrictEqual(definition, agent);
            });
            if (taken) {
              run.outcome = {
                error: `Pi agent '${taken.agentName}' already exists and is not managed by package '${input.listingId}'.`,
              };
              return;
            }
            for (const agent of agents) {
              this.#agents.set(key(agent.agentName), { ...agent, steward });
            }
            this.#installations.set(key(input.listingId), {
              version,
              workflowInstanceId,
              declaration,
              files: this.#appPackageFiles.get(`${input.listingId}@${version}`)!,
            });
            run.outcome = { error: null };
          };
          if (this.#installsHeld) {
            this.#heldInstalls.push(finish);
          } else {
            finish();
          }
          return {
            listingId: input.listingId,
            version,
            workflowInstanceId,
            action: running ? ("restarted" as const) : ("created" as const),
            workflowStatus:
              run.outcome === null
                ? ("active" as const)
                : run.outcome.error === null
                  ? ("complete" as const)
                  : ("errored" as const),
            installationRoot: input.installationRoot,
            workflowScope: owner,
          };
        });
      case "packages.get":
        return respond("packages.get", body, ({ listingId }) => {
          const installation = this.#installations.get(key(listingId));
          return installation
            ? {
                marketplace: { kind: "app" as const, appId: this.appId },
                listingId,
                version: installation.version,
                installationRoot: workspacePath(this.#app.slug),
                permissions: installation.declaration.permissions,
                settings: {},
              }
            : null;
        });
      case "packages.status":
        return respond("packages.status", body, ({ workflowInstanceId }) => {
          const run = this.#installRuns.get(workflowInstanceId);
          if (!run || run.scope !== key("")) {
            return null;
          }
          const identity = {
            listingId: run.listingId,
            version: run.version,
            installationRoot: workspacePath(this.#app.slug),
            installer: null,
          };
          if (run.outcome === null) {
            return { ...identity, status: "active" as const };
          }
          return run.outcome.error === null
            ? { ...identity, status: "complete" as const }
            : {
                ...identity,
                status: "errored" as const,
                error: { name: "NonRetryableError", message: run.outcome.error },
              };
        });
      case "pi.prompt.submit":
        return respond("pi.prompt.submit", body, (input) =>
          this.#submitPrompt(key(""), {
            agentName: input.agentName,
            requestId: input.requestId ?? crypto.randomUUID(),
            content: input.content,
            subagent: input.subagent ?? false,
            whenBusy: input.whenBusy ?? null,
            whenPaused: input.whenPaused ?? null,
            prompter: principal,
            allocation,
          }),
        );
      case "pi.agent.stop":
        return respond("pi.agent.stop", body, ({ agentName }) => {
          if (!this.#agents.has(key(agentName))) {
            throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
          }
          this.#stoppedAgents.add(key(agentName));
          return { stopped: true as const };
        });
      case "pi.agent.resume":
        return respond("pi.agent.resume", body, ({ agentName }) => {
          if (!this.#agents.has(key(agentName))) {
            throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
          }
          this.#stoppedAgents.delete(key(agentName));
          return { resumed: true as const };
        });
      case "pi.agent.watchTicket":
        return respond("pi.agent.watchTicket", body, ({ agentName }) => {
          if (!this.#agents.has(key(agentName))) {
            throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
          }
          const ticket = randomToken();
          this.#watchTickets.set(ticket, { scope: key(""), agentName, prompter: principal });
          return { ticket, expiresAt: new Date(Date.now() + 60_000).toISOString() };
        });
      case "pi.agent.history":
        return respond(
          "pi.agent.history",
          body,
          ({ agentName, minEntryId, maxEntryId, order, pageSize }) => {
            if (!this.#agents.has(key(agentName))) {
              throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
            }
            this.#historyReads.push({ scope: key(""), agentName, reader: principal });
            // An inclusive ID range in the order asked for, as Backoffice pages it.
            const inRange = (this.#histories.get(key(agentName)) ?? []).filter(
              (entry) =>
                (minEntryId === null || entry.id >= minEntryId) &&
                (maxEntryId === null || entry.id <= maxEntryId),
            );
            const ordered = order === "descending" ? inRange.reverse() : inRange;
            return {
              entries: ordered.slice(0, pageSize),
              more: ordered.length > pageSize,
            };
          },
        );
      case "pi.prompt.get":
        return respond(
          "pi.prompt.get",
          body,
          ({ agentName, requestId }) =>
            this.#prompts.find(
              (prompt) =>
                prompt.scope === key("") &&
                prompt.agentName === agentName &&
                prompt.requestId === requestId,
            )?.status ?? null,
        );
      case "pi.agent.activity":
        return respond("pi.agent.activity", body, ({ agentName, subagent }) => {
          if (!this.#agents.has(key(agentName))) {
            throw new ApiError("not_found", `No agent in this scope is named '${agentName}'.`);
          }
          const prompt = this.#prompts.find(
            (candidate) =>
              candidate.scope === key("") &&
              candidate.agentName === agentName &&
              candidate.subagent &&
              candidate.requestId === subagent,
          );
          // A request that started no subagent has run nothing.
          return prompt?.activity ?? { tools: [], omitted: 0 };
        });
      case "shares.create":
        return respond("shares.create", body, (input) => {
          if (!isBackofficeRoutableScope(scope)) {
            throw new ApiError("not_found", "Only workspaces share blobs.");
          }
          if (input.of.kind !== "blobs") {
            throw new ApiError("invalid_request", "This fake Backoffice shares only blobs.");
          }
          const prefix = input.of.prefix;
          const target = backofficeScopePathSegment(input.with);
          const exists = [...this.#organizations.values()].some((organization) =>
            [...organization.projects.values()].some(
              ({ id }) =>
                target ===
                backofficeScopePathSegment({
                  kind: "project",
                  owner: { kind: "org", orgId: organization.id, jurisdiction: null },
                  projectId: id,
                }),
            ),
          );
          if (!exists) {
            throw new ApiError("not_found", "The named scope does not exist.");
          }
          const share: Share = {
            shareId: crypto.randomUUID(),
            from: scope,
            prefix: prefix.endsWith("/") ? prefix : `${prefix}/`,
            with: input.with,
            sharedAt: new Date().toISOString(),
          };
          this.#shares.set(share.shareId, share);
          return this.#share(share);
        });
      case "shares.accept":
        return respond("shares.accept", body, ({ from, shareId, name = shareId }) => {
          const share = this.#shares.get(shareId);
          if (
            !share ||
            backofficeScopePathSegment(share.from) !== backofficeScopePathSegment(from) ||
            backofficeScopePathSegment(share.with) !== backofficeScopePathSegment(scope)
          ) {
            throw new ApiError(
              "not_found",
              `That scope shares nothing with this one as ${shareId}.`,
            );
          }
          const accepted = [...this.#acceptedShares.values()].find(
            (candidate) => candidate.scope === key("") && candidate.shareId === shareId,
          );
          if (accepted) {
            return this.#acceptedShare(accepted);
          }
          if (this.#acceptedShares.has(key(name))) {
            throw new ApiError("conflict", `This scope already mounts another share as ${name}.`);
          }
          const record = {
            shareId,
            name,
            from: share.from,
            prefix: share.prefix,
            scope: key(""),
            acceptedAt: new Date().toISOString(),
          };
          this.#acceptedShares.set(key(name), record);
          return this.#acceptedShare(record);
        });
      case "shares.list":
        return respond("shares.list", body, () => ({
          shared: [...this.#shares.values()]
            .filter((share) => key("") === `${backofficeScopePathSegment(share.from)} `)
            .map((share) => this.#share(share)),
          accepted: [...this.#acceptedShares.values()]
            .filter((accepted) => accepted.scope === key(""))
            .map((accepted) => this.#acceptedShare(accepted)),
        }));
      case "shares.revoke":
        return respond("shares.revoke", body, ({ shareId }) => {
          const share = this.#shares.get(shareId);
          const shared = share && key("") === `${backofficeScopePathSegment(share.from)} `;
          const accepted = [...this.#acceptedShares].find(
            ([, candidate]) => candidate.scope === key("") && candidate.shareId === shareId,
          );
          if (!shared && !accepted) {
            throw new ApiError("not_found", `This scope has no share ${shareId}.`);
          }
          if (shared) {
            this.#shares.delete(shareId);
          }
          if (accepted) {
            this.#acceptedShares.delete(accepted[0]);
          }
        });
      case "blobs.createUpload":
        return respond("blobs.createUpload", body, ({ key: blobKey, contentType }) => {
          for (const [replaced, upload] of this.#uploads) {
            if (upload.blobKey === key(blobKey)) {
              this.#uploads.delete(replaced);
            }
          }
          const uploadId = crypto.randomUUID();
          this.#uploads.set(uploadId, { blobKey: key(blobKey), contentType, bytes: null });
          return {
            uploadId,
            key: blobKey,
            url: `${this.origin}/storage/uploads/${uploadId}`,
            headers: { "Content-Type": contentType },
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          };
        });
      case "blobs.completeUpload":
        return respond("blobs.completeUpload", body, ({ uploadId }) => {
          const upload = this.#uploads.get(uploadId);
          if (!upload || !upload.blobKey.startsWith(key(""))) {
            throw new ApiError("not_found", "UPLOAD_NOT_FOUND: The upload does not exist.");
          }
          if (upload.bytes === null) {
            throw new ApiError("invalid_request", "Storage holds no bytes for this upload yet.");
          }
          const blob = {
            bytes: upload.bytes,
            contentType: upload.contentType,
            etag: crypto.randomUUID(),
          };
          this.#uploads.delete(uploadId);
          this.#blobs.set(upload.blobKey, blob);
          return this.#blobOf(upload.blobKey.slice(key("").length), blob);
        });
      case "blobs.get":
        return respond("blobs.get", body, ({ key: blobKey }) => {
          const blob = this.#blobs.get(key(blobKey));
          return blob ? this.#blobOf(blobKey, blob) : null;
        });
      case "blobs.delete":
        return respond("blobs.delete", body, ({ key: blobKey }) => {
          this.#blobs.delete(key(blobKey));
        });
      case "blobs.createDownloadUrl":
        return respond("blobs.createDownloadUrl", body, ({ key: blobKey }) => {
          if (!this.#blobs.has(key(blobKey))) {
            throw new ApiError("not_found", `BLOB_NOT_FOUND: blob ${blobKey} does not exist.`);
          }
          const token = randomToken();
          this.#downloads.set(token, key(blobKey));
          return {
            url: `${this.origin}/storage/downloads/${token}`,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          };
        });
      case "reson8.realtime.ticket":
        return respond("reson8.realtime.ticket", body, () => {
          this.#realtimeTickets.push({ scope: key(""), transcriber: principal, allocation });
          return {
            ticket: randomToken(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          };
        });
      default:
        throw new ApiError("not_found", `Operation '${operationId}' is not available here.`);
    }
  }

  /**
   * `events.fire` where the credential is bound, as the person or the installation. A third-party
   * app's installation needs `events.emit` granted, as a person's credential does through it.
   */
  #fireEvent(
    scope: BackofficeContextScope,
    body: unknown,
    principal: Principal,
    installation: Installation,
    allocation: BackofficeAllocationRequest | null,
  ): Response {
    return respond("events.fire", body, (input) => {
      if (
        this.#app.trust.kind === "third-party" &&
        !installation.grantedPermissions.some(
          ({ namespace, permission }) => namespace === "events" && permission === "emit",
        )
      ) {
        throw new ApiError("forbidden", "The installation was not granted events.emit.");
      }
      if (input.targetScope !== undefined) {
        throw new ApiError("invalid_request", "The fake fires events only where it is asked.");
      }
      const source = `app:${this.appId}`;
      const event: StoredEvent = {
        scope: `${backofficeScopePathSegment(scope)} `,
        firedBy: principal,
        id:
          input.idempotencyKey === undefined
            ? crypto.randomUUID()
            : `${source} ${input.idempotencyKey}`,
        source,
        eventType: input.eventType,
        subject: null,
        payload: input.payload ?? {},
        occurredAt:
          input.occurredAt === undefined || new Date(input.occurredAt) > new Date()
            ? new Date().toISOString()
            : new Date(input.occurredAt).toISOString(),
        allocation,
      };
      const receipt = {
        accepted: true,
        eventId: event.id,
        scope,
        source,
        eventType: event.eventType,
      };
      // As in Backoffice, an event fired again under its key stores nothing more.
      if (this.#events.some((stored) => stored.scope === event.scope && stored.id === event.id)) {
        return receipt;
      }
      this.#events.push(event);
      this.#keepEventState(event);
      this.#routeEvent(event);
      return receipt;
    });
  }

  #share(share: Share) {
    return {
      shareId: share.shareId,
      of: { kind: "blobs" as const, prefix: share.prefix },
      with: share.with,
      sharedAt: share.sharedAt,
    };
  }

  /** What the accepting scope sees of a share; one revoked since still shows until it revokes it. */
  #acceptedShare(accepted: AcceptedShare) {
    return {
      shareId: accepted.shareId,
      name: accepted.name,
      from: accepted.from,
      of: { kind: "blobs" as const, prefix: accepted.prefix },
      path: `${FILE_ROOTS.shared}/${accepted.name}/`,
      acceptedAt: accepted.acceptedAt,
    };
  }

  /**
   * The key of a path in a workspace of the organization at `slug`: one of its projects', or, when
   * `project` is null, the organization's own.
   */
  #workspaceKey(slug: string, project: string | null, path: string): string {
    const organization = this.#organizationBySlug(slug);
    const owner = { kind: "org" as const, orgId: organization.id, jurisdiction: null };
    if (project === null) {
      return `${backofficeScopePathSegment(owner)} ${path}`;
    }
    const found = [...organization.projects.values()].find(({ name }) => name === project);
    if (!found) {
      throw new Error(`${slug} has no project ${project}.`);
    }
    const scope: BackofficeContextScope = { kind: "project", owner, projectId: found.id };
    return `${backofficeScopePathSegment(scope)} ${path}`;
  }

  async #provision(request: Request, operationId: string): Promise<Response> {
    if (this.#app.trust.kind === "third-party") {
      throw new ApiError("forbidden", "Only first-party apps provision.");
    }
    if (this.#accessTokens.get(bearer(request))?.kind !== "app") {
      throw new ApiError(
        "authentication_failed",
        "The app's client-credentials token is required.",
      );
    }
    const body: unknown = await request.json();
    switch (operationId) {
      case "organizations.provision": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        if (!this.#consents.has(input.ownerUserId)) {
          throw new ApiError(
            "forbidden",
            `User '${input.ownerUserId}' has not authorized this app.`,
          );
        }
        const existing = [...this.#organizations.values()].find(
          (org) => org.externalId === input.externalOrganizationId,
        );
        if (existing) {
          return Response.json(
            backofficeProvisioningOperations[operationId].output.parse({
              organizationId: existing.id,
              slug: existing.slug,
              jurisdiction: null,
              created: false,
            }),
          );
        }
        const now = new Date().toISOString();
        const organization: Organization = {
          id: crypto.randomUUID(),
          externalId: input.externalOrganizationId,
          name: input.name,
          slug: nextSlug(
            input.name,
            [...this.#organizations.values()].map(({ slug }) => slug),
          ),
          createdAt: now,
          members: new Map([[input.ownerUserId, { roles: ["owner"], joinedAt: now }]]),
          managingOrganizationId: null,
          installation: firstPartyInstallation(1, {
            id: input.externalOrganizationId,
            label: input.name,
          }),
          projects: new Map(),
        };
        this.#organizations.set(organization.id, organization);
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            organizationId: organization.id,
            slug: organization.slug,
            jurisdiction: null,
            created: true,
          }),
        );
      }
      case "organizations.provisionForInvitee": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        if (!this.#consents.has(input.invitedByUserId)) {
          throw new ApiError(
            "forbidden",
            `User '${input.invitedByUserId}' has not authorized this app.`,
          );
        }
        const existing = [...this.#organizations.values()].find(
          (org) => org.externalId === input.externalOrganizationId,
        );
        const now = new Date().toISOString();
        const organization: Organization = existing ?? {
          id: crypto.randomUUID(),
          externalId: input.externalOrganizationId,
          name: input.name,
          slug: nextSlug(
            input.name,
            [...this.#organizations.values()].map(({ slug }) => slug),
          ),
          createdAt: now,
          // The inviting user does not become a member.
          members: new Map(),
          managingOrganizationId: null,
          installation: firstPartyInstallation(1, {
            id: input.externalOrganizationId,
            label: input.name,
          }),
          projects: new Map(),
        };
        this.#organizations.set(organization.id, organization);
        const hasOwner = [...organization.members.values()].some(({ roles }) =>
          roles.includes("owner"),
        );
        let ownerInvitation: Invitation | null = null;
        if (!hasOwner) {
          const pending = this.#pendingInvitations(organization).find(({ roles }) =>
            roles.includes("owner"),
          );
          if (pending && pending.email !== input.ownerEmail) {
            throw new ApiError("conflict", "The owner invitation is pending for another address.");
          }
          ownerInvitation = pending ?? {
            id: randomToken(),
            organizationId: organization.id,
            inviterId: input.invitedByUserId,
            email: input.ownerEmail,
            roles: ["owner"],
            status: "pending",
            expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
            createdAt: now,
          };
          this.#invitations.set(ownerInvitation.id, ownerInvitation);
        }
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            organizationId: organization.id,
            slug: organization.slug,
            jurisdiction: null,
            created: existing === undefined,
            ownerInvitation: ownerInvitation && {
              invitationId: ownerInvitation.id,
              expiresAt: ownerInvitation.expiresAt,
            },
          }),
        );
      }
      case "organizations.provisionManaged": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const managing = this.#organizations.get(input.managingOrganizationId);
        if (managing?.installation?.status !== "active") {
          throw new ApiError(
            "not_found",
            "This app is not installed in the managing organization.",
          );
        }
        if (
          !this.#consents.has(input.byUserId) ||
          !managing.members.get(input.byUserId)?.roles.some((role) => MANAGING_ROLES.has(role))
        ) {
          throw new ApiError(
            "forbidden",
            `User '${input.byUserId}' does not own or administer the managing organization.`,
          );
        }
        const existing = [...this.#organizations.values()].find(
          (org) => org.externalId === input.externalOrganizationId,
        );
        if (existing && existing.managingOrganizationId !== managing.id) {
          throw new ApiError("conflict", "The organization exists, managed by another or none.");
        }
        const now = new Date().toISOString();
        const organization: Organization = existing ?? {
          id: crypto.randomUUID(),
          externalId: input.externalOrganizationId,
          name: input.name,
          slug: nextSlug(
            input.name,
            [...this.#organizations.values()].map(({ slug }) => slug),
          ),
          createdAt: now,
          // The managing organization's owner or admin who asked does not become a member.
          members: new Map(),
          managingOrganizationId: managing.id,
          installation: firstPartyInstallation(1, {
            id: input.externalOrganizationId,
            label: input.name,
          }),
          projects: new Map(),
        };
        this.#organizations.set(organization.id, organization);
        if (input.owner.kind === "invitee") {
          throw new Error(
            "The fake provisions managed organizations without an owner, as the app does.",
          );
        }
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            organizationId: organization.id,
            slug: organization.slug,
            jurisdiction: null,
            created: existing === undefined,
            ownerInvitation: null,
          }),
        );
      }
      case "organizations.listManaged": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const managed = [...this.#organizations.values()].filter(
          (organization) =>
            organization.managingOrganizationId === input.managingOrganizationId &&
            organization.installation?.status === "active",
        );
        const start = input.cursor === null ? 0 : Number(input.cursor);
        const end = start + input.pageSize;
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            organizations: managed.slice(start, end).map((organization) => ({
              organizationId: organization.id,
              name: organization.name,
              slug: organization.slug,
              jurisdiction: null,
              hasOwner: [...organization.members.values()].some(({ roles }) =>
                roles.includes("owner"),
              ),
            })),
            nextCursor: end < managed.length ? String(end) : null,
            hasNextPage: end < managed.length,
          }),
        );
      }
      case "projects.provision": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const organization = this.#organizations.get(input.organizationId);
        if (organization?.installation?.status !== "active") {
          throw new ApiError("not_found", "This app is not installed in the organization.");
        }
        if (
          !this.#access(organization, input.createdByUserId) ||
          !this.#consents.has(input.createdByUserId)
        ) {
          throw new ApiError(
            "forbidden",
            `User '${input.createdByUserId}' does not act in the organization or has not authorized this app.`,
          );
        }
        const existing = organization.projects.get(input.externalProjectId);
        const project = existing ?? {
          id: crypto.randomUUID(),
          slug: nextSlug(
            input.name,
            [...organization.projects.values()].map(({ slug }) => slug),
          ),
          name: input.name,
        };
        organization.projects.set(input.externalProjectId, project);
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            organizationId: organization.id,
            projectId: project.id,
            slug: project.slug,
            created: existing === undefined,
          }),
        );
      }
      case "invitations.create": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const organization = this.#organizations.get(input.organizationId);
        if (organization?.installation?.status !== "active") {
          throw new ApiError("not_found", "This app is not installed in the organization.");
        }
        const inviter = this.#access(organization, input.inviterUserId);
        if (!inviter || !this.#consents.has(input.inviterUserId)) {
          throw new ApiError(
            "forbidden",
            `User '${input.inviterUserId}' does not act in the organization or has not authorized this app.`,
          );
        }
        if (!inviter.roles.some((role) => MANAGING_ROLES.has(role))) {
          throw new ApiError("forbidden", "Only owners and admins invite.");
        }
        // Management never confers owner, so a manager invites one only while there is none.
        const ownerless =
          inviter.through === "managing-organization" &&
          ![...organization.members.values()].some(({ roles }) => roles.includes("owner"));
        if (input.roles.includes("owner") && !inviter.roles.includes("owner") && !ownerless) {
          throw new ApiError("forbidden", "Only owners invite owners.");
        }
        const invitee = this.#userByEmail(input.email);
        if (invitee && organization.members.has(invitee.id)) {
          throw new ApiError("conflict", "User is already a member of this organization.");
        }
        const pending = this.#pendingInvitations(organization).find(
          (invitation) => invitation.email === input.email,
        );
        if (pending && [...pending.roles].sort().join() !== [...input.roles].sort().join()) {
          throw new ApiError("conflict", `'${input.email}' is already invited with other roles.`);
        }
        const invitation: Invitation = pending ?? {
          id: randomToken(),
          organizationId: organization.id,
          inviterId: input.inviterUserId,
          email: input.email,
          roles: input.roles,
          status: "pending",
          expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          createdAt: new Date().toISOString(),
        };
        this.#invitations.set(invitation.id, invitation);
        const { id, status: _status, inviterId: _inviterId, ...record } = invitation;
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({
            invitationId: id,
            ...record,
          }),
        );
      }
      case "invitations.send": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const invitation = this.#invitations.get(input.invitationId);
        const organization = invitation && this.#organizations.get(invitation.organizationId);
        if (!invitation || organization?.installation?.status !== "active") {
          throw new ApiError(
            "not_found",
            "The invitation is not to one of this app's organizations.",
          );
        }
        if (new URL(input.url).origin !== this.#app.origin) {
          throw new ApiError("invalid_request", "Invitation links go to the app's own origin.");
        }
        if (invitation.status !== "pending") {
          throw new ApiError("conflict", "The invitation is no longer pending.");
        }
        if (!this.#emailConfigured) {
          return Response.json({ message: "Resend is not configured." }, { status: 500 });
        }
        if (!this.sentInvitations.some(({ url }) => url === input.url)) {
          this.sentInvitations.push({ to: invitation.email, url: input.url });
        }
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse({ email: invitation.email }),
        );
      }
      case "invitations.accept": {
        const input = backofficeProvisioningOperations[operationId].input.parse(body);
        const invitation = this.#invitations.get(input.invitationId);
        const organization = invitation && this.#organizations.get(invitation.organizationId);
        if (!invitation || organization?.installation?.status !== "active") {
          throw new ApiError(
            "not_found",
            "The invitation is not to one of this app's organizations.",
          );
        }
        const user = this.#users.get(input.userId);
        if (!user || !this.#consents.has(user.id)) {
          throw new ApiError("forbidden", `User '${input.userId}' has not authorized this app.`);
        }
        if (invitation.email !== user.email) {
          throw new ApiError("forbidden", "The invitation is addressed to someone else.");
        }
        if (invitation.status === "pending") {
          invitation.status = "accepted";
          organization.members.set(user.id, {
            roles: invitation.roles,
            joinedAt: new Date().toISOString(),
          });
        }
        return Response.json(
          backofficeProvisioningOperations[operationId].output.parse(
            this.#membership(organization, organization.members.get(user.id)!.roles),
          ),
        );
      }
      default:
        throw new ApiError("not_found", `Unknown provisioning operation '${operationId}'.`);
    }
  }

  /**
   * How the user acts in the organization: as a member, or as a member of the organization
   * managing it, with their role there, owners as admins. Null when they do not.
   */
  #access(
    organization: Organization,
    userId: string,
  ): { roles: Role[]; through: OrganizationAccessRecord["through"] } | null {
    const member = organization.members.get(userId);
    if (member) {
      return { roles: member.roles, through: "membership" };
    }
    const managing =
      organization.managingOrganizationId === null
        ? undefined
        : this.#organizations.get(organization.managingOrganizationId)?.members.get(userId);
    return managing
      ? {
          roles: [...new Set(managing.roles.map((role) => (role === "owner" ? "admin" : role)))],
          through: "managing-organization",
        }
      : null;
  }

  #accessRecord(
    organization: Organization,
    access: { roles: Role[]; through: OrganizationAccessRecord["through"] },
  ): OrganizationAccessRecord {
    const managing =
      organization.managingOrganizationId === null
        ? null
        : this.#organizations.get(organization.managingOrganizationId)!;
    return {
      ...this.#membership(organization, access.roles),
      managingOrganization: managing && {
        organizationId: managing.id,
        name: managing.name,
        slug: managing.slug,
      },
      through: access.through,
    };
  }

  #membership(organization: Organization, roles: Role[]): OrganizationMembershipRecord {
    return {
      organization: {
        organizationId: organization.id,
        name: organization.name,
        slug: organization.slug,
        jurisdiction: null,
        createdAt: organization.createdAt,
      },
      roles,
    };
  }

  #pendingInvitations(organization: Organization): Invitation[] {
    return [...this.#invitations.values()].filter(
      (invitation) =>
        invitation.organizationId === organization.id &&
        invitation.status === "pending" &&
        Date.parse(invitation.expiresAt) > Date.now(),
    );
  }

  #createUser(email: string): User {
    // Backoffice's email-code sign-up asks only for the address, so new accounts have no name.
    const user = { id: crypto.randomUUID(), email, name: "" };
    this.#users.set(user.id, user);
    return user;
  }

  #userByEmail(email: string): User | undefined {
    return [...this.#users.values()].find((user) => user.email === email);
  }

  #organizationBySlug(slug: string): Organization {
    const organization = [...this.#organizations.values()].find((org) => org.slug === slug);
    if (!organization) {
      throw new Error(`Backoffice has no organization ${slug}.`);
    }
    return organization;
  }
}

/**
 * A first-party app's active installation: its grants follow what the app requests, which this fake
 * does not check, and the organization the app provisioned is its linked account.
 */
function firstPartyInstallation(
  activation: number,
  externalAccount: ExternalAccount,
): Installation {
  return { status: "active", activation, grantedPermissions: [], externalAccount };
}

/** Backoffice numbers a slug that is taken in the same place. */
function nextSlug(name: string, taken: string[]): string {
  const base = slugify(name) || "untitled";
  let slug = base;
  for (let number = 2; taken.includes(slug); number++) {
    slug = `${base}-${number}`;
  }
  return slug;
}

type Operations = typeof backofficeApiV0.operations;

/** Parses the input and output with the operation's published schemas. */
function respond<TId extends keyof Operations>(
  operationId: TId,
  body: unknown,
  run: (input: z.output<Operations[TId]["input"]>) => z.input<Operations[TId]["output"]>,
): Response {
  const operation = backofficeApiV0.operations[operationId];
  const input = operation.input.safeParse(body);
  if (!input.success) {
    throw new ApiError("invalid_request", z.prettifyError(input.error));
  }
  const output: unknown = operation.output.parse(run(input.data as never));
  return output === undefined ? new Response(null, { status: 204 }) : Response.json(output);
}

/** The value at a JSONPath such as `$.payload.status`, as Backoffice's matchers and key paths read it. */
function readPath(value: unknown, path: string): unknown {
  let current = value;
  for (const field of path.split(".").slice(1)) {
    current =
      typeof current === "object" && current !== null
        ? (current as Record<string, unknown>)[field]
        : undefined;
  }
  return current;
}

/** What a route's matcher and templates read of an event: its ID, subject, and payload. */
function envelope(event: StoredEvent) {
  return { id: event.id, subject: event.subject, payload: event.payload };
}

/** Whether an event matches a route's matcher, of the operators the app's routes use. */
function matches(matcher: unknown, event: StoredEvent): boolean {
  const node = matcher as Record<string, unknown>;
  if (Array.isArray(node.all)) {
    return node.all.every((child) => matches(child, event));
  }
  if (Array.isArray(node.any)) {
    return node.any.some((child) => matches(child, event));
  }
  const { path, op, value } = node as { path: string; op: string; value: unknown };
  const actual = readPath(envelope(event), path);
  switch (op) {
    case "eq":
      return actual === value;
    case "startsWith":
      return typeof actual === "string" && typeof value === "string" && actual.startsWith(value);
    default:
      throw new Error(`The fake Backoffice does not match with ${op}.`);
  }
}

/**
 * A route's workflow instance ID template, with each `${event.<path>}` replaced by what the event
 * holds there, as `workflowInstanceId` makes it safe, as Backoffice does.
 */
function render(template: string, event: StoredEvent): string {
  return template.replace(/\$\{event\.([\w.]+)\}/gu, (_match, path: string) =>
    workflowInstanceId(String(readPath(envelope(event), `$.${path}`))),
  );
}

/** A value as Backoffice puts it in a workflow instance ID: anything but letters, digits, - and _ as -. */
export function workflowInstanceId(value: string): string {
  return value.replace(/[^a-zA-Z0-9-_]/gu, "-");
}

function bearer(request: Request): string {
  return /^Bearer (.+)$/u.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
}

function scopeUnavailable(message: string): Response {
  return Response.json({ error: "scope_unavailable", message }, { status: 403 });
}

function assertEqual(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, got ${String(actual)}.`);
  }
}
