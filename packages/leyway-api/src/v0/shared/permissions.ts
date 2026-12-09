import { z } from "zod";

/**
 * Every permission understood by the Backoffice authorization kernel.
 *
 * Each value is the canonical requirement used by actions, role grants, authority resolvers, and
 * resource policy. Adding an entry expands the authorization vocabulary but does not grant the new
 * permission to any role automatically.
 */
export const BACKOFFICE_PERMISSION = {
  account: {
    read: { namespace: "account", permission: "read" },
    manage: { namespace: "account", permission: "manage" },
  },
  admin: {
    appsManage: { namespace: "admin", permission: "apps.manage" },
    appsRead: { namespace: "admin", permission: "apps.read" },
    oauthClientsManage: { namespace: "admin", permission: "oauth-clients.manage" },
    oauthClientsRead: { namespace: "admin", permission: "oauth-clients.read" },
    accessCodesManage: { namespace: "admin", permission: "access-codes.manage" },
    organizationsManage: { namespace: "admin", permission: "organizations.manage" },
    usersManage: { namespace: "admin", permission: "users.manage" },
  },
  apps: {
    read: { namespace: "apps", permission: "read" },
    manage: { namespace: "apps", permission: "manage" },
  },
  billing: {
    /**
     * @deprecated Name `billing.readAllocations`. Backoffice reads an app's request or grant of
     * this permission as one of `billing.readAllocations`.
     */
    read: { namespace: "billing", permission: "read" },
    /** An installed app reads the cost of the work it allocated, and no one else's. */
    readAllocations: { namespace: "billing", permission: "readAllocations" },
    /** Reads what a scope, and the organization or person that owns it, used. */
    readUsage: { namespace: "billing", permission: "readUsage" },
  },
  cloudflare: {
    browserRun: { namespace: "cloudflare", permission: "browserRun" },
  },
  connections: {
    manage: { namespace: "connections", permission: "manage" },
    read: { namespace: "connections", permission: "read" },
  },
  email: {
    send: { namespace: "email", permission: "send" },
  },
  events: {
    emit: { namespace: "events", permission: "emit" },
    manage: { namespace: "events", permission: "manage" },
    read: { namespace: "events", permission: "read" },
    route: { namespace: "events", permission: "route" },
  },
  hooks: {
    read: { namespace: "hooks", permission: "read" },
  },
  identity: {
    link: { namespace: "identity", permission: "link" },
    bind: { namespace: "identity", permission: "bind" },
    read: { namespace: "identity", permission: "read" },
    resolve: { namespace: "identity", permission: "resolve" },
    revoke: { namespace: "identity", permission: "revoke" },
  },
  integrations: {
    read: { namespace: "integrations", permission: "read" },
    manage: { namespace: "integrations", permission: "manage" },
    execute: { namespace: "integrations", permission: "execute" },
  },
  internal: {
    manage: { namespace: "internal", permission: "manage" },
  },
  org: {
    read: { namespace: "org", permission: "read" },
    manage: { namespace: "org", permission: "manage" },
  },
  models: {
    classify: { namespace: "models", permission: "classify" },
    generateImage: { namespace: "models", permission: "generateImage" },
    extract: { namespace: "models", permission: "extract" },
    run: { namespace: "models", permission: "run" },
  },
  marketplace: {
    read: { namespace: "marketplace", permission: "read" },
    publish: { namespace: "marketplace", permission: "publish" },
    feature: { namespace: "marketplace", permission: "feature" },
  },
  packages: {
    read: { namespace: "packages", permission: "read" },
    install: { namespace: "packages", permission: "install" },
  },
  otp: {
    create: { namespace: "otp", permission: "create" },
  },
  pi: {
    manage: { namespace: "pi", permission: "manage" },
    modify: { namespace: "pi", permission: "modify" },
    read: { namespace: "pi", permission: "read" },
  },
  projects: {
    create: { namespace: "projects", permission: "create" },
    read: { namespace: "projects", permission: "read" },
  },
  reson8: {
    transcribe: { namespace: "reson8", permission: "transcribe" },
  },
  router: {
    modify: { namespace: "router", permission: "modify" },
    read: { namespace: "router", permission: "read" },
  },
  sandbox: {
    modify: { namespace: "sandbox", permission: "modify" },
    read: { namespace: "sandbox", permission: "read" },
  },
  store: {
    modify: { namespace: "store", permission: "modify" },
    read: { namespace: "store", permission: "read" },
  },
  upload: {
    modify: { namespace: "upload", permission: "modify" },
    read: { namespace: "upload", permission: "read" },
  },
  web: {
    download: { namespace: "web", permission: "download" },
    search: { namespace: "web", permission: "search" },
  },
  workflow: {
    executeCode: { namespace: "workflow", permission: "executeCode" },
    modify: { namespace: "workflow", permission: "modify" },
    read: { namespace: "workflow", permission: "read" },
  },
} as const;

type ValueOf<T> = T[keyof T];

export type BackofficePermissionNamespace = keyof typeof BACKOFFICE_PERMISSION;

/** A valid namespace-permission pair checked by the kernel. */
export type BackofficePermissionRequirement = ValueOf<{
  [TNamespace in BackofficePermissionNamespace]: ValueOf<
    (typeof BACKOFFICE_PERMISSION)[TNamespace]
  >;
}>;

const backofficePermissionNamespaces = Object.values(BACKOFFICE_PERMISSION) as readonly Readonly<
  Record<string, BackofficePermissionRequirement>
>[];

/** The complete finite permission set used by explicitly unrestricted authority roles. */
export const allBackofficePermissionRequirements = backofficePermissionNamespaces.flatMap(
  (namespacePermissions) => Object.values(namespacePermissions),
);

/**
 * Deprecated permissions, each with the current permission a grant of it still satisfies. Records
 * keep the name they were written with; only authorization reads the old name as the new one.
 */
const DEPRECATED_BACKOFFICE_PERMISSIONS: readonly {
  deprecated: BackofficePermissionRequirement;
  current: BackofficePermissionRequirement;
}[] = [
  // Named literally: the catalog marks it deprecated for everyone who would grant or require it.
  {
    deprecated: { namespace: "billing", permission: "read" },
    current: BACKOFFICE_PERMISSION.billing.readAllocations,
  },
];

function samePermission(
  left: BackofficePermissionRequirement,
  right: BackofficePermissionRequirement,
): boolean {
  return left.namespace === right.namespace && left.permission === right.permission;
}

/** Whether a grant of `grant` satisfies a requirement of `requirement`, under its current name too. */
export function backofficePermissionSatisfies(
  grant: BackofficePermissionRequirement,
  requirement: BackofficePermissionRequirement,
): boolean {
  return (
    samePermission(grant, requirement) ||
    DEPRECATED_BACKOFFICE_PERMISSIONS.some(
      ({ deprecated, current }) =>
        samePermission(grant, deprecated) && samePermission(requirement, current),
    )
  );
}

/** Whether a permission is only an older name for another. */
export function isDeprecatedBackofficePermission(
  permission: BackofficePermissionRequirement,
): boolean {
  return DEPRECATED_BACKOFFICE_PERMISSIONS.some(({ deprecated }) =>
    samePermission(permission, deprecated),
  );
}

/** Human control-plane changes are never performed under delegated capability grants. */
const PRINCIPAL_ONLY_PERMISSION_KEYS: ReadonlySet<string> = new Set(
  [
    BACKOFFICE_PERMISSION.account.manage,
    BACKOFFICE_PERMISSION.apps.read,
    BACKOFFICE_PERMISSION.apps.manage,
    BACKOFFICE_PERMISSION.org.manage,
  ].map(({ namespace, permission }) => `${namespace}.${permission}`),
);

/** Whether only a person acting directly holds the permission, never an app or other delegate. */
export function isPrincipalOnlyPermission({
  namespace,
  permission,
}: BackofficePermissionRequirement): boolean {
  return PRINCIPAL_ONLY_PERMISSION_KEYS.has(`${namespace}.${permission}`);
}

type BackofficePermissionRequirementSchema = z.ZodType<BackofficePermissionRequirement>;

function backofficePermissionInputKey(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const { namespace, permission } = input as { namespace?: unknown; permission?: unknown };
  return typeof namespace === "string" && typeof permission === "string"
    ? `${namespace}.${permission}`
    : null;
}

function createBackofficePermissionRequirementSchema(): BackofficePermissionRequirementSchema {
  const literalSchemas = allBackofficePermissionRequirements.map(
    (requirement) =>
      z.strictObject({
        namespace: z.literal(requirement.namespace),
        permission: z.literal(requirement.permission),
      }) as BackofficePermissionRequirementSchema,
  );
  const [first, second, ...remaining] = literalSchemas;
  if (!first || !second) {
    throw new Error("Backoffice authorization requires at least two canonical permissions.");
  }

  return z
    .union([first, second, ...remaining], {
      error: (issue) => {
        const key = backofficePermissionInputKey(issue.input);
        return key ? `Unknown Backoffice permission '${key}'.` : "Unknown Backoffice permission.";
      },
    })
    .meta({ id: "BackofficePermissionRequirement" });
}

/** Validates one canonical namespace-permission pair at an untrusted configuration boundary. */
export const backofficePermissionRequirementSchema = createBackofficePermissionRequirementSchema();
