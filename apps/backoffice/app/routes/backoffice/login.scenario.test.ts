import { assert, expect, test, vi } from "vitest";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { issueBackofficeTokenResultSchema } from "@/fragno/auth/contracts";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { establishBackofficeAuthenticatedRequest } from "@/layouts/backoffice-authenticated-request.server";
import {
  establishBackofficeShellRequest,
  getBackofficeShellRequest,
} from "@/layouts/backoffice-shell-request.server";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { OtpObject } from "../../../workers/otp-object";
import { UploadObject } from "../../../workers/upload-object";
import { buildBackofficeLoginPath } from "./auth-navigation";
import { gitHubSignInRequest } from "./github-sign-in";
import { action, loader } from "./login";
import { action as signUpAction } from "./sign-up";

const scenarioObjects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  OTP: (input) => new OtpObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const origin = "https://backoffice.example";

function loginScenarioRouterContext(ctx: BackofficeScenarioContext, request: Request) {
  return createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
}

function setCookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .filter((value) => !value.includes("Max-Age=0"))
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

/** Opens a workspace page through both Backoffice middlewares and returns its shell. */
async function openWorkspace(
  ctx: BackofficeScenarioContext,
  path: string,
  cookie: string,
  orgSlug: string,
) {
  const request = new Request(new URL(path, origin), { headers: { cookie } });
  const context = loginScenarioRouterContext(ctx, request);
  const args = {
    request,
    context,
    url: new URL(request.url),
    params: { scopeKind: "org", scopeId: orgSlug },
  };
  await establishBackofficeAuthenticatedRequest(args, () =>
    establishBackofficeShellRequest(args, async () => new Response()),
  );
  return getBackofficeShellRequest(context);
}

test.each([
  "dashboard/org/{slug}?selection=route&selected=route-1",
  "integrations/org/{slug}/mcp?oauth=success&server=agensi",
])(
  "password login after clearing browser data returns to the slug-backed %s page",
  async (destination) => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: `password login preserves the organization slug for ${destination}`,
        env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false", SIGN_UP_ACCESS_CODES_REQUIRED: "false" },
        vars: () => ({ session: "" }),
        steps: ({ when, then }) => [
          when.auth.signUp({
            email: "login-navigation@example.test",
            captureSessionCookieAs: "session",
          }),
          when.auth.createOrganization({
            cookie: ({ vars }) => vars.session,
            name: "Login Navigation",
            slug: "login-navigation",
          }),
          then.assert(
            "fresh login opens the original workspace with valid credentials",
            async (ctx) => {
              const exchange = await ctx.runtime.objects.auth.singleton().http.fetch(
                new Request(`${origin}/api/auth/backoffice-token`, {
                  method: "POST",
                  headers: { cookie: ctx.vars.session, origin, "content-type": "application/json" },
                  body: JSON.stringify({ selection: "preferred" }),
                }),
              );
              assert(exchange.ok, await exchange.clone().text());
              const { organization } = issueBackofficeTokenResultSchema.parse(
                await exchange.json(),
              );
              assert(organization);
              assert.notEqual(organization.id, organization.slug);
              const returnTo = `/backoffice/${destination.replace("{slug}", organization.slug)}`;
              const loginUrl = new URL(buildBackofficeLoginPath(returnTo), origin);

              // Browser data has been cleared: neither the session nor the access JWT is sent.
              const loginRequest = new Request(loginUrl);
              const loginPage = await loader({
                request: loginRequest,
                context: loginScenarioRouterContext(ctx, loginRequest),
                params: {},
                pattern: "/backoffice/login",
                url: loginUrl,
              });
              assert(!(loginPage instanceof Response));
              expect(loginPage).toMatchObject({ returnTo });

              const signInRequest = new Request(loginUrl, {
                method: "POST",
                headers: { origin },
                body: new URLSearchParams({
                  intent: "sign_in",
                  email: "login-navigation@example.test",
                  password: "password123",
                }),
              });
              const response = await action({
                request: signInRequest,
                context: loginScenarioRouterContext(ctx, signInRequest),
                params: {},
                pattern: "/backoffice/login",
                url: loginUrl,
              });
              assert(response instanceof Response, JSON.stringify(response));
              assert.equal(response.status, 302);
              assert.equal(response.headers.get("location"), returnTo);

              // The destination mints its access token from the session, then reopens itself.
              let cookie = setCookies(response);
              const minted = await openWorkspace(ctx, returnTo, cookie, organization.slug).catch(
                (error: unknown) => error,
              );
              assert(minted instanceof Response, String(minted));
              assert.equal(minted.headers.get("location"), returnTo);
              cookie = `${cookie}; ${setCookies(minted)}`;

              const opened = await openWorkspace(ctx, returnTo, cookie, organization.slug);
              expect(opened.route).toMatchObject({
                status: "resolved",
                execution: { scope: { kind: "org", orgId: organization.id } },
              });
              expect(opened.resolvedScope).toMatchObject({ kind: "org", organization });
            },
          ),
        ],
      }),
    );
  },
);

/** Opens the login page as a browser with no session would, at the path a redirect named. */
async function openLogin(ctx: BackofficeScenarioContext, path: string) {
  const url = new URL(path, origin);
  const request = new Request(url);
  const page = await loader({
    request,
    context: loginScenarioRouterContext(ctx, request),
    params: {},
    pattern: "/backoffice/login",
    url,
  });
  assert(!(page instanceof Response) && page.kind === "backoffice");
  return page;
}

/** Follows the login page's GitHub button as someone GitHub knows and Backoffice does not. */
async function continueWithGitHub(
  ctx: BackofficeScenarioContext,
  page: Awaited<ReturnType<typeof openLogin>>,
): Promise<Response> {
  const auth = ctx.runtime.objects.auth.singleton();
  const email = "octo@example.test";
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://github.com/login/oauth/access_token") {
      return Response.json({ access_token: "github-access-token", token_type: "bearer" });
    }
    if (url === "https://api.github.com/user") {
      return Response.json({ id: 4242, login: "octo", name: "Octo", email });
    }
    if (url === "https://api.github.com/user/emails") {
      return Response.json([{ email, primary: true, verified: true }]);
    }
    throw new Error(`Unexpected GitHub request '${url}'.`);
  });
  try {
    const start = await auth.http.fetch(
      new Request(`${origin}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify(
          gitHubSignInRequest(
            {
              returnTo: page.returnTo,
              oauthQuery: page.oauthQuery,
              accessCode: null,
              signUpSource: page.signUpSource,
            },
            origin,
          ),
        ),
      }),
    );
    assert(start.ok, await start.clone().text());
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
    assert(state);
    return await auth.http.fetch(
      new Request(
        `${origin}/api/auth/callback/github?code=github-code&state=${encodeURIComponent(state)}`,
        { headers: { cookie: setCookies(start) }, redirect: "manual" },
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

test("someone who opens the app from a tagged link signs up under its source, also after GitHub turns them away", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "a visit's source survives the login page and GitHub's rejection",
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false", SIGN_UP_ACCESS_CODES_REQUIRED: "true" },
      steps: ({ then }) => [
        then.assert("the account made after the detour carries the link's source", async (ctx) => {
          // The landing site's link into the app, opened by a visitor without an account.
          const link = new URL("/backoffice?ref=www.linkedin.com&utm_source=newsletter", origin);
          const opened = new Request(link);
          const args = {
            request: opened,
            context: loginScenarioRouterContext(ctx, opened),
            url: link,
            params: {},
          };
          const sentToLogin = await establishBackofficeAuthenticatedRequest(
            args,
            async () => new Response(),
          ).catch((error: unknown) => error);
          assert(sentToLogin instanceof Response, String(sentToLogin));
          const loginPath = sentToLogin.headers.get("location");
          assert(loginPath);

          const login = await openLogin(ctx, loginPath);
          const source = { referringDomain: "www.linkedin.com", utmSource: "newsletter" };
          expect(login.signUpSource).toEqual(source);

          // GitHub has no account to sign in and no access code to make one with.
          const rejected = await continueWithGitHub(ctx, login);
          assert.equal(rejected.status, 302);
          const returned = new URL(rejected.headers.get("location") ?? "");
          assert.equal(returned.pathname, "/backoffice/login");
          const loginAgain = await openLogin(ctx, `${returned.pathname}${returned.search}`);
          expect(loginAgain.authError).not.toBeNull();
          expect(loginAgain.returnTo).toBe(login.returnTo);

          // They follow "Create an account" and sign up with a code.
          const created = await ctx.runtime.objects.otp.singleton().commands.createAccessCode({
            label: "Friends",
            codeSource: "random",
            expiresInDays: null,
          });
          assert(created.ok);
          const signUpUrl = new URL(loginAgain.signUpPath, origin);
          const signUp = new Request(signUpUrl, {
            method: "POST",
            headers: { origin },
            body: new URLSearchParams({
              intent: "sign_up",
              email: "visitor@example.test",
              password: "password123",
              confirmPassword: "password123",
              accessCode: created.accessCode.code,
            }),
          });
          const signedUp = await signUpAction({
            request: signUp,
            context: loginScenarioRouterContext(ctx, signUp),
            params: {},
            pattern: "/backoffice/sign-up",
            url: signUpUrl,
          });
          assert(signedUp instanceof Response, JSON.stringify(signedUp));
          assert.equal(signedUp.headers.get("location"), login.returnTo);

          // Auth's account hook reports the sign-up after the request.
          await ctx.runtime.drain();
          expect(
            ctx.telemetry
              .filter((signal) => signal.kind === "account-created")
              .map((signal) => signal.signUp),
          ).toEqual([{ method: "email-password", ...source }]);
        }),
      ],
    }),
  );
});
