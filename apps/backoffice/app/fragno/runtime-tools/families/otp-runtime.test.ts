import { describe, expect, test, vi } from "vitest";

import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";

import { unavailableBackofficeAuthorityResolver } from "@/backoffice-runtime/authority-resolver";
import { BackofficeKernel, noopBackofficeKernelObserver } from "@/backoffice-runtime/kernel";
import type { OtpCommands } from "@/backoffice-runtime/object-registry";

import { createOtpRuntime } from "./otp-runtime";

const externalExecution = {
  kind: "deferred" as const,
  scopeRestriction: null,
  allocation: UNALLOCATED,
  scope: { kind: "org", orgId: "org-1", jurisdiction: null } as const,
  actors: {
    initiator: {
      scope: "external" as const,
      source: "telegram",
      type: "chat",
      id: "chat-123",
      role: "initiator" as const,
    },
    principal: null,
    delegation: [],
  },
};

const kernel = new BackofficeKernel({
  authorityResolver: unavailableBackofficeAuthorityResolver,
  kernelObserver: noopBackofficeKernelObserver,
});

describe("createOtpRuntime", () => {
  test("derives identity claims from the trusted external initiator", async () => {
    const issueIdentityClaim = vi.fn(async () => ({
      ok: true as const,
      otpId: "otp-1",
      externalId: "chat-123",
      code: "123456",
      type: "identity",
    }));
    const runtime = createOtpRuntime({
      object: { issueIdentityClaim } as unknown as OtpCommands,
      config: {
        docsPublicBaseUrl: "https://backoffice.example",
        authEmailVerification: { enabled: false },
        appOrigins: [],
        mcpServer: null,
        appBaseUrl: "https://backoffice.example",
        sandboxBackofficeBaseUrl: null,
        sandboxContainers: true,
        signUpAccessCodesRequired: true,
        localEmailLog: false,
        sites: false,
        sitesDomain: null,
        workersAi: false,
        mailboxDomain: null,
        bindings: {
          api: false,
          auth: false,
          automations: false,
          billing: false,
          overrides: false,
          marketplace: false,
          telegram: false,
          otp: true,
          resend: false,
          mcp: false,
          projectConnector: false,
          upload: false,
          blobs: false,
          github: false,
          githubWebhookRouter: false,
          piManager: false,
          cloudflare: false,
          sandbox: false,
        },
      },
      scope: { kind: "org", organization: { id: "org-1", slug: "acme", jurisdiction: null } },
      kernel,
      execution: externalExecution,
    });

    await expect(runtime.createClaim({ ttlMinutes: 15 })).resolves.toMatchObject({
      url: "https://backoffice.example/backoffice/claims/acme/complete?externalId=chat-123&code=123456",
      otpId: "otp-1",
      actor: { scope: "external", source: "telegram", type: "chat", id: "chat-123" },
    });
    expect(issueIdentityClaim).toHaveBeenCalledWith({ expiresInMinutes: 15 }, externalExecution);
  });

  test("rejects claims without a trusted external initiator", async () => {
    const issueIdentityClaim = vi.fn();
    const runtime = createOtpRuntime({
      object: { issueIdentityClaim } as unknown as OtpCommands,
      config: {
        docsPublicBaseUrl: "https://backoffice.example",
        authEmailVerification: { enabled: false },
        appOrigins: [],
        mcpServer: null,
        appBaseUrl: "https://backoffice.example",
        sandboxBackofficeBaseUrl: null,
        sandboxContainers: true,
        signUpAccessCodesRequired: true,
        localEmailLog: false,
        sites: false,
        sitesDomain: null,
        workersAi: false,
        mailboxDomain: null,
        bindings: {
          api: false,
          auth: false,
          automations: false,
          billing: false,
          overrides: false,
          marketplace: false,
          telegram: false,
          otp: true,
          resend: false,
          mcp: false,
          projectConnector: false,
          upload: false,
          blobs: false,
          github: false,
          githubWebhookRouter: false,
          piManager: false,
          cloudflare: false,
          sandbox: false,
        },
      },
      scope: { kind: "org", organization: { id: "org-1", slug: "acme", jurisdiction: null } },
      kernel,
      execution: {
        kind: "deferred" as const,
        scopeRestriction: null,
        allocation: UNALLOCATED,
        scope: { kind: "org", orgId: "org-1", jurisdiction: null },
        actors: {
          initiator: { scope: "internal", type: "user", id: "user-1", role: "initiator" },
          principal: null,
          delegation: [],
        },
      },
    });

    await expect(runtime.createClaim({})).rejects.toThrow("trusted external automation initiator");
    expect(issueIdentityClaim).not.toHaveBeenCalled();
  });
});
