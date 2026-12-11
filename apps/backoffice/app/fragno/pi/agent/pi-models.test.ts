import { describe, expect, test } from "vitest";

import { createPiModels, listAvailablePiModels } from "./pi-models";

describe("listAvailablePiModels", () => {
  test("returns no models when no durable provider credentials are configured", async () => {
    const models = createPiModels({});

    expect(await listAvailablePiModels(models)).toEqual([]);
  });

  test("returns only supported models from credential-configured providers", async () => {
    const models = createPiModels({
      OPENAI_API_KEY: "test-openai-key",
      ANTHROPIC_API_KEY: "test-anthropic-key",
      GEMINI_API_KEY: "test-gemini-key",
      BEDROCK_AWS_ACCESS_KEY_ID: "test-bedrock-key-id",
      BEDROCK_AWS_SECRET_ACCESS_KEY: "test-bedrock-secret",
    });

    expect(await listAvailablePiModels(models)).toEqual([
      {
        provider: "openai",
        modelId: "gpt-6-luna",
        label: "GPT-6 Luna",
        contextWindow: 272_000,
        thinkingLevels: ["off", "low", "medium", "high", "xhigh", "max"],
      },
      {
        provider: "openai",
        modelId: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        contextWindow: 272_000,
        thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        provider: "amazon-bedrock",
        modelId: "anthropic.claude-opus-5-5",
        label: "Claude Opus 5.5",
        contextWindow: 1_000_000,
        thinkingLevels: ["minimal", "low", "medium", "high", "xhigh", "max"],
      },
      {
        provider: "amazon-bedrock",
        modelId: "anthropic.claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        contextWindow: 1_000_000,
        thinkingLevels: ["minimal", "low", "medium", "high", "xhigh", "max"],
      },
      {
        provider: "google",
        modelId: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        contextWindow: 1_048_576,
        thinkingLevels: ["low", "medium", "high"],
      },
    ]);
  });
});
