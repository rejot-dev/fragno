import { assert, beforeEach, describe, expect, test, vi } from "vitest";

const { createDraftListingMock, marketplaceForMock } = vi.hoisted(() => ({
  createDraftListingMock: vi.fn(),
  marketplaceForMock: vi.fn(),
}));

import { RouterContextProvider } from "react-router";

import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { marketplaceListingId } from "@/fragno/marketplace/owner";
import { provideBackofficeShellRequest } from "@/layouts/backoffice-layout.test-support";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { marketplaceListingManagePath } from "./navigation";
import { action, loader } from "./publish";

const authenticatedUser = {
  user: {
    id: "user-1",
    personalScope: { kind: "user", userId: "user-1", jurisdiction: null },
  },
  organizations: [{ organization: { id: "org-1", slug: "acme", name: "Acme" } }],
  activeOrganization: { organization: { id: "org-1", slug: "acme", name: "Acme" } },
};

const listingId = marketplaceListingId({
  ownerScope: { kind: "org", orgId: "org-1" },
  slug: "daily-operations-brief",
});

const marketplace = { createDraftListing: createDraftListingMock };
const context = new RouterContextProvider();
context.set(BackofficeWorkerContext, {
  runtime: { objects: { marketplace: { for: marketplaceForMock } } },
} as never);
provideBackofficeShellRequest(context, {
  me: authenticatedUser as unknown as BackofficeMeData,
  routeScope: {
    kind: "org",
    organization: authenticatedUser.organizations[0].organization,
  } as never,
});
// A workspace that is not an organization's, such as a personal one, has nothing to publish as.
const personalContext = new RouterContextProvider();
personalContext.set(BackofficeWorkerContext, {
  runtime: { objects: { marketplace: { for: marketplaceForMock } } },
} as never);
provideBackofficeShellRequest(personalContext, {
  me: authenticatedUser as unknown as BackofficeMeData,
  routeScope: authenticatedUser.user.personalScope as never,
});

const NEW_DRAFT_URL = "https://example.test/backoffice/marketplace/org/acme/organization/new";
const NEW_DRAFT_PARAMS = { scopeKind: "org", scopeId: "acme", catalog: "organization" };

const publishRequest = (submittedOrganizationSlug = "acme") => {
  const formData = new FormData();
  // The workspace names the publisher; a submitted organization is ignored.
  formData.set("ownerOrgSlug", submittedOrganizationSlug);
  formData.set("visibility", "organization");
  formData.set("slug", "daily-operations-brief");
  formData.set("version", "1.0.0");
  formData.set("name", "Daily operations brief");
  formData.set("summary", "Build and deliver a concise daily operations report.");
  formData.set(
    "description",
    "Collects operational events and produces a daily report for the configured channel.",
  );
  formData.set("category", "operations");
  formData.set("tags", "reporting, scheduled");
  return new Request(NEW_DRAFT_URL, {
    method: "POST",
    body: formData,
  });
};

beforeEach(() => {
  createDraftListingMock.mockReset();
  marketplaceForMock.mockReset();
  marketplaceForMock.mockReturnValue({ commands: marketplace });
  createDraftListingMock.mockResolvedValue({
    ok: true,
    value: {
      listingId,
      slug: "daily-operations-brief",
      version: "1.0.0",
      created: true,
    },
  });
});

describe("marketplace draft loader", () => {
  test("publishes as the workspace's organization", async () => {
    const url = new URL(NEW_DRAFT_URL);
    const result = await loader({
      params: NEW_DRAFT_PARAMS,
      request: new Request(url),
      context,
      url,
    } as never);

    assert(!(result instanceof Response));
    expect(result.organization).toEqual({ slug: "acme", name: "Acme" });
  });

  test("is not found outside an organization's workspace", async () => {
    const url = new URL("https://example.test/backoffice/marketplace/user/user-1/marketplace/new");
    const response = await loader({
      params: NEW_DRAFT_PARAMS,
      request: new Request(url),
      context: personalContext,
      url,
    } as never).catch((error: unknown) => error);

    assert(response instanceof Response);
    assert(response.status === 404);
  });
});

describe("marketplace draft creation action", () => {
  test("creates a metadata-only draft using authenticated publisher identity", async () => {
    const response = await action({
      params: NEW_DRAFT_PARAMS,
      request: publishRequest(),
      context,
      url: new URL(NEW_DRAFT_URL),
    } as never);

    assert(response instanceof Response);
    assert(response.status === 302);
    assert(
      response.headers.get("location") ===
        marketplaceListingManagePath({
          listingId,
          organizationSlug: "acme",
          catalog: "organization",
          result: { created: "1.0.0" },
        }),
    );
    expect(marketplaceForMock).toHaveBeenCalledWith({ kind: "org", orgId: "org-1" });
    expect(createDraftListingMock).toHaveBeenCalledWith({
      owner: {
        scope: { kind: "org", orgId: "org-1" },
        publisherName: "Acme",
      },
      slug: "daily-operations-brief",
      version: "1.0.0",
      metadata: {
        name: "Daily operations brief",
        summary: "Build and deliver a concise daily operations report.",
        description:
          "Collects operational events and produces a daily report for the configured channel.",
        category: "operations",
        tags: ["reporting", "scheduled"],
      },
    });
  });

  test("returns stable marketplace operation failures", async () => {
    createDraftListingMock.mockResolvedValue({
      ok: false,
      error: {
        code: "MARKETPLACE_LISTING_CONFLICT",
        message: "Marketplace listing daily-operations-brief already exists.",
      },
    });

    const result = await action({
      params: NEW_DRAFT_PARAMS,
      request: publishRequest(),
      context,
      url: new URL(NEW_DRAFT_URL),
    } as never);

    expect(result).toEqual({
      ok: false,
      message: "Marketplace listing daily-operations-brief already exists.",
    });
  });

  test("publishes as the workspace's organization whatever organization is submitted", async () => {
    const response = await action({
      params: NEW_DRAFT_PARAMS,
      request: publishRequest("org-other"),
      context,
      url: new URL(NEW_DRAFT_URL),
    } as never);

    assert(response instanceof Response);
    expect(createDraftListingMock).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: { scope: { kind: "org", orgId: "org-1" }, publisherName: "Acme" },
      }),
    );
  });
});
