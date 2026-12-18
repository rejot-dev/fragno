import { assert, describe, expect, test } from "vitest";

import { backofficePublicScopePathSegment } from "@/backoffice-runtime/route-scope";

import {
  API_PUBLIC_PREFIX,
  apiPublicAddress,
  apiWebhookPublicUrl,
  isProjectConnectorReturnUriAllowed,
  isScopedPublicOAuthRedirectUriAllowed,
  MCP_PUBLIC_PREFIX,
  PROJECT_CONNECTOR_PUBLIC_PREFIX,
  mcpPublicAddress,
  projectConnectorPublicAddress,
  projectConnectorReturnUri,
  scopedPublicMountPath,
} from "./scoped-public-fragment-routes";

describe("scoped public fragment routes", () => {
  test.each([
    [{ kind: "system" as const }, "/api/workflows/system"],
    [
      { kind: "org" as const, orgId: "org:one", jurisdiction: null },
      "/api/workflows/org%3Aorg%253Aone",
    ],
    [
      { kind: "user" as const, userId: "user/one", jurisdiction: null },
      "/api/workflows/user%3Auser%252Fone",
    ],
    [
      {
        kind: "project" as const,
        owner: { kind: "org" as const, orgId: "org:one", jurisdiction: null },
        projectId: "project/two",
      },
      "/api/workflows/project%3Aorg%3Aorg%253Aone%3Aproject%252Ftwo",
    ],
  ])("builds a mount path for the %s scope", (scope, expected) => {
    expect(scopedPublicMountPath({ publicPrefix: "/api/workflows", scope })).toBe(expected);
  });

  test("builds API OAuth and webhook URLs from a slug-backed scope segment", () => {
    const address = apiPublicAddress("https://backoffice.example", "org:acme");

    expect(address).toEqual({
      baseUrl: "https://backoffice.example/api/http/org%3Aacme",
      oauthRedirectUri: "https://backoffice.example/api/http/org%3Aacme/oauth/callback",
    });
    assert.equal(
      apiWebhookPublicUrl(address.baseUrl, "stripe/events"),
      "https://backoffice.example/api/http/org%3Aacme/webhooks/endpoints/stripe%2Fevents/events",
    );
  });

  test("builds an MCP OAuth URL from a slug-backed scope segment", () => {
    expect(mcpPublicAddress("https://backoffice.example", "org:acme")).toEqual({
      baseUrl: "https://backoffice.example/api/mcp/org%3Aacme",
      oauthRedirectUri: "https://backoffice.example/api/mcp/org%3Aacme/oauth/callback",
    });
  });

  test("builds project addresses that name the project by ID", () => {
    const scopePathSegment = backofficePublicScopePathSegment({
      kind: "project",
      owner: { kind: "org" as const, orgSlug: "acme" },
      projectId: "project/one",
    });

    expect(apiPublicAddress("https://backoffice.example", scopePathSegment)).toEqual({
      baseUrl: "https://backoffice.example/api/http/project%3Aorg%3Aacme%3Aproject%252Fone",
      oauthRedirectUri:
        "https://backoffice.example/api/http/project%3Aorg%3Aacme%3Aproject%252Fone/oauth/callback",
    });
    expect(mcpPublicAddress("https://backoffice.example", scopePathSegment)).toEqual({
      baseUrl: "https://backoffice.example/api/mcp/project%3Aorg%3Aacme%3Aproject%252Fone",
      oauthRedirectUri:
        "https://backoffice.example/api/mcp/project%3Aorg%3Aacme%3Aproject%252Fone/oauth/callback",
    });
  });

  test("allows only scoped OAuth callbacks on the configured public origin", () => {
    const apiRedirectUri = new URL(
      apiPublicAddress("https://backoffice.example", "org:acme").oauthRedirectUri,
    );
    const mcpRedirectUri = new URL(
      mcpPublicAddress("https://backoffice.example", "project:org:acme:project-1").oauthRedirectUri,
    );

    assert(
      isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: API_PUBLIC_PREFIX,
        redirectUri: apiRedirectUri,
      }),
    );
    assert(
      isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: MCP_PUBLIC_PREFIX,
        redirectUri: mcpRedirectUri,
      }),
    );
    assert(
      !isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: API_PUBLIC_PREFIX,
        redirectUri: new URL("https://attacker.example/api/http/org%3Aacme/oauth/callback"),
      }),
    );
    assert(
      !isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: API_PUBLIC_PREFIX,
        redirectUri: new URL(
          "https://backoffice.example/api/http/org%3Aacme/oauth/callback?next=attacker",
        ),
      }),
    );
    assert(
      !isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: MCP_PUBLIC_PREFIX,
        redirectUri: new URL("https://backoffice.example/api/mcp/org%3Aacme/not-oauth/callback"),
      }),
    );
  });

  test("a named return requires exactly one approved segment after the callback", () => {
    const allowed = (redirectUri: string) =>
      isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: PROJECT_CONNECTOR_PUBLIC_PREFIX,
        redirectUri: new URL(redirectUri),
        returnSegment: (segment) => segment === "n_named",
      });
    const callback = "https://backoffice.example/api/connector/user%3Aada/oauth/callback";
    assert(allowed(`${callback}/n_named`));
    for (const rejected of [
      callback,
      `${callback}/`,
      `${callback}/n_other`,
      `${callback}/n_named/n_named`,
      `${callback}/n_named?next=attacker`,
      "https://backoffice.example/api/connector/user%3Aada/n_named",
      "https://backoffice.example/api/connector/user%3Aada/extra/oauth/callback/n_named",
      "https://attacker.example/api/connector/user%3Aada/oauth/callback/n_named",
    ]) {
      assert(!allowed(rejected), rejected);
    }
    // Routes that pass no segment rule keep the bare callback only.
    assert(
      !isScopedPublicOAuthRedirectUriAllowed({
        publicOrigin: "https://backoffice.example",
        publicPrefix: PROJECT_CONNECTOR_PUBLIC_PREFIX,
        redirectUri: new URL(`${callback}/n_named`),
      }),
    );
  });

  test.each([undefined, "ftp://backoffice.example", "not a URL"])(
    "rejects invalid public origin %s",
    (publicOrigin) => {
      expect(() => apiPublicAddress(publicOrigin, "org:acme")).toThrow(
        /API public origin (is not configured|must be a valid HTTP or HTTPS URL)/,
      );
    },
  );

  test("allows the Connector to return to the Connect wizard for one connection only", () => {
    const { oauthRedirectUri } = projectConnectorPublicAddress(
      "https://backoffice.example",
      "user:ada",
    );
    const allowed = (uri: string) =>
      isProjectConnectorReturnUriAllowed({
        appOrigins: ["https://backoffice.example", "https://app.backoffice.example"],
        redirectUri: new URL(uri),
        returnSegment: (segment) => segment === "n_work",
      });
    const returnUri = (returnTo: "integrations" | "connect") =>
      projectConnectorReturnUri({ oauthRedirectUri, returnSegment: "n_work", returnTo });

    assert(allowed(returnUri("integrations")));
    assert(allowed(returnUri("connect")));
    // A consent started on another of the app's origins returns there.
    assert(
      allowed(
        "https://app.backoffice.example/api/connector/user%3Aada/oauth/callback/connect/n_work",
      ),
    );
    assert(!allowed(`${oauthRedirectUri}/connect/n_other`));
    assert(!allowed(`${oauthRedirectUri}/connect/n_work/extra`));
    assert(!allowed(`${oauthRedirectUri}/wizard/n_work`));
    assert(!allowed(`${returnUri("connect")}?next=attacker`));
    assert(
      !allowed("https://attacker.example/api/connector/user%3Aada/oauth/callback/connect/n_work"),
    );
  });
});
