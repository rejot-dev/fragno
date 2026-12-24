import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { DurableHookAttempt } from "@fragno-dev/db/hooks";
import { FragnoId } from "@fragno-dev/db/schema";

const { enterSpan, setAttribute, setAttributes } = vi.hoisted(() => {
  const setAttribute = vi.fn();
  const setAttributes = vi.fn();
  return {
    setAttribute,
    setAttributes,
    enterSpan: vi.fn((_name: string, callback: (span: unknown) => unknown) =>
      callback({ isTraced: true, setAttribute, setAttributes }),
    ),
  };
});

vi.mock("cloudflare:workers", () => ({ tracing: { enterSpan } }));

import { createCloudflareDurableHooksInstrumentation } from "./cloudflare-durable-hooks-instrumentation";

const cloudflareDurableHooksInstrumentation = createCloudflareDurableHooksInstrumentation({
  scope: "org/org-1",
  scopeKind: "org",
  orgId: "org-1",
  projectId: null,
  appId: null,
});

const attempt: DurableHookAttempt = {
  namespace: "auth",
  hookId: FragnoId.fromExternal("hook-1", 0),
  hookName: "onOrganizationCreated",
  idempotencyKey: "nonce-1",
  attempt: 2,
  maxAttempts: 5,
  createdAt: new Date("2026-07-23T00:00:00.000Z"),
  propagationContext: {
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-1111111111111111-01",
  },
};

describe("Cloudflare durable hooks instrumentation", () => {
  beforeEach(() => {
    enterSpan.mockClear();
    setAttribute.mockClear();
    setAttributes.mockClear();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("falls back to direct execution when the runtime skips the span callback", async () => {
    enterSpan.mockImplementationOnce(() => undefined);
    const execute = vi.fn(async () => "completed");

    await expect(cloudflareDurableHooksInstrumentation.runAttempt(attempt, execute)).resolves.toBe(
      "completed",
    );

    expect(execute).toHaveBeenCalledOnce();
  });

  test("falls back to direct execution when custom spans are unavailable", async () => {
    enterSpan.mockImplementationOnce(() => {
      throw new Error("custom spans unavailable");
    });
    const execute = vi.fn(async () => "completed");

    await expect(cloudflareDurableHooksInstrumentation.runAttempt(attempt, execute)).resolves.toBe(
      "completed",
    );

    expect(execute).toHaveBeenCalledOnce();
    expect(console.info).toHaveBeenCalledTimes(2);
  });

  test("preserves attempt failures", async () => {
    const failure = new Error("hook failed");
    const execute = vi.fn(async () => {
      throw failure;
    });

    await expect(cloudflareDurableHooksInstrumentation.runAttempt(attempt, execute)).rejects.toBe(
      failure,
    );

    expect(execute).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(
      "fragno.durable_hook.attempt.failed",
      expect.objectContaining({
        hookName: "onOrganizationCreated",
        errorName: "Error",
        errorMessage: "hook failed",
      }),
    );
  });
});
