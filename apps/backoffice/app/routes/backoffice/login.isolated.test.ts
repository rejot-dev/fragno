import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";

import { callBetterAuth, getBackofficeMe } from "@/fragno/auth/auth-server";
import { requestEmailVerificationResend } from "@/fragno/auth/email-verification.server";

import { action, loader } from "./login";

vi.mock("@/fragno/auth/auth-server", async (importOriginal) => ({
  ...(await importOriginal()),
  callBetterAuth: vi.fn(),
  getBackofficeMe: vi.fn(),
}));
vi.mock("@/fragno/auth/email-verification.server", () => ({
  requestEmailVerificationResend: vi.fn(),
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

  it("renders sign-in in production", async () => {
    vi.stubEnv("MODE", "production");

    await expect(
      loader(
        createLoaderArgs(
          // The landing site's link into the app, which sent a visitor without an account here.
          "https://example.com/backoffice/login?returnTo=%2Fbackoffice%3Fref%3Dwww.linkedin.com%26utm_source%3Dnewsletter",
        ),
      ),
    ).resolves.toEqual({
      kind: "backoffice",
      locale: "en",
      returnTo: "/backoffice?ref=www.linkedin.com&utm_source=newsletter",
      signUpSource: { referringDomain: "www.linkedin.com", utmSource: "newsletter" },
      oauthQuery: null,
      authError: null,
    });
  });

  it("shows a helpful error returned by Better Auth", async () => {
    await expect(
      loader(
        createLoaderArgs(
          "https://example.com/backoffice/login?error=signup_disabled&error_description=technical",
        ),
      ),
    ).resolves.toEqual({
      kind: "backoffice",
      locale: "en",
      returnTo: "/backoffice",
      signUpSource: { referringDomain: null, utmSource: null },
      oauthQuery: null,
      authError: {
        title: "Account creation is not available",
        message: "Use an existing Leyway account or open your sign-up link.",
      },
    });
  });

  it("uses a safe fallback for an unknown error code", async () => {
    await expect(
      loader(
        createLoaderArgs(
          "https://example.com/backoffice/login?error=provider_failure&error_description=GitHub+is+temporarily+unavailable.",
        ),
      ),
    ).resolves.toMatchObject({
      authError: {
        title: "Authentication could not be completed",
        message: "Try again or use your Leyway email and password to continue.",
      },
    });
  });

  it("recognizes every Better Auth redirect error code", async () => {
    const errorCodes = [
      "invalid_callback_request",
      "invalid_code",
      "internal_server_error",
      "state_not_found",
      "state_invalid",
      "state_mismatch",
      "no_code",
      "no_callback_url",
      "oauth_provider_not_found",
      "email_not_found",
      "email_doesn't_match",
      "unable_to_get_user_info",
      "unable_to_link_account",
      "unable_to_create_user",
      "unable_to_create_session",
      "account_not_linked",
      "account_already_linked_to_different_user",
      "signup_disabled",
    ];

    for (const errorCode of errorCodes) {
      const url = new URL("https://example.com/backoffice/login");
      url.searchParams.set("error", errorCode);
      const result = await loader(createLoaderArgs(url.toString()));
      assert(!(result instanceof Response) && result.kind === "backoffice");
      assert(result.authError);
      expect(result.authError.title).not.toMatch(/github|sign-?in/i);
      expect(result.authError.message).not.toMatch(/github|sign-?in/i);
    }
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

  it("preserves Better Auth's verification-required response", async () => {
    vi.stubEnv("MODE", "development");
    vi.mocked(callBetterAuth).mockResolvedValue(
      Response.json(
        { code: "EMAIL_NOT_VERIFIED", message: "Verify your email before signing in." },
        { status: 403 },
      ),
    );

    await expect(
      action(
        createActionArgs("https://example.com/backoffice/login", {
          email: "dev@fragno.test",
          password: "password123",
        }),
      ),
    ).resolves.toEqual({
      state: "verification_required",
      email: "dev@fragno.test",
      resend: "available",
      message: "Verify your email before signing in.",
    });
  });

  it("requests another verification email", async () => {
    vi.stubEnv("MODE", "development");
    vi.mocked(requestEmailVerificationResend).mockResolvedValue({
      status: "accepted",
      email: "dev@fragno.test",
    });

    await expect(
      action(
        createActionArgs("https://example.com/backoffice/login", {
          intent: "resend",
          email: "dev@fragno.test",
        }),
      ),
    ).resolves.toMatchObject({ state: "verification_required", resend: "accepted" });
  });
});
