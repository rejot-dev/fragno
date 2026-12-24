import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";

import { callBetterAuth, getBackofficeMe } from "@/fragno/auth/auth-server";

import { action, loader } from "./login";

vi.mock("@/fragno/auth/auth-server", async (importOriginal) => ({
  ...(await importOriginal()),
  callBetterAuth: vi.fn(),
  getBackofficeMe: vi.fn(),
}));
const createLoaderArgs = (url: string) =>
  ({
    request: new Request(url),
    url: new URL(url),
    context: {} as never,
    params: {},
  }) as unknown as Parameters<typeof loader>[0];
const createActionArgs = (url: string, body: Record<string, string>) =>
  ({
    request: new Request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ intent: "sign_in", ...body }),
    }),
    url: new URL(url),
    context: {} as never,
    params: {},
  }) as unknown as Parameters<typeof action>[0];
const requireResponse = (result: unknown): Response => {
  assert(result instanceof Response);
  return result;
};
describe("backoffice login route", () => {
  beforeEach(() => {
    vi.mocked(getBackofficeMe).mockResolvedValue({ status: "missing" });
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("redirects an authenticated JWT user", async () => {
    vi.stubEnv("MODE", "development");
    vi.mocked(getBackofficeMe).mockResolvedValue({
      status: "authenticated",
      me: {} as never,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    });

    const response = requireResponse(
      await loader(
        createLoaderArgs("https://example.com/backoffice/login?returnTo=%2Fbackoffice%2Fsettings"),
      ),
    );
    assert(response.headers.get("Location") === "/backoffice/settings");
    expect(callBetterAuth).not.toHaveBeenCalled();
  });

  it("renders sign-in for device authorization even when a Backoffice JWT exists", async () => {
    vi.stubEnv("MODE", "development");
    vi.mocked(getBackofficeMe).mockResolvedValue({
      status: "authenticated",
      me: {} as never,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    });

    await expect(
      loader(
        createLoaderArgs(
          "https://example.com/backoffice/login?returnTo=%2Fbackoffice%2Fdevice%3Fuser_code%3DME7L-5UAH",
        ),
      ),
    ).resolves.toEqual({
      kind: "backoffice",
      locale: "en",
      returnTo: "/backoffice/device?user_code=ME7L-5UAH",
      signUpSource: { referringDomain: null, utmSource: null },
      signUpPath: "/backoffice/sign-up?returnTo=%2Fbackoffice%2Fdevice%3Fuser_code%3DME7L-5UAH",
      oauthQuery: null,
      authError: null,
    });
    expect(getBackofficeMe).not.toHaveBeenCalled();
  });

  it("signs in and opens the destination with the new session", async () => {
    vi.stubEnv("MODE", "production");
    vi.mocked(callBetterAuth).mockResolvedValueOnce(
      Response.json(
        { user: { id: "user_123" } },
        { headers: { "set-cookie": "session=abc; Path=/api/auth; HttpOnly" } },
      ),
    );

    const response = requireResponse(
      await action(
        createActionArgs("https://example.com/backoffice/login?returnTo=%2Fbackoffice%2Fsettings", {
          email: "dev@fragno.test",
          password: "password123",
        }),
      ),
    );
    assert(response.headers.get("Location") === "/backoffice/settings");
    // The destination mints its access token from the session; the old one is cleared.
    expect(response.headers.getSetCookie()).toEqual([
      "session=abc; Path=/api/auth; HttpOnly",
      "fragno-backoffice.access_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
      "__Host-fragno-backoffice.access_token=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    ]);
    expect(callBetterAuth).toHaveBeenCalledOnce();
    expect(callBetterAuth).toHaveBeenCalledWith(
      expect.any(Request),
      expect.anything(),
      "/sign-in/email",
      {
        method: "POST",
        body: JSON.stringify({ email: "dev@fragno.test", password: "password123" }),
      },
    );
  });
});
