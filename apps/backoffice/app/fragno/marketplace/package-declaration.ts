import type {
  AutomationAuthorityMode,
  AutomationRouteCreateInput,
} from "@leyway/api/v0/automation";
import { integrationConnectionIdSchema } from "@leyway/api/v0/integrations";
import {
  marketplacePackageDeclarationSchema,
  type MarketplacePackageDeclaration,
  type PackageWorkspaceKind,
} from "@leyway/api/v0/marketplace";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";
import type { BackofficeRoutableScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { normalizeMarketplacePackagePath } from "./package-files";

/** What installing a release sets up in a workspace, beyond copying its files. */
export const MARKETPLACE_DECLARATION_PATH = ".marketplace/installation.json";

export const EMPTY_MARKETPLACE_PACKAGE_DECLARATION: MarketplacePackageDeclaration = {
  installsIn: ["personal", "organization", "project"],
  permissions: [],
  routes: [],
  eventDefinitions: [],
  agents: [],
};

export class MarketplacePackageDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketplacePackageDeclarationError";
  }
}

export function parseMarketplacePackageDeclaration(source: string): MarketplacePackageDeclaration {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    throw new MarketplacePackageDeclarationError(
      `Marketplace package ${MARKETPLACE_DECLARATION_PATH} is not valid JSON.`,
    );
  }
  const declaration = marketplacePackageDeclarationSchema.safeParse(json);
  if (!declaration.success) {
    throw new MarketplacePackageDeclarationError(
      `Marketplace package ${MARKETPLACE_DECLARATION_PATH} is invalid: ${z.prettifyError(declaration.error)}`,
    );
  }
  return declaration.data;
}

function permissionKey({ namespace, permission }: BackofficePermissionRequirement) {
  return `${namespace}.${permission}`;
}

export function formatPackagePermissions(permissions: readonly BackofficePermissionRequirement[]) {
  return permissions.length ? permissions.map(permissionKey).join(", ") : "none";
}

const WORKSPACE_KIND_LABELS: Record<PackageWorkspaceKind, string> = {
  personal: "personal workspaces",
  organization: "organizations",
  project: "projects",
};

/** Refuses a workspace the release does not install into, before anything is written to it. */
export function assertPackageInstallsIn({
  declaration,
  targetScope,
}: {
  declaration: MarketplacePackageDeclaration;
  targetScope: BackofficeRoutableScope;
}) {
  if (targetScope.kind === "app") {
    throw new MarketplacePackageDeclarationError(
      "Packages cannot be installed into an app's workspace.",
    );
  }
  const kind: PackageWorkspaceKind =
    targetScope.kind === "user"
      ? "personal"
      : targetScope.kind === "org"
        ? "organization"
        : "project";
  if (!declaration.installsIn.includes(kind)) {
    throw new MarketplacePackageDeclarationError(
      `This release installs only in ${declaration.installsIn.map((allowed) => WORKSPACE_KIND_LABELS[allowed]).join(" and ")}.`,
    );
  }
}

/** An installer approves exactly what a release declares, so a release can't gain more unnoticed. */
export function assertPackagePermissionsApproved({
  declared,
  approved,
}: {
  declared: readonly BackofficePermissionRequirement[];
  approved: readonly BackofficePermissionRequirement[];
}) {
  const approvedKeys = new Set(approved.map(permissionKey));
  if (
    declared.length !== approved.length ||
    !declared.every((permission) => approvedKeys.has(permissionKey(permission)))
  ) {
    throw new MarketplacePackageDeclarationError(
      `This release declares the permissions ${formatPackagePermissions(declared)}, but the installation approved ${formatPackagePermissions(approved)}. Approve exactly the declared permissions to install it.`,
    );
  }
}

/**
 * Written in a declared event source, such as `site:{{installationRoot}}/booking.site`, it names
 * where the package was installed, so a route can trigger on what the package's own site fires.
 */
const INSTALLATION_ROOT_PLACEHOLDER = "{{installationRoot}}";

/**
 * Points declared workflow routes at the installed copies of the package's files, and resolves the
 * installation root in the sources of routes' triggers and event definitions.
 */
export function resolveDeclaredPackage({
  declaration,
  installationRoot,
  installedPaths,
}: {
  declaration: MarketplacePackageDeclaration;
  installationRoot: string;
  installedPaths: ReadonlySet<string>;
}): {
  routes: AutomationRouteCreateInput[];
  eventDefinitions: MarketplacePackageDeclaration["eventDefinitions"];
} {
  const resolveSource = (source: string) =>
    source.replaceAll(INSTALLATION_ROOT_PLACEHOLDER, installationRoot);
  const routes = declaration.routes.map((route): AutomationRouteCreateInput => {
    const trigger =
      route.trigger.kind === "event"
        ? { ...route.trigger, source: resolveSource(route.trigger.source) }
        : route.trigger;
    if (route.action.kind !== "start_workflow") {
      return { ...route, trigger };
    }
    const relativePath = route.action.workflowScriptPath;
    if (relativePath.startsWith("/") || !installedPaths.has(relativePath)) {
      throw new MarketplacePackageDeclarationError(
        `Declared route '${route.id}' starts '${relativePath}', which is not a file this package installs.`,
      );
    }
    return {
      ...route,
      trigger,
      action: {
        ...route.action,
        workflowScriptPath: `${installationRoot}/${normalizeMarketplacePackagePath(relativePath)}`,
      },
    };
  });
  const eventDefinitions = declaration.eventDefinitions.map((definition) => ({
    ...definition,
    source: resolveSource(definition.source),
  }));
  return { routes, eventDefinitions };
}

/**
 * Written as a granted connection's ID, such as `settings#calendarConnectionId`, it names the
 * connection an installation setting holds: one the package's install workflow found in the
 * workspace, as a personal account's connection has an ID no package can know beforehand.
 */
const SETTINGS_CONNECTION_PREFIX = "settings#";

/** Grants routes the connections their `settings#` IDs name, from the installation's settings. */
export function resolveSettingsConnections({
  routes,
  settings,
}: {
  routes: readonly AutomationRouteCreateInput[];
  settings: Readonly<Record<string, unknown>>;
}): AutomationRouteCreateInput[] {
  const connectionId = (id: string) => {
    if (!id.startsWith(SETTINGS_CONNECTION_PREFIX)) {
      return id;
    }
    const key = id.slice(SETTINGS_CONNECTION_PREFIX.length);
    const setting = settings[key];
    const parsed = integrationConnectionIdSchema.safeParse(setting);
    if (!parsed.success || parsed.data.startsWith(SETTINGS_CONNECTION_PREFIX)) {
      throw new MarketplacePackageDeclarationError(
        `A route grants the connection in the setting '${key}', but the install workflow set ${setting === undefined ? "none" : "no connection ID"} there.`,
      );
    }
    return parsed.data;
  };
  const resolveAuthority = (authority: AutomationAuthorityMode): AutomationAuthorityMode =>
    authority.grants === "inherit"
      ? authority
      : {
          ...authority,
          grants: authority.grants.map((grant) =>
            "connections" in grant
              ? {
                  ...grant,
                  connections: grant.connections.map((connection) => ({
                    ...connection,
                    connectionId: connectionId(connection.connectionId),
                  })),
                }
              : grant,
          ),
        };
  return routes.map((route) =>
    route.action.kind === "start_workflow" || route.action.kind === "notify_agent"
      ? {
          ...route,
          action: { ...route.action, authority: resolveAuthority(route.action.authority) },
        }
      : route,
  );
}

/** Reads a published release's declaration; a release without one declares nothing. */
export async function readMarketplacePackageDeclaration({
  http,
  version,
}: {
  http: { fetch(request: Request): Promise<Response> };
  version: string;
}): Promise<MarketplacePackageDeclaration> {
  const url = new URL("https://upload.internal/api/upload/files/by-key/content");
  url.searchParams.set("key", `${version}/${MARKETPLACE_DECLARATION_PATH}`);
  const response = await http.fetch(new Request(url));
  if (response.status === 404 || response.status === 410) {
    return EMPTY_MARKETPLACE_PACKAGE_DECLARATION;
  }
  if (!response.ok) {
    throw new Error(`Marketplace package declaration could not be read (${response.status}).`);
  }
  return parseMarketplacePackageDeclaration(await response.text());
}
