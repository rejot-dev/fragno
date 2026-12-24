import { afterEach, describe, expect, test, vi } from "vitest";

import { getSystemOtpDurableObject } from "@/worker-runtime/durable-objects";

import { loader } from "./verify-email";

vi.mock("@/worker-runtime/durable-objects", () => ({
  getSystemOtpDurableObject: vi.fn(),
}));

const createLoaderArgs = (url: string) =>
  ({
    request: new Request(url),
    url: new URL(url),
    context: {} as never,
    params: {},
  }) as unknown as Parameters<typeof loader>[0];

describe("backoffice email verification route", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("loads confirmation input without mutating during GET", () => {
    expect(
      loader(
        createLoaderArgs(
          "https://example.com/backoffice/verify-email?userId=user_123&code=ABC12345",
        ),
      ),
    ).toEqual({ state: "ready", userId: "user_123", code: "ABC12345" });
    expect(getSystemOtpDurableObject).not.toHaveBeenCalled();
  });

  test("rejects incomplete verification links", () => {
    expect(loader(createLoaderArgs("https://example.com/backoffice/verify-email"))).toEqual({
      state: "result",
      result: "incomplete",
    });
  });
});
