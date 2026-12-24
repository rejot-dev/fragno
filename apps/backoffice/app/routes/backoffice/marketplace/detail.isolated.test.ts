import { beforeEach, describe, expect, test, vi, assert } from "vitest";

import {
  type BackofficeRoutableScope,
  backofficeScopeOrganization,
  backofficeScopePathSegment,
  mapBackofficeScopeNames,
} from "@leyway/api/v0/shared/scope";
import { RouterContextProvider } from "react-router";

import { createBackofficeRequestExecution } from "@/backoffice-runtime/context";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { provideBackofficeShellRequest } from "@/layouts/backoffice-layout.test-support";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

const {
  shellMeMock,
  requireBackofficeContextMock,
  getPublishedListingMock,
  getListingStorageMock,
  restartMarketplaceIngestionMock,
  fetchAutomationReplicaSourceMock,
  loadPublishedMarketplacePackageExplorerMock,
} = vi.hoisted(() => ({
  shellMeMock: vi.fn(),
  requireBackofficeContextMock: vi.fn(),
  getPublishedListingMock: vi.fn(),
  getListingStorageMock: vi.fn(),
  restartMarketplaceIngestionMock: vi.fn(),
  fetchAutomationReplicaSourceMock: vi.fn(),
  loadPublishedMarketplacePackageExplorerMock: vi.fn(),
}));

vi.mock("@/fragno/auth/backoffice-principal.server", () => ({
  requireBackofficeContext: requireBackofficeContextMock,
}));
vi.mock("@/fragno/automation/lofi/replica-source.server", () => ({
  fetchAutomationReplicaSource: fetchAutomationReplicaSourceMock,
}));
vi.mock("@leyway/design-system/client-only", () => ({
  ClientOnly: ({ children }: { children: () => never }) => children(),
}));
vi.mock("./package-files.server", () => ({
  loadPublishedMarketplacePackageExplorer: loadPublishedMarketplacePackageExplorerMock,
}));
vi.mock("./installation-workflow.client", () => ({
  MarketplaceInstallationWorkflow: ({
    ingestionWorkflowInstanceId,
  }: {
    ingestionWorkflowInstanceId: string;
  }) => `observing:${ingestionWorkflowInstanceId}`,
}));

import {
  backofficeRouteScopePath,
  type BackofficeRoutableRouteScope,
} from "@/backoffice-runtime/route-scope";
import { marketplaceListingId } from "@/fragno/marketplace/owner";

import { action, loader } from "./detail";
import {
  readMarketplaceInstallationReference,
  type MarketplaceInstallationReference,
} from "./installation-reference";

const listingId = marketplaceListingId({
  ownerScope: { kind: "system" },
  slug: "telegram-test-command",
});
const listingRef = "system/telegram-test-command";
const installationReference = {
  organizationId: "org-1",
  version: "1.3.0",
  installationRoot: "/workspace/custom-telegram",
} satisfies MarketplaceInstallationReference;
const authenticatedUser = {
  user: {
    id: "user-1",
    personalScope: { kind: "user", userId: "user-1", jurisdiction: null },
    email: "ada@example.com",
  },
  organizations: [{ organization: { id: "org-1", slug: "ada-labs", name: "Ada Labs" } }],
  activeOrganization: { organization: { id: "org-1", slug: "ada-labs", name: "Ada Labs" } },
};
const automations = {
  restartMarketplaceIngestion: restartMarketplaceIngestionMock,
  getPackageInstallation: () => Promise.resolve(null),
};
const automationsForMock = vi.fn(() => ({ commands: automations }));
const marketplace = {
  getPublishedListing: getPublishedListingMock,
  getListingStorage: getListingStorageMock,
};
const workerContext = {
  runtime: {
    objects: {
      automations: { for: automationsForMock },
      marketplace: { for: () => ({ commands: marketplace }) },
    },
  },
};

const knownOrganizations = [
  { id: "org-1", slug: "ada-labs", jurisdiction: null },
  { id: "org-2", slug: "second-labs", jurisdiction: null },
];

function slugOf(orgId: string): string {
  return knownOrganizations.find(({ id }) => id === orgId)?.slug ?? `unknown-${orgId}`;
}

function routeScopeForTest(scope: BackofficeRoutableScope): BackofficeRoutableRouteScope {
  return mapBackofficeScopeNames(scope, {
    organization: ({ orgId }) => ({ orgSlug: slugOf(orgId) }),
    user: ({ userId }) => ({ userId }),
    project: ({ projectId }) => ({ projectSlug: projectId }),
  });
}

/** The request context after the Backoffice layout established the signed-in user and route scope. */
async function routeContext(scope: BackofficeRoutableScope) {
  const me = (await shellMeMock()) as typeof authenticatedUser;
  const context = new RouterContextProvider();
  context.set(BackofficeWorkerContext, workerContext as never);
  const orgId = backofficeScopeOrganization(scope)?.orgId;
  const organization = knownOrganizations.find(({ id }) => id === orgId);
  const routeScope =
    orgId && !organization
      ? null
      : mapBackofficeScopeNames(scope, {
          organization: () => ({ organization }),
          user: ({ userId, jurisdiction }) => ({ userId, jurisdiction }),
          project: ({ projectId }) => ({
            project: { id: projectId, slug: projectId, name: projectId },
          }),
        });
  provideBackofficeShellRequest(context, {
    me: me as unknown as BackofficeMeData,
    routeScope: routeScope as never,
  });
  return context;
}

const runLoader = async (
  scope: BackofficeRoutableScope = { kind: "org", orgId: "org-1", jurisdiction: null },
  packageVersion?: string,
  installation?: MarketplaceInstallationReference,
) => {
  const routeScope = routeScopeForTest(scope);
  const routePath = backofficeRouteScopePath(routeScope);
  const url = new URL(
    `https://example.test/backoffice/marketplace/${routePath}/marketplace/${listingRef}`,
  );
  if (packageVersion) {
    url.searchParams.set("packageVersion", packageVersion);
  }
  if (installation) {
    url.searchParams.set("installation", JSON.stringify(installation));
  }
  return loader({
    request: new Request(url),
    params: {
      publisher: "system",
      packageSlug: "telegram-test-command",
      catalog: "marketplace",
      scopeKind: routeScope.kind,
      scopeId: decodeURIComponent(routePath.split("/")[1]!),
    },
    context: await routeContext(scope),
    url,
  } as never);
};

const runAction = async (input: {
  scope?: BackofficeRoutableScope;
  version?: string;
  extraFormEntries?: Record<string, string>;
}) => {
  const scope = input.scope ?? { kind: "org", orgId: "org-1", jurisdiction: null };
  const routeScope = routeScopeForTest(scope);
  const routePath = backofficeRouteScopePath(routeScope);
  const url = new URL(
    `https://example.test/backoffice/marketplace/${routePath}/marketplace/${listingRef}`,
  );
  const formData = new FormData();
  formData.set("installationRoot", "/workspace/telegram-test-command");
  if (input.version) {
    formData.set("version", input.version);
  }
  for (const [name, value] of Object.entries(input.extraFormEntries ?? {})) {
    formData.set(name, value);
  }
  return action({
    request: new Request(url, {
      method: "POST",
      body: formData,
    }),
    params: {
      publisher: "system",
      packageSlug: "telegram-test-command",
      catalog: "marketplace",
      scopeKind: routeScope.kind,
      scopeId: decodeURIComponent(routePath.split("/")[1]!),
    },
    context: await routeContext(scope),
    url,
  } as never);
};

beforeEach(() => {
  shellMeMock.mockReset();
  requireBackofficeContextMock.mockReset();
  getPublishedListingMock.mockReset();
  getListingStorageMock.mockReset();
  restartMarketplaceIngestionMock.mockReset();
  fetchAutomationReplicaSourceMock.mockReset();
  loadPublishedMarketplacePackageExplorerMock.mockReset();
  automationsForMock.mockClear();
  shellMeMock.mockResolvedValue(authenticatedUser);
  requireBackofficeContextMock.mockImplementation(async (_request, _context, scope) =>
    createBackofficeRequestExecution({
      scope,
      verifiedRequestAuthority: {
        userId: authenticatedUser.user.id,
        personalScope: {
          kind: "user" as const,
          userId: authenticatedUser.user.id,
          jurisdiction: null,
        },
        role: "user",
        organization: { kind: "org" as const, orgId: "org-1", jurisdiction: null },
        administeredMember: null,
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
        scopeRestriction: null,
      },
    }),
  );
  getPublishedListingMock.mockResolvedValue({
    listing: {
      listingId,
      slug: "telegram-test-command",
      latestVersion: "2.0.0",
    },
    versions: [],
    nextVersionCursor: null,
    hasNextVersionPage: false,
  });
  getListingStorageMock.mockResolvedValue(null);
  fetchAutomationReplicaSourceMock.mockImplementation(
    async (_request, _context, resolvedScope) => ({
      resolvedScope,
      adapterIdentity: "automations-test-adapter",
    }),
  );
  loadPublishedMarketplacePackageExplorerMock.mockResolvedValue({
    state: "unavailable",
    message: "This Marketplace listing has no published files.",
  });
  restartMarketplaceIngestionMock.mockResolvedValue({
    listingId,
    version: "1.0.0",
    workflowInstanceId: "marketplace-package-install-1",
    action: "created",
    workflowStatus: "active",
  });
});

describe("marketplace detail loader", () => {
  test("disables personal-scope installation when the user has no organization", async () => {
    shellMeMock.mockResolvedValueOnce({
      ...authenticatedUser,
      organizations: [],
      activeOrganization: null,
    });

    const result = await runLoader({ kind: "user", userId: "user-1", jurisdiction: null });

    assert(!(result instanceof Response));
    assert(result.installationCollectionSource === null);
    // It reads the workspace's own installation, but no organization coordinates one.
    expect(automationsForMock).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "org" }));
  });

  test("personal reload keeps the original coordinator after the active organization changes", async () => {
    shellMeMock.mockResolvedValueOnce({
      ...authenticatedUser,
      organizations: [
        ...authenticatedUser.organizations,
        { organization: { id: "org-2", slug: "second-labs", name: "Second Labs" } },
      ],
      activeOrganization: {
        organization: { id: "org-2", slug: "second-labs", name: "Second Labs" },
      },
    });
    const result = await runLoader(
      { kind: "user", userId: "user-1", jurisdiction: null },
      undefined,
      installationReference,
    );
    assert(!(result instanceof Response));
    assert(result.installationCollectionSource?.resolvedScope.kind === "org");
    assert(result.installationCollectionSource.resolvedScope.organization.id === "org-1");
  });

  test("rejects a persisted coordinator outside the destination organization", async () => {
    const response = await runLoader(
      { kind: "org", orgId: "org-1", jurisdiction: null },
      undefined,
      {
        ...installationReference,
        organizationId: "org-other",
      },
    ).catch((error: unknown) => error);
    assert(response instanceof Response);
    assert(response.status === 404);
    expect(fetchAutomationReplicaSourceMock).not.toHaveBeenCalled();
  });

  test("rejects a persisted personal coordinator after membership is removed", async () => {
    const response = await runLoader(
      { kind: "user", userId: "user-1", jurisdiction: null },
      undefined,
      {
        ...installationReference,
        organizationId: "org-other",
      },
    ).catch((error: unknown) => error);
    assert(response instanceof Response);
    assert(response.status === 404);
    expect(fetchAutomationReplicaSourceMock).not.toHaveBeenCalled();
  });

  test("rejects invalid persisted installation paths before loading workflow data", async () => {
    const response = await runLoader(
      { kind: "org", orgId: "org-1", jurisdiction: null },
      undefined,
      {
        ...installationReference,
        installationRoot: "/workspace/../private",
      },
    ).catch((error: unknown) => error);
    assert(response instanceof Response);
    assert(response.status === 400);
    expect(fetchAutomationReplicaSourceMock).not.toHaveBeenCalled();
  });
});

describe("marketplace ingestion action", () => {
  test("persists the exact release, canonical folder, and personal coordinator after starting", async () => {
    restartMarketplaceIngestionMock.mockResolvedValueOnce({
      listingId,
      version: "1.3.0",
      workflowInstanceId: "marketplace-package-install-1",
      action: "created",
      workflowStatus: "active",
    });
    const result = await runAction({
      scope: { kind: "user", userId: "user-1", jurisdiction: null },
      version: "1.3.0",
      extraFormEntries: { installationRoot: " /workspace/custom-telegram/ " },
    });
    assert(result instanceof Response);
    const destination = new URL(result.headers.get("Location")!, "https://example.test");
    const reference = readMarketplaceInstallationReference(destination.search);
    expect(reference).toEqual(installationReference);
    assert(destination.searchParams.get("packageVersion") === "1.3.0");
    assert(reference);
    const reloaded = await runLoader(
      { kind: "user", userId: "user-1", jurisdiction: null },
      reference.version,
      reference,
    );
    assert(!(reloaded instanceof Response));
    expect(reloaded.installationReference).toMatchObject(installationReference);
  });

  test("ignores forged destination fields and trusts the selected route scope", async () => {
    await runAction({
      version: "1.0.0",
      extraFormEntries: {
        organizationId: "org-other",
        targetScope: backofficeScopePathSegment({
          kind: "user",
          userId: "user-2",
          jurisdiction: null,
        }),
      },
    });

    expect(restartMarketplaceIngestionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        targetScope: { kind: "org", orgId: "org-1", jurisdiction: null },
      }),
      expect.anything(),
    );
  });

  test("rejects another user's personal scope", async () => {
    const result = await runAction({
      scope: { kind: "user", userId: "user-2", jurisdiction: null },
    });

    expect(result).toEqual({
      ok: false,
      message: "You can only install into your personal workspace.",
    });
    expect(restartMarketplaceIngestionMock).not.toHaveBeenCalled();
  });
});
