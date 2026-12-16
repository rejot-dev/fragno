import { describe, expect, it } from "vitest";

import {
  listBackofficeAvailableScopes,
  parseBackofficeScope,
  resolveDefaultBackofficeScope,
} from "./backoffice-client.js";

describe("parseBackofficeScope", () => {
  it("parses encoded organization slugs and project identifiers", () => {
    expect(parseBackofficeScope("org:acme")).toEqual({
      kind: "org",
      orgSlug: "acme",
    });
    expect(parseBackofficeScope("project:org:org%2Fone:project%3Atwo")).toEqual({
      kind: "project",
      owner: { kind: "org", orgSlug: "org/one" },
      projectId: "project:two",
    });
  });

  it("rejects unsupported scope shapes", () => {
    expect(() => parseBackofficeScope("project:missing-project")).toThrow(
      "Invalid Backoffice scope",
    );
  });
});

describe("listBackofficeAvailableScopes", () => {
  it("presents organization scopes by slug and marks the active organization as default", () => {
    const me = {
      user: {
        id: "user-1",
        email: "admin@example.com",
        role: "admin" as const,
        jurisdiction: null,
      },
      activeOrganizationId: "org-1",
      organizations: [
        { organization: { id: "org-1", name: "Acme", slug: "acme", jurisdiction: null } },
        { organization: { id: "org-2", name: "Other", slug: "other", jurisdiction: null } },
      ],
    };

    expect(listBackofficeAvailableScopes(me)).toEqual([
      { argument: "org:acme", label: "Acme", isDefault: true },
      { argument: "org:other", label: "Other", isDefault: false },
      { argument: "user:user-1", label: "admin@example.com", isDefault: false },
      { argument: "system", label: "System administrator", isDefault: false },
    ]);
    expect(resolveDefaultBackofficeScope(me)).toEqual({ kind: "org", orgSlug: "acme" });
  });
});
