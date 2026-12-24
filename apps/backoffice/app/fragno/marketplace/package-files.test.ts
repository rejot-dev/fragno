import { describe, expect, test } from "vitest";

import { marketplaceRootPackageFilePath, marketplaceVersionPackageFilePath } from "./package-files";

describe("marketplace package paths", () => {
  test("rejects root files that conflict with version directories", () => {
    expect(() => marketplaceRootPackageFilePath("1.0.0/README.md")).toThrow(
      "conflicts with a version directory",
    );
  });

  test("rejects invalid relative package paths", () => {
    expect(() => marketplaceVersionPackageFilePath("1.0.0", "../README.md")).toThrow(
      "contains an invalid path segment",
    );
  });
});
