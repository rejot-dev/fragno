import { assert, expect, test } from "vitest";

import { decodeJwt } from "jose";

import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { verifyBackofficeJwt } from "@/fragno/auth/token-lifecycle";
import { defineBackofficeScenario, runBackofficeScenario } from "@/fragno/automation/scenario";

import { AuthObject } from "./auth-object";
import { AutomationsObject } from "./automations-object";
import { OtpObject } from "./otp-object";
import { UploadObject } from "./upload-object";

const scenarioObjects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  OTP: (input) => new OtpObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

type AuthHandle = ReturnType<InMemoryBackofficeRuntime["objects"]["auth"]["singleton"]>;

function requestOAuth(
  auth: AuthHandle,
  url: string,
  body: URLSearchParams | { userCode: string } | null,
  cookie: string | null,
): Promise<Response> {
  return auth.http.fetch(
    new Request(url, {
      method: body === null ? "GET" : "POST",
      headers: {
        origin: new URL(url).origin,
        ...(cookie === null ? {} : { cookie }),
        ...(body === null
          ? {}
          : {
              "content-type":
                body instanceof URLSearchParams
                  ? "application/x-www-form-urlencoded"
                  : "application/json",
            }),
      },
      body:
        body === null ? undefined : body instanceof URLSearchParams ? body : JSON.stringify(body),
    }),
  );
}

for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
  test(`device authorization and token exchange preserve the selected origin ${origin}`, async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: `local OAuth device login through ${origin}`,
        env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
        vars: () => ({ cookie: "" }),
        steps: ({ when, then }) => [
          when.auth.signUp({
            email: "local-oauth@example.com",
            captureSessionCookieAs: "cookie",
            origin,
          }),
          then.assert(
            "approved local device token exchanges without weakening audience verification",
            async ({ runtime, vars }) => {
              const auth = runtime.objects.auth.singleton();
              const config = await auth.commands.getFirstPartyOAuthConfig({
                requestUrl: `${origin}/api/backoffice/cli-config`,
                client: "cli",
              });
              assert.equal(new URL(config.tokenEndpoint).origin, origin);
              const requested = await requestOAuth(
                auth,
                config.deviceAuthorizationEndpoint,
                new URLSearchParams({
                  client_id: config.clientId,
                  scope: config.scope,
                  resource: origin,
                }),
                null,
              );
              assert.equal(requested.status, 200, await requested.clone().text());
              const device = await requested.json<{
                device_code: string;
                user_code: string;
                verification_uri_complete: string;
              }>();
              assert.equal(new URL(device.verification_uri_complete).origin, origin);

              const claimUrl = new URL("/api/auth/device", device.verification_uri_complete);
              claimUrl.searchParams.set("user_code", device.user_code);
              const claimed = await requestOAuth(auth, claimUrl.toString(), null, vars.cookie);
              assert.equal(claimed.status, 200, await claimed.clone().text());
              const approved = await requestOAuth(
                auth,
                `${origin}/api/auth/device/approve`,
                { userCode: device.user_code },
                vars.cookie,
              );
              assert.equal(approved.status, 200, await approved.clone().text());
              const granted = await requestOAuth(
                auth,
                config.tokenEndpoint,
                new URLSearchParams({
                  grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                  device_code: device.device_code,
                  client_id: config.clientId,
                  resource: origin,
                }),
                null,
              );
              assert.equal(granted.status, 200, await granted.clone().text());
              const oauth = await granted.json<{ access_token: string }>();
              const claims = decodeJwt(oauth.access_token);
              assert.equal(claims.iss, origin);
              expect([claims.aud].flat()).toContain(origin);

              const token = await auth.commands.exchangeBackofficeExecutionToken({
                requestUrl: `${origin}/api/backoffice/execution-token`,
                oauthAccessToken: oauth.access_token,
                scope: null,
              });
              // The user belongs to no organization, so the credential targets their own scope.
              assert.equal(token.scope.kind, "user");
              const verified = await verifyBackofficeJwt(token.accessToken, origin, auth.http);
              assert(verified.ok);
              assert.equal(verified.payload.email, "local-oauth@example.com");

              const otherOrigin = origin.includes("localhost")
                ? "http://127.0.0.1:5173"
                : "http://localhost:5173";
              await expect(
                auth.commands.exchangeBackofficeExecutionToken({
                  requestUrl: `${otherOrigin}/api/backoffice/execution-token`,
                  oauthAccessToken: oauth.access_token,
                  scope: null,
                }),
              ).rejects.toMatchObject({ name: "BackofficeExecutionTokenAuthenticationError" });
            },
          ),
        ],
      }),
    );
  });
}

test("the mobile app signs in as Leyway App and acts as the person who approved it", async () => {
  const origin = "http://127.0.0.1:5173";
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "Leyway App device login",
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
      vars: () => ({ cookie: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({
          email: "mobile-app@example.com",
          captureSessionCookieAs: "cookie",
          origin,
        }),
        then.assert(
          "the approval names Leyway App and its token exchanges for first-party authority",
          async ({ runtime, vars }) => {
            const auth = runtime.objects.auth.singleton();
            const app = await auth.commands.getFirstPartyOAuthConfig({
              requestUrl: `${origin}/api/backoffice/app-config`,
              client: "app",
            });
            const cli = await auth.commands.getFirstPartyOAuthConfig({
              requestUrl: `${origin}/api/backoffice/cli-config`,
              client: "cli",
            });
            assert.notEqual(app.clientId, cli.clientId);

            const requested = await requestOAuth(
              auth,
              app.deviceAuthorizationEndpoint,
              new URLSearchParams({ client_id: app.clientId, scope: app.scope, resource: origin }),
              null,
            );
            assert.equal(requested.status, 200, await requested.clone().text());
            const device = await requested.json<{ device_code: string; user_code: string }>();

            // What the device page shows the person approving.
            const claimUrl = new URL("/api/auth/device", origin);
            claimUrl.searchParams.set("user_code", device.user_code);
            const claimed = await requestOAuth(auth, claimUrl.toString(), null, vars.cookie);
            assert.equal(claimed.status, 200, await claimed.clone().text());
            const { client_id: clientId } = await claimed.json<{ client_id: string }>();
            const client = await auth.commands.getOAuthClientFacts({ clientId });
            expect(client).toMatchObject({ name: "Leyway App", managedByBackoffice: true });

            const approved = await requestOAuth(
              auth,
              `${origin}/api/auth/device/approve`,
              { userCode: device.user_code },
              vars.cookie,
            );
            assert.equal(approved.status, 200, await approved.clone().text());
            const granted = await requestOAuth(
              auth,
              app.tokenEndpoint,
              new URLSearchParams({
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                device_code: device.device_code,
                client_id: app.clientId,
                resource: origin,
              }),
              null,
            );
            assert.equal(granted.status, 200, await granted.clone().text());
            const oauth = await granted.json<{ access_token: string }>();

            const token = await auth.commands.exchangeBackofficeExecutionToken({
              requestUrl: `${origin}/api/backoffice/execution-token`,
              oauthAccessToken: oauth.access_token,
              scope: null,
            });
            assert.equal(token.scope.kind, "user");
            const verified = await verifyBackofficeJwt(token.accessToken, origin, auth.http);
            assert(verified.ok);
            assert.equal(verified.payload.email, "mobile-app@example.com");
          },
        ),
      ],
    }),
  );
});
