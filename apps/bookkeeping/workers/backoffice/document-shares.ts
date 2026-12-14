import { BackofficeApiRequestError, type BackofficeApiClient } from "@leyway/api/v0/client";
import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import type { Administration } from "../directory/directory";
import { connectAsInstallation, isBookkeepingNotInstalled } from "./client";

/**
 * A document's file reaches the bookkeeping agent of the firm keeping its books as a share of the
 * blobs under the document's prefix: from the administration's project to the firm's agent
 * project, which reads them read-only under a name derived from the document. The client's project
 * never holds the firm's skills, and the firm reads only the documents it is asked about, while it
 * is asked.
 */

type Document = { id: string; storageKey: string };

/** Bookkeeping's installation in one Backoffice project. */
export type InstalledProject = {
  scope: Extract<BackofficeContextScope, { kind: "project" }>;
  backoffice: BackofficeApiClient;
};

/**
 * The firm's agent reads the documents of every administration of the firm's clients, and a
 * document's ID is unique only in its administration, so the name derives from both. Both IDs
 * together are longer than a share name may be, so they are hashed.
 */
async function mountName(administrationId: string, document: Document): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${administrationId}:${document.id}`),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  return `document-${hex.join("").slice(0, 40)}`;
}

/** The key prefix of the document's file, which is all its share opens. */
function documentPrefix(document: Document): string {
  return document.storageKey.slice(0, document.storageKey.lastIndexOf("/") + 1);
}

/** The blob key the firm's agent reads a document of `administrationId` by once it is shared. */
export async function sharedDocumentKey(
  administrationId: string,
  document: Document,
): Promise<string> {
  const filename = document.storageKey.slice(document.storageKey.lastIndexOf("/") + 1);
  return `${FILE_ROOTS.shared}/${await mountName(administrationId, document)}/${filename}`;
}

async function sharesOf(administration: InstalledProject, document: Document) {
  const { shared } = await administration.backoffice.call(administration.scope, "shares.list", {});
  return shared.filter(({ of }) => of.kind === "blobs" && of.prefix === documentPrefix(document));
}

/**
 * Shares the document's file with the firm's agent project, which reads it as
 * `sharedDocumentKey`. Sharing again, e.g. when asking again, reuses the share that stands.
 */
export async function shareDocument(input: {
  administration: InstalledProject;
  agent: InstalledProject;
  document: Document;
}): Promise<void> {
  const { administration, agent, document } = input;
  const standing = (await sharesOf(administration, document)).find(
    (share) => share.with.kind === "project" && share.with.projectId === agent.scope.projectId,
  );
  const share =
    standing ??
    (await administration.backoffice.call(administration.scope, "shares.create", {
      of: { kind: "blobs", prefix: documentPrefix(document) },
      with: agent.scope,
    }));
  const name = await mountName(administration.scope.projectId, document);
  const accept = () =>
    agent.backoffice.call(agent.scope, "shares.accept", {
      from: administration.scope,
      shareId: share.shareId,
      name,
    });
  try {
    await accept();
  } catch (error) {
    if (!(error instanceof BackofficeApiRequestError && error.code === "conflict")) {
      throw error;
    }
    // An earlier share of the document, revoked since, still holds the name.
    const { accepted } = await agent.backoffice.call(agent.scope, "shares.list", {});
    await Promise.all(
      accepted
        .filter((candidate) => candidate.name === name)
        .map((stale) =>
          agent.backoffice.call(agent.scope, "shares.revoke", { shareId: stale.shareId }),
        ),
    );
    await accept();
  }
}

async function revokeShares(administration: InstalledProject, document: Document): Promise<void> {
  const shares = await sharesOf(administration, document);
  await Promise.all(
    shares.map((share) =>
      administration.backoffice.call(administration.scope, "shares.revoke", {
        shareId: share.shareId,
      }),
    ),
  );
}

/** Bookkeeping's installation in the agent project of the firm managing the administration's client. */
async function connectToFirmAgent(
  env: CloudflareEnv,
  administration: Administration,
): Promise<InstalledProject | null> {
  const agent = await env.DIRECTORY.getByName("directory").findClientsFirmAgent(
    administration.clientId,
  );
  if (!agent) {
    return null;
  }
  const scope = {
    kind: "project" as const,
    owner: { kind: "org" as const, orgId: agent.firmId, jurisdiction: null },
    projectId: agent.projectId,
  };
  try {
    return { scope, backoffice: await connectAsInstallation(env, scope) };
  } catch (error) {
    if (isBookkeepingNotInstalled(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Shares the document's file with the firm's agent for the request `requestId`, without the share
 * outliving the request. Answering revokes the document's shares, but an answer meanwhile may come
 * before this share exists and record the file unshared: once shared, it is recorded shared again,
 * and revoked again unless the request still awaits an answer, even when sharing failed partway.
 * Returns whether it does.
 */
export async function shareForRequest(
  env: CloudflareEnv,
  input: {
    administration: Administration;
    projects: { administration: InstalledProject; agent: InstalledProject };
    document: Document;
    requestId: string;
  },
): Promise<boolean> {
  const { administration, projects, document, requestId } = input;
  // Sharing failing partway, e.g. after the share was made but before it was accepted, may leave a
  // share standing, so it is recorded as for one that succeeded before the failure is thrown.
  const shared = await shareDocument({ ...projects, document }).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const recorded = await env.BOOKS.getByName(administration.id).recordShared({
    documentId: document.id,
    requestId,
  });
  const awaited = recorded.ok && recorded.value;
  if (!awaited) {
    await releaseDocument(env, administration, document.id);
  }
  if (!shared.ok) {
    throw shared.error;
  }
  return awaited;
}

/**
 * Revokes the document's shares as Bookkeeping's installation in its administration's project, so
 * the firm's agent no longer reads its file. A document whose file is shared with no one is left
 * alone, without asking Backoffice, as is one where Bookkeeping is not installed. Someone may ask
 * about the document again meanwhile, and that request may reuse a share this revokes, so the file
 * is shared again while a request awaits.
 */
export async function releaseDocument(
  env: CloudflareEnv,
  administration: Administration,
  documentId: string,
): Promise<void> {
  const books = env.BOOKS.getByName(administration.id);
  const document = await books.getDocument(documentId);
  if (!document?.shared) {
    return;
  }
  const scope = {
    kind: "project" as const,
    owner: { kind: "org" as const, orgId: administration.clientId, jurisdiction: null },
    projectId: administration.id,
  };
  try {
    const backoffice = await connectAsInstallation(env, scope);
    await revokeShares({ scope, backoffice }, document);
    const revoked = await books.recordSharesRevoked({ documentId });
    if (!revoked.ok || revoked.value === null) {
      return;
    }
    const agent = await connectToFirmAgent(env, administration);
    if (agent) {
      await shareForRequest(env, {
        administration,
        projects: { administration: { scope, backoffice }, agent },
        document,
        requestId: revoked.value,
      });
    }
  } catch (error) {
    if (!isBookkeepingNotInstalled(error)) {
      throw error;
    }
  }
}
