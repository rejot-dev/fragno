import { assert, describe, expect, it } from "vitest";

import {
  assertBackofficeObjectAddressAllowed,
  isBackofficeObjectAvailableInContext,
  type BackofficeObjectScope,
} from "./object-registry";

const scopedAddress = (
  binding: "OTP" | "AUTOMATIONS" | "PROJECT_CONNECTOR" | "UPLOAD",
  scope: BackofficeObjectScope,
) => ({
  binding,
  scope,
});

describe("Backoffice object context availability", () => {
  it("rejects object bindings that do not support the selected context", () => {
    assert(
      !isBackofficeObjectAvailableInContext("RESEND", {
        kind: "user",
        userId: "user-1",
        jurisdiction: null,
      }),
    );
    assert(
      !isBackofficeObjectAvailableInContext("RESEND", {
        kind: "project",
        owner: { kind: "org", orgId: "org-1", jurisdiction: null },
        projectId: "project-1",
      }),
    );
  });
});

describe("Connector object scope policy", () => {
  it("allows user and organization ownership and rejects project ownership", () => {
    expect(() =>
      assertBackofficeObjectAddressAllowed(
        scopedAddress("PROJECT_CONNECTOR", { kind: "user", userId: "user-1", jurisdiction: null }),
      ),
    ).not.toThrow();
    expect(() =>
      assertBackofficeObjectAddressAllowed(
        scopedAddress("PROJECT_CONNECTOR", { kind: "org", orgId: "org-1", jurisdiction: null }),
      ),
    ).not.toThrow();
    expect(() =>
      assertBackofficeObjectAddressAllowed(
        scopedAddress("PROJECT_CONNECTOR", {
          kind: "project",
          owner: { kind: "org", orgId: "org-1", jurisdiction: null },
          projectId: "project-1",
        }),
      ),
    ).toThrow("cannot be instantiated with project scope");
  });
});
