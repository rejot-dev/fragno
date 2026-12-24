import { describe, expect, test } from "vitest";

import { automationActorsSchema, type AutomationActors } from "@leyway/api/v0/automation";

const telegramInitiator = {
  scope: "external",
  source: "telegram",
  type: "chat",
  id: "1001",
  role: "initiator",
} as const satisfies AutomationActors["initiator"];

const userPrincipal = {
  scope: "internal",
  type: "user",
  id: "user-1",
  role: "principal",
} as const satisfies NonNullable<AutomationActors["principal"]>;

describe("AutomationActors", () => {
  test("rejects actors placed in the wrong structural slot", () => {
    expect(() =>
      automationActorsSchema.parse({
        initiator: telegramInitiator,
        principal: {
          scope: "internal",
          type: "agent",
          id: "agent-1",
          role: "assistant",
        },
        delegation: [],
      }),
    ).toThrow();

    expect(() =>
      automationActorsSchema.parse({
        initiator: telegramInitiator,
        principal: null,
        delegation: [userPrincipal],
      }),
    ).toThrow();
  });

  test("rejects duplicate identities across slots and delegation", () => {
    expect(() =>
      automationActorsSchema.parse({
        initiator: telegramInitiator,
        principal: null,
        delegation: [
          {
            ...telegramInitiator,
            role: "delegate",
          },
        ],
      }),
    ).toThrow("Automation actor provenance contains duplicate identities");
  });

  test("requires sources only on external actors and rejects unknown actor fields", () => {
    expect(() =>
      automationActorsSchema.parse({
        initiator: {
          scope: "external",
          type: "chat",
          id: "1001",
          role: "initiator",
        },
        principal: null,
        delegation: [],
      }),
    ).toThrow();

    expect(() =>
      automationActorsSchema.parse({
        initiator: {
          scope: "internal",
          source: "telegram",
          type: "user",
          id: "user-1",
          role: "initiator",
        },
        principal: null,
        delegation: [],
      }),
    ).toThrow();

    expect(() =>
      automationActorsSchema.parse({
        initiator: { ...telegramInitiator, email: "user@example.com" },
        principal: null,
        delegation: [],
      }),
    ).toThrow();
  });
});
