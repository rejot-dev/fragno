import { assert, expect, test } from "vitest";

import { z } from "zod";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { behindBackofficeLayout } from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../../../workers/api-object";
import { AuthObject } from "../../../../../workers/auth-object";
import { AutomationsObject } from "../../../../../workers/automations-object";
import { GitHubWebhookRouterObject } from "../../../../../workers/github-webhook-router-object";
import { OtpObject } from "../../../../../workers/otp-object";
import { TelegramObject } from "../../../../../workers/telegram-object";
import { UploadObject } from "../../../../../workers/upload-object";
import { loader as oauthCallbackLoader } from "./oauth-callback";
import { loader as setupCallbackLoader } from "./setup-callback";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  GITHUB_WEBHOOK_ROUTER: (input) => new GitHubWebhookRouterObject(input),
  OTP: (input) => new OtpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

// GitHub's app registers its returns on the public origin; the app is also served on its own host.
const PUBLIC_ORIGIN = "https://example.com";
const APP_ORIGIN = "https://app.example.com";
const orgId = "org-github";
const owner = { kind: "org", orgId, jurisdiction: null } as const;

const RETURNS = {
  install: "/backoffice/connections/github/setup-callback",
  "sign-in": "/backoffice/connections/github/oauth-callback",
};

/** The signed-in user, by the session the scenario captured. */
async function signedInUser(ctx: BackofficeScenarioContext): Promise<string> {
  const session = await ctx.runtime.objects.auth.singleton().http.fetch(
    new Request(`${PUBLIC_ORIGIN}/api/auth/get-session`, {
      headers: { cookie: String(ctx.vars.session) },
    }),
  );
  assert(session.ok);
  return z.object({ user: z.object({ id: z.string() }) }).parse(await session.json()).user.id;
}

/**
 * GitHub sends a browser that has no session on `origin` to one of its returns; this is where
 * Backoffice sends it next.
 */
async function returnFromGitHub(
  ctx: BackofficeScenarioContext,
  { kind, origin, query }: { kind: keyof typeof RETURNS; origin: string; query: string },
): Promise<string | null> {
  const path = RETURNS[kind];
  const url = new URL(`${path}?${query}`, origin);
  const request = new Request(url);
  const args = {
    request,
    url,
    pattern: path,
    params: {},
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  };
  try {
    await (kind === "install"
      ? behindBackofficeLayout(setupCallbackLoader)(args)
      : behindBackofficeLayout(oauthCallbackLoader)(args));
  } catch (thrown) {
    assert(thrown instanceof Response && thrown.status === 302, String(thrown));
    return thrown.headers.get("location");
  }
  return null;
}

/** Starts a GitHub sign-in for the user on `startedOn`, and returns its state. */
async function startSignIn(
  ctx: BackofficeScenarioContext,
  userId: string,
  state: string,
  startedOn: string | null,
): Promise<string> {
  await ctx.runtime.objects.githubWebhookRouter.singleton().commands.storeInstallationClaimState({
    state,
    userId,
    startedOn,
    owner,
    returnTo: "",
    expiresAt: Date.now() + 10 * 60 * 1000,
    purpose: { kind: "choose" },
    authorizationUrl: `https://github.com/login/oauth/authorize?state=${state}`,
  });
  return state;
}

test("GitHub's returns go on to the app origin their flow started on, before sign-in", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "GitHub returns follow the starting origin",
      env: { BACKOFFICE_APP_ORIGINS: APP_ORIGIN },
      setup: ({ given }) => [
        given.organization.exists({ id: orgId, slug: "github-org", name: "GitHub Org" }),
      ],
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "installer@example.test", captureSessionCookieAs: "session" }),
        then.assert(
          "an install started on the app's host continues there, though no one is signed in on the public origin",
          async (ctx) => {
            const userId = await signedInUser(ctx);
            const install = await ctx.runtime.objects.githubWebhookRouter
              .singleton()
              .commands.createInstallStatefulUrl(userId, owner, APP_ORIGIN);
            assert(install.ok);
            const state = new URL(install.installUrl).searchParams.get("state");
            assert(state);
            const query = `installation_id=42&setup_action=install&state=${encodeURIComponent(state)}`;

            expect(
              await returnFromGitHub(ctx, { kind: "install", origin: PUBLIC_ORIGIN, query }),
            ).toBe(`${APP_ORIGIN}${RETURNS.install}?${query}`);
          },
        ),
        then.assert("a sign-in started on the app's host continues there too", async (ctx) => {
          const state = await startSignIn(ctx, await signedInUser(ctx), "claim-app", APP_ORIGIN);
          const query = `code=github-code&state=${state}`;

          expect(
            await returnFromGitHub(ctx, { kind: "sign-in", origin: PUBLIC_ORIGIN, query }),
          ).toBe(`${APP_ORIGIN}${RETURNS["sign-in"]}?${query}`);
        }),
        then.assert(
          "a return on the origin its flow started on, or from an agent's flow, is not forwarded",
          async (ctx) => {
            const userId = await signedInUser(ctx);
            for (const [state, origin, startedOn] of [
              ["claim-public", PUBLIC_ORIGIN, PUBLIC_ORIGIN],
              ["claim-agent", PUBLIC_ORIGIN, null],
              ["claim-here", APP_ORIGIN, APP_ORIGIN],
            ] as const) {
              await startSignIn(ctx, userId, state, startedOn);
              // Unforwarded, the return asks the browser to sign in where it is.
              const next = await returnFromGitHub(ctx, {
                kind: "sign-in",
                origin,
                query: `code=github-code&state=${state}`,
              });
              assert(next !== null);
              expect(new URL(next, origin).origin).toBe(origin);
            }
          },
        ),
        then.assert("a return never goes to an origin the app is not served on", async (ctx) => {
          const state = await startSignIn(
            ctx,
            await signedInUser(ctx),
            "claim-elsewhere",
            "https://attacker.example",
          );
          const next = await returnFromGitHub(ctx, {
            kind: "sign-in",
            origin: PUBLIC_ORIGIN,
            query: `code=github-code&state=${state}`,
          });
          assert(next !== null);
          expect(new URL(next, PUBLIC_ORIGIN).origin).toBe(PUBLIC_ORIGIN);
        }),
      ],
    }),
  );
});
