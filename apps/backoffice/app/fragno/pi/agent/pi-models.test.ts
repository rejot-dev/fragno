import { describe, expect, test } from "vitest";

import { createPiModels, listAvailablePiModels } from "./pi-models";

describe("listAvailablePiModels", () => {
  test("returns no models when no durable provider credentials are configured", async () => {
    const models = createPiModels({});

    expect(await listAvailablePiModels(models)).toEqual([]);
  });
});
