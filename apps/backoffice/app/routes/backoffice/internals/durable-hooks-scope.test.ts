import { describe, expect, it } from "vitest";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";

import { resolveDurableHooksScopeSelection } from "./durable-hooks-scope";

const organization = { id: "org_123", slug: "acme", jurisdiction: null };
const scopes = {
  org: { kind: "org", organization, label: "Acme" },
  project: {
    kind: "project",
    owner: { kind: "org", organization },
    project: { id: "project_1", slug: "launch-plan" },
    label: "Launch Plan",
  },
  user: { kind: "user", userId: "user_1", label: "operator@example.com", jurisdiction: null },
  system: { kind: "system", label: "System" },
} satisfies Record<string, BackofficeScopeSelection>;

describe("resolveDurableHooksScopeSelection", () => {
  it("rejects objects that the registry policy does not allow for the selected scope", () => {
    expect(
      resolveDurableHooksScopeSelection({
        scope: scopes.user,
        objectId: "auth",
      }),
    ).toBeNull();
    expect(
      resolveDurableHooksScopeSelection({
        scope: scopes.system,
        objectId: "api",
      }),
    ).toBeNull();
  });
});
