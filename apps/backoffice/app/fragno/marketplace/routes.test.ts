import { afterAll, assert, describe, expect, test } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { buildDatabaseFragmentsTest } from "@fragno-dev/test";

import { marketplaceFragmentDefinition } from "./definition";
import { marketplaceRoutes } from "./routes";

describe("marketplace public routes", async () => {
  const { fragments, test: testContext } = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withFragment(
      "marketplace",
      instantiate(marketplaceFragmentDefinition)
        .withConfig({ scope: { kind: "system" }, now: () => new Date() })
        .withRoutes([marketplaceRoutes]),
    )
    .build();

  const fragment = fragments.marketplace.fragment;

  afterAll(async () => {
    await testContext.cleanup();
  });

  test("maps invalid query metadata and missing listings", async () => {
    const invalidQuery = await fragment.callRoute("GET", "/listings", {
      query: { category: "not-a-category" },
    });
    assert(invalidQuery.type === "error");
    assert(invalidQuery.status === 400);
    expect(invalidQuery.error).toMatchObject({ code: "MARKETPLACE_INPUT_INVALID" });

    const invalidListingId = await fragment.callRoute("GET", "/listings/:listingId", {
      pathParams: { listingId: "INVALID LISTING ID" },
    });
    assert(invalidListingId.type === "error");
    assert(invalidListingId.status === 400);
    expect(invalidListingId.error).toMatchObject({ code: "MARKETPLACE_INPUT_INVALID" });

    const missing = await fragment.callRoute("GET", "/listings/:listingId", {
      pathParams: { listingId: "system#missing-listing" },
    });
    assert(missing.type === "error");
    assert(missing.status === 404);
    expect(missing.error).toMatchObject({ code: "MARKETPLACE_LISTING_NOT_FOUND" });
  });
});
