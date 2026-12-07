import {
  BackofficeApiRequestError,
  BackofficeApiUnreachableError,
  type BackofficeApiClient,
} from "@fragno-dev/backoffice-api/v0/client";
import type { BackofficeOrganizationContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";

import {
  AGENT_PACKAGE_LISTING_ID,
  AGENT_PACKAGE_ROOT,
  readAgentPackage,
} from "./agent-package-release";
import { BackofficeUnavailableError, connectAsInstallation } from "./client";
import type { Installation } from "./connection";

/** Where `marketplace/` is, relative to this module, as `import.meta.glob` names its files. */
const MARKETPLACE = "../../marketplace/";

/** The package the CRM ships, from `marketplace/`, which the build bundles. */
export const AGENT_PACKAGE = readAgentPackage(
  Object.fromEntries(
    Object.entries(
      // No type argument: Vitest caches a module's transform on disk unless its source contains
      // `import.meta.glob(`, and a cached one would miss files added since.
      // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- see above
      import.meta.glob("../../marketplace/**/*", {
        eager: true,
        // The declaration lives under .marketplace, which only an exhaustive glob finds.
        exhaustive: true,
        query: "?raw",
        import: "default",
      }) as Record<string, string>,
    ).map(([path, content]) => [path.slice(MARKETPLACE.length), content]),
  ),
);

/**
 * Whether the installation can install the package: it is an organization's, reaches the
 * organization's own workspace, may install and read packages, and holds what the package's
 * routes use, which installing it approves. Packages install through an organization, so an
 * installation for someone's personal workspace installs none.
 */
export function installsAgent(
  installation: Installation,
): installation is Installation & { owner: BackofficeOrganizationContextScope } {
  const granted = new Set(
    installation.grantedPermissions.map(
      ({ namespace, permission }) => `${namespace}.${permission}`,
    ),
  );
  return (
    installation.owner.kind === "org" &&
    installation.resourceScope.kind === "owner" &&
    ["packages.install", "packages.read"].every((permission) => granted.has(permission)) &&
    AGENT_PACKAGE.permissions.every(({ namespace, permission }) =>
      granted.has(`${namespace}.${permission}`),
    )
  );
}

/**
 * Installs the shipped version in the organization, unless Leyway says it is installed. The CRM
 * keeps no record of its installs: Leyway's is the only one. Asking again while an install of the
 * version runs answers with that run, so asking on every start is safe. An install Leyway refuses,
 * as for a version not published there yet, is tried again on the next start or connection.
 */
export async function installAgentPackage(
  client: BackofficeApiClient,
  scope: BackofficeOrganizationContextScope,
): Promise<void> {
  const installed = await client.call(scope, "packages.get", {
    listingId: AGENT_PACKAGE_LISTING_ID,
  });
  if (installed?.version === AGENT_PACKAGE.version) {
    return;
  }
  try {
    await client.call(scope, "packages.install", {
      listingId: AGENT_PACKAGE_LISTING_ID,
      version: AGENT_PACKAGE.version,
      installationRoot: AGENT_PACKAGE_ROOT,
      permissions: AGENT_PACKAGE.permissions,
      visibility: "app",
    });
  } catch (error) {
    if (
      error instanceof BackofficeApiRequestError &&
      error.code !== null &&
      error.code !== "authentication_failed" &&
      error.code !== "invalid_request"
    ) {
      console.warn(`Leyway refused to install ${AGENT_PACKAGE_LISTING_ID}.`, error.message);
      return;
    }
    throw error;
  }
}

/**
 * The CRM agent in the organization, as Leyway reports it: the version installed, which may be an
 * earlier one while an upgrade runs; none, as while the first install runs or after one failed; or
 * unknown, when Leyway cannot be asked.
 */
export type AgentPackageStatus =
  | { status: "installed"; version: string }
  | { status: "not-installed" }
  | { status: "unavailable" };

export async function agentPackageStatus(
  env: CloudflareEnv,
  installation: Installation & { owner: BackofficeOrganizationContextScope },
): Promise<AgentPackageStatus> {
  const scope = installation.owner;
  try {
    const client = await connectAsInstallation(env, installation);
    if (client === null) {
      return { status: "unavailable" };
    }
    const installed = await client.call(scope, "packages.get", {
      listingId: AGENT_PACKAGE_LISTING_ID,
    });
    return installed
      ? { status: "installed", version: installed.version }
      : { status: "not-installed" };
  } catch (error) {
    if (
      error instanceof BackofficeUnavailableError ||
      error instanceof BackofficeApiUnreachableError ||
      error instanceof BackofficeApiRequestError
    ) {
      return { status: "unavailable" };
    }
    throw error;
  }
}
