import { describe, expect, test } from "vitest";

import { marketplaceVersionSchema } from "@leyway/api/v0/marketplace";

import { compareMarketplaceVersions } from "./version";

describe("compareMarketplaceVersions", () => {
  test.each([
    ["1.1.0", "1.0.0"],
    ["2.0.0", "1.99.99"],
    ["1.0.0", "1.0.0-beta.2"],
    ["1.0.0-beta.10", "1.0.0-beta.2"],
    ["1.0.0-rc.1", "1.0.0-beta.99"],
  ])("orders %s after %s", (newer, older) => {
    expect(compareMarketplaceVersions(newer, older)).toBeGreaterThan(0);
    expect(compareMarketplaceVersions(older, newer)).toBeLessThan(0);
  });
});

describe("marketplaceVersionSchema", () => {
  test.each(["01.0.0", "1.01.0", "1.0.01", "1.0.0-01", "1.0.0-alpha..1", "1.0.0-alpha."])(
    "rejects noncanonical version %s",
    (version) => {
      expect(() => marketplaceVersionSchema.parse(version)).toThrow();
    },
  );
});
