import { assert, expect, test } from "vitest";

import { Buffer } from "node:buffer";

import { integrationSetupProgressSchema } from "@leyway/api/v0/integrations";
import type { z } from "zod";

import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { readAutomationReplica } from "@/fragno/automation/lofi/testing";
import { blobsR2BucketsFromEnv } from "@/fragno/blobs-r2-buckets";
import { createFakeR2, etagOf } from "@/fragno/blobs-r2.test-utils";

import { ApiObject } from "../../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../../workers/app-installations-object";
import { AppsObject } from "../../../../../workers/apps-object";
import { AuthObject } from "../../../../../workers/auth-object";
import { AutomationsObject } from "../../../../../workers/automations-object";
import { BillingObject } from "../../../../../workers/billing-object";
import { BlobsObject } from "../../../../../workers/blobs-object";
import { CodemodeObject } from "../../../../../workers/codemode-object";
import { GitHubObject } from "../../../../../workers/github-object";
import { GitHubWebhookRouterObject } from "../../../../../workers/github-webhook-router-object";
import { McpObject } from "../../../../../workers/mcp-object";
import { OtpObject } from "../../../../../workers/otp-object";
import { ProjectConnectorObject } from "../../../../../workers/project-connector-object";
import { ResendObject } from "../../../../../workers/resend-object";
import { TelegramObject } from "../../../../../workers/telegram-object";
import { UploadObject } from "../../../../../workers/upload-object";
import { runProjectConnectorScenario } from "../project-connector-scenario.test-utils";
import { encodeConnectorConnectionId } from "./connector-connection-id";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  GITHUB: (input) => new GitHubObject(input),
  GITHUB_WEBHOOK_ROUTER: (input) => new GitHubWebhookRouterObject(input),
  MCP: (input) => new McpObject(input),
  OTP: (input) => new OtpObject(input),
  // Without overrides, every feature flag keeps its default.
  OVERRIDES: null,
  PROJECT_CONNECTOR: (input) => new ProjectConnectorObject(input),
  RESEND: (input) => new ResendObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const owner = { kind: "user", userId: "connector-owner", jurisdiction: null } as const;
const stranger = { kind: "user", userId: "connector-stranger", jurisdiction: null } as const;
// Discovery preassigns the service as the name for the gateway's only Gmail provider.
const target = encodeConnectorConnectionId(["named", "project-1", "gmail-provider", "gmail"]);
const workTarget = encodeConnectorConnectionId(["named", "project-1", "gmail-provider", "work"]);
// The removed account-ID form: a flags byte, then the account ID as a NUL-terminated JSON string.
const accountAddress = `connector#a_${Buffer.from([0, ...Buffer.from('"gmail-account"\0')]).toString("base64url")}`;

test("Connector setup resumes consent across restarts and binds the account only to its owner", async () => {
  await runProjectConnectorScenario<{ authorizationUrl: string }>((gateway) => ({
    objects: scenarioObjects,
    name: "Connector OAuth through the integrations facade",
    vars: () => ({ authorizationUrl: "" }),
    steps: ({ then, runner }) => [
      then.assert("discovery offers a named target and setup starts consent", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => {
            const services = await integrations.discover();
            const target = services.find((service) => service.id === "gmail").setupTargets[0].connectionId;
            return {
              target,
              checked: await integrations.setup({ kind: "check", connectionId: target }),
              started: await integrations.setup({ kind: "input", connectionId: target, input: { start: true } }),
            };
          }`,
        });
        const { checked, started } = run.result as { checked: unknown; started: unknown };
        expect(run.result).toMatchObject({ target, checked: { status: "needs-input" } });
        expect(checked).toMatchObject({ connectionId: target });
        const progress = integrationSetupProgressSchema.parse(started);
        assert(progress.status === "needs-authorization");
        ctx.vars.authorizationUrl = progress.authorizationUrl;
        expect(gateway.links).toHaveLength(1);
      }),
      runner.restartObject({ binding: "PROJECT_CONNECTOR", scope: owner }),
      then.assert("checks after a restart resume the saved request", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => await integrations.setup({ kind: "check", connectionId: ${JSON.stringify(target)} })`,
        });
        expect(run.result).toMatchObject({
          status: "needs-authorization",
          authorizationUrl: ctx.vars.authorizationUrl,
        });
        expect(gateway.links).toHaveLength(1);
      }),
      then.assert("a check after consent confirms the account and its actions", async (ctx) => {
        const requestId = new URL(ctx.vars.authorizationUrl).pathname.split("/").at(-1);
        assert(requestId);
        gateway.authorize(requestId, "gmail-account");
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => {
            const connectionId = ${JSON.stringify(target)};
            return {
              checked: await integrations.setup({ kind: "check", connectionId }),
              listed: (await integrations.list({ cursor: null })).connections.map((connection) => connection.connectionId),
              actions: (await integrations.actions({ connectionId })).map((action) => action.id),
              searched: await integrations.execute({ connectionId, actionId: "gmail.search_threads", input: { query: "is:unread" } }),
            };
          }`,
        });
        expect(run.result).toMatchObject({
          checked: { status: "ready", connectionId: target },
          listed: [target],
          actions: ["gmail.search_threads"],
          searched: { query: "is:unread" },
        });
        expect(gateway.executions.map((execution) => execution.connectedAccountId)).toEqual([
          "gmail-account",
        ]);
      }),
      then.assert(
        "a root union of object variants publishes as an action whose input the gateway checks",
        async (ctx) => {
          // Notion's update_page_markdown publishes its discriminated input this way.
          gateway.catalogActions.set("gmail.modify_labels", {
            id: "gmail.modify_labels",
            service: "gmail",
            name: "Modify Gmail labels",
            description: null,
            inputSchema: {
              oneOf: [
                {
                  type: "object",
                  properties: { mode: { const: "add" }, label: { type: "string" } },
                  required: ["mode", "label"],
                },
                {
                  type: "object",
                  properties: { mode: { const: "clear" } },
                  required: ["mode"],
                },
              ],
            },
            outputSchema: { type: "object" },
          });
          const provider = gateway.providerConfigs.find(({ id }) => id === "gmail-provider");
          assert(provider);
          provider.actionIds.push("gmail.modify_labels");
          try {
            const run = await ctx.runCodemode({
              scope: owner,
              code: `async () => {
              const connectionId = ${JSON.stringify(target)};
              const actions = await integrations.actions({ connectionId });
              try {
                await integrations.execute({ connectionId, actionId: "gmail.modify_labels", input: { mode: "add" } });
                return { actions, rejected: null };
              } catch (error) {
                return { actions, rejected: error.message };
              }
            }`,
            });
            const { actions, rejected } = run.result as {
              actions: { id: string; validation: unknown }[];
              rejected: string | null;
            };
            expect(actions.map(({ id, validation }) => ({ id, validation }))).toEqual([
              { id: "gmail.search_threads", validation: { kind: "input-checked" } },
              { id: "gmail.modify_labels", validation: { kind: "input-checked" } },
            ]);
            // Connector refuses the input before it reaches the provider.
            expect(rejected).toBe(
              'Connector integration returned 400: input: label is required; or input.mode: must be "clear"',
            );
            expect(gateway.executions).toHaveLength(1);
          } finally {
            provider.actionIds.pop();
          }
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: owner,
        where: { source: "integrations", eventType: "connection.ready" },
        expected: { subject: { service: "gmail", connectionId: target } },
      }),
      then.assert("another user's same address selects their own empty source", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: stranger,
          code: `async () => ({
            listed: (await integrations.list({ cursor: null })).connections,
            inspected: await integrations.get({ connectionId: ${JSON.stringify(target)} }),
          })`,
        });
        expect(run.result).toMatchObject({
          listed: [],
          inspected: { configuration: { status: "missing" } },
        });
        expect(gateway.executions).toHaveLength(1);
      }),
      then.assert("account-ID addresses are no longer valid", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => {
            try {
              return await integrations.get({ connectionId: ${JSON.stringify(accountAddress)} });
            } catch (error) {
              return { error: error.message };
            }
          }`,
        });
        expect(run.result).toEqual({ error: "Connector integration connection ID is invalid." });
      }),
      then.assert("an account under another name starts its own consent", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => await integrations.setup({ kind: "input", connectionId: ${JSON.stringify(workTarget)}, input: { start: true } })`,
        });
        const progress = integrationSetupProgressSchema.parse(run.result);
        assert(progress.status === "needs-authorization");
        const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
        assert(requestId);
        gateway.authorize(requestId, "work-account");
        const checked = await ctx.runCodemode({
          scope: owner,
          code: `async () => await integrations.setup({ kind: "check", connectionId: ${JSON.stringify(workTarget)} })`,
        });
        expect(checked.result).toMatchObject({ status: "ready" });
      }),
      runner.drain(),
      then.assert(
        "the overview titles accounts by service, adding names other than the default",
        async (ctx) => {
          const replica = ctx.lofi.automations.forScope(owner);
          await replica.drain();
          const connections = (
            await readAutomationReplica(replica.replica, "integrationConnections", undefined)
          ).sort((left, right) => left.displayName.localeCompare(right.displayName));
          expect(
            connections.map(({ connectionId, displayName, kindLabel }) => ({
              connectionId,
              displayName,
              kindLabel,
            })),
          ).toEqual([
            { connectionId: target, displayName: "gmail", kindLabel: "Connector · gmail" },
            {
              connectionId: workTarget,
              displayName: "gmail · work",
              kindLabel: "Connector · gmail",
            },
          ]);
        },
      ),
      then.assert("disconnecting removes the account, and the name starts over", async (ctx) => {
        const run = await ctx.runCodemode({
          scope: owner,
          code: `async () => {
              const connectionId = ${JSON.stringify(workTarget)};
              const disconnected = await integrations.disconnect({ connectionId, confirm: connectionId });
              const again = await integrations.disconnect({ connectionId, confirm: connectionId });
              let executed = null;
              try {
                await integrations.execute({ connectionId, actionId: "gmail.search_threads", input: { query: "is:unread" } });
              } catch (error) {
                executed = error.message;
              }
              return {
                disconnected,
                again,
                executed,
                listed: (await integrations.list({ cursor: null })).connections.map((connection) => connection.connectionId),
                checked: await integrations.setup({ kind: "check", connectionId }),
              };
            }`,
        });
        expect(run.result).toMatchObject({
          disconnected: { connectionId: workTarget, status: "disconnected" },
          again: { connectionId: workTarget, status: "not-configured" },
          executed: "Connector integration requires a confirmed account before action execution.",
          listed: [target],
          checked: { status: "needs-input" },
        });
      }),
      runner.drain(),
      then.assert("the gateway deletes only the disconnected account", () => {
        expect(gateway.deletions).toEqual([
          {
            connectedAccountId: "work-account",
            externalUserId: expect.any(String),
            providerConfigId: "gmail-provider",
          },
        ]);
        assert(gateway.accounts.has("gmail-account"));
      }),
      then.automation.event({
        scope: owner,
        where: { source: "integrations", eventType: "connection.disconnected" },
        expected: { subject: { service: "gmail", connectionId: workTarget } },
      }),
      then.assert("the overview shows the disconnected name", async (ctx) => {
        const replica = ctx.lofi.automations.forScope(owner);
        await replica.drain();
        const connections = await readAutomationReplica(
          replica.replica,
          "integrationConnections",
          undefined,
        );
        expect(
          connections
            .map(({ connectionId, state }) => ({ connectionId, state }))
            .sort((left, right) => left.connectionId.localeCompare(right.connectionId)),
        ).toEqual(
          [
            { connectionId: target, state: "ready" },
            { connectionId: workTarget, state: "disconnected" },
          ].sort((left, right) => left.connectionId.localeCompare(right.connectionId)),
        );
      }),
      then.assert(
        "execute runs the action without reading the catalog, and passes its output as returned",
        async (ctx) => {
          const action = gateway.catalogActions.get("gmail.search_threads");
          assert(action);
          // The provider answers with more, and other types, than the catalog declares.
          action.outputSchema = {
            type: "object",
            properties: { query: { type: "number" } },
            required: ["query"],
            additionalProperties: false,
          };
          const catalogReads = gateway.control.catalogReads.length;
          const executed = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.execute({ connectionId: ${JSON.stringify(target)}, actionId: "gmail.search_threads", input: { query: "is:unread" } })`,
          });
          expect(executed.result).toEqual({ threads: [], query: "is:unread" });
          expect(gateway.control.catalogReads).toHaveLength(catalogReads);
        },
      ),
    ],
  }));
});

test("Connector setup replaces an ended attempt, offers started names, and starts other names", async () => {
  await runProjectConnectorScenario<{ requestIds: string[] }>((gateway) => ({
    objects: scenarioObjects,
    name: "Connector attempts are replaced under their own name",
    vars: () => ({ requestIds: [] }),
    steps: ({ then }) => {
      /** Runs one integrations call as the owner; the gateway's links end in the request ID. */
      async function setup(
        ctx: Parameters<Parameters<typeof then.assert>[1]>[0],
        call: string,
      ): Promise<z.output<typeof integrationSetupProgressSchema>> {
        const run = await ctx.runCodemode({ scope: owner, code: `async () => await ${call}` });
        const progress = integrationSetupProgressSchema.parse(run.result);
        if (progress.status === "needs-authorization") {
          const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
          assert(requestId);
          ctx.vars.requestIds.push(requestId);
        }
        return progress;
      }
      const check = (connectionId: string, operation = "setup") =>
        `integrations.${operation}({ kind: "check", connectionId: ${JSON.stringify(connectionId)} })`;
      const start = (
        connectionId: string,
        input: { start: true; connectionName?: string } = { start: true },
        operation = "setup",
      ) =>
        `integrations.${operation}({ kind: "input", connectionId: ${JSON.stringify(connectionId)}, input: ${JSON.stringify(input)} })`;
      return [
        then.assert("a failed attempt asks for a start that replaces it", async (ctx) => {
          expect(await setup(ctx, start(target))).toMatchObject({ status: "needs-authorization" });
          const failed = gateway.requests.get(ctx.vars.requestIds[0]!);
          assert(failed);
          failed.status = "failed";
          failed.errorCode = "authorization_failed";
          failed.errorMessage = "Consent was rejected";
          const checked = await setup(ctx, check(target));
          assert(checked.status === "needs-input");
          expect(checked.instructions).toContain(
            "The last OAuth attempt failed (authorization_failed): Consent was rejected.",
          );
          const restarted = await setup(ctx, start(target));
          expect(restarted).toMatchObject({ status: "needs-authorization", connectionId: target });
          expect(ctx.vars.requestIds).toHaveLength(2);
          expect(gateway.links).toHaveLength(2);
        }),
        then.assert("an attempt the gateway purged asks for a start too", async (ctx) => {
          gateway.requests.delete(ctx.vars.requestIds[1]!);
          const checked = await setup(ctx, check(target));
          assert(checked.status === "needs-input");
          expect(checked.instructions).toContain(
            "The last OAuth attempt expired before consent completed.",
          );
          const restarted = await setup(ctx, start(target));
          expect(restarted).toMatchObject({ status: "needs-authorization", connectionId: target });
          expect(ctx.vars.requestIds).toHaveLength(3);
          expect(gateway.links).toHaveLength(3);
          // Later steps follow the live replacement, not the purged attempt.
          ctx.vars.requestIds.splice(1, 1);
        }),
        then.assert("only the replacement's consent binds the name", async (ctx) => {
          const [first, replacement] = ctx.vars.requestIds;
          assert(first && replacement);
          gateway.authorize(first, "stale-account");
          gateway.authorize(replacement, "gmail-account");
          expect(await setup(ctx, check(target))).toEqual({
            connectionId: target,
            status: "ready",
          });
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.execute({ connectionId: ${JSON.stringify(target)}, actionId: "gmail.search_threads", input: { query: "is:unread" } })`,
          });
          expect(run.result).toMatchObject({ query: "is:unread" });
          expect(gateway.executions.map((execution) => execution.connectedAccountId)).toEqual([
            "gmail-account",
          ]);
        }),
        then.assert("setup input starts another name, which discovery then offers", async (ctx) => {
          expect(
            await setup(ctx, start(target, { start: true, connectionName: "work" })),
          ).toMatchObject({ status: "needs-authorization", connectionId: workTarget });
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => (await integrations.discover()).find((service) => service.id === "gmail").setupTargets`,
          });
          expect(run.result).toEqual([
            { kind: "connection", connectionId: target },
            { kind: "connection", connectionId: workTarget },
          ]);
          // Repeating the start reuses the pending link instead of abandoning it.
          const repeated = await setup(ctx, start(workTarget));
          assert(repeated.status === "needs-authorization");
          expect(new Set(ctx.vars.requestIds.slice(2))).toHaveProperty("size", 1);
        }),
        then.assert(
          "invalid input selects no connection, not even a pending or ready one",
          async (ctx) => {
            const links = gateway.links.length;
            // `target` is ready and `workTarget` is pending; neither may answer for invalid input.
            for (const connectionId of [target, workTarget]) {
              for (const operation of ["setup", "reconfigure"]) {
                await expect(
                  ctx.runCodemode({
                    scope: owner,
                    code: `async () => await ${start(connectionId, { start: true, connectionName: "Work" }, operation)}`,
                  }),
                ).rejects.toThrow();
              }
            }
            expect(gateway.links).toHaveLength(links);
          },
        ),
        then.assert("reconfigure consents again while the account stays usable", async (ctx) => {
          const checked = await setup(ctx, check(target, "reconfigure"));
          assert(checked.status === "needs-input");
          expect(checked.instructions).toContain("The current account stays usable");
          expect(await setup(ctx, start(target, { start: true }, "reconfigure"))).toMatchObject({
            status: "needs-authorization",
            connectionId: target,
          });
          // Setup reports the pending replacement until its consent confirms.
          expect(await setup(ctx, check(target))).toMatchObject({ status: "needs-authorization" });
          gateway.authorize(ctx.vars.requestIds.at(-1)!, "replacement-account");
          expect(await setup(ctx, check(target))).toEqual({
            connectionId: target,
            status: "ready",
          });
          await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.execute({ connectionId: ${JSON.stringify(target)}, actionId: "gmail.search_threads", input: { query: "is:read" } })`,
          });
          expect(gateway.executions.map((execution) => execution.connectedAccountId)).toEqual([
            "gmail-account",
            "replacement-account",
          ]);
        }),
      ];
    },
  }));
});

test("A Connector connection sends its own requests through the gateway when its configuration allows it", async () => {
  await runProjectConnectorScenario((gateway) => ({
    objects: scenarioObjects,
    name: "Connector custom requests",
    vars: () => ({}),
    steps: ({ then }) => {
      const request = (input: unknown) =>
        `integrations.execute({ connectionId: ${JSON.stringify(target)}, actionId: "request", input: ${JSON.stringify(input)} })`;
      /** Lists the connection's actions and sends one request, reporting a refusal as its message. */
      const actionsAndRequest = (input: unknown) => `async () => {
        const actions = (await integrations.actions({ connectionId: ${JSON.stringify(target)} }))
          .map(({ id, validation }) => ({ id, validation }));
        try {
          return { actions, sent: await ${request(input)} };
        } catch (error) {
          return { actions, sent: error.message };
        }
      }`;
      const profile = { method: "GET", path: "/users/me/profile", body: { type: "empty" } };
      return [
        then.assert("the owner connects an account", async (ctx) => {
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.setup({ kind: "input", connectionId: ${JSON.stringify(target)}, input: { start: true } })`,
          });
          const progress = integrationSetupProgressSchema.parse(run.result);
          assert(progress.status === "needs-authorization");
          const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
          assert(requestId);
          gateway.authorize(requestId, "gmail-account");
          const checked = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.setup({ kind: "check", connectionId: ${JSON.stringify(target)} })`,
          });
          expect(checked.result).toMatchObject({ status: "ready" });
        }),
        then.assert("a configuration without the proxy offers no request action", async (ctx) => {
          const run = await ctx.runCodemode({ scope: owner, code: actionsAndRequest(profile) });
          expect(run.result).toEqual({
            actions: [{ id: "gmail.search_threads", validation: { kind: "input-checked" } }],
            sent: "Connector integration returned 400: The account's provider configuration does not allow proxy requests",
          });
          expect(gateway.proxyRequests).toEqual([]);
        }),
        then.assert(
          "with the proxy, the request reaches the provider as the account and returns its answer",
          async (ctx) => {
            const config = gateway.providerConfigs.find(({ id }) => id === "gmail-provider");
            assert(config);
            config.proxyAvailable = true;
            gateway.answerProxy(() => ({
              status: 200,
              headers: { "content-type": "application/json" },
              data: { emailAddress: "owner@example.com" },
            }));
            const run = await ctx.runCodemode({
              scope: owner,
              code: actionsAndRequest({ ...profile, query: { fields: "emailAddress" } }),
            });
            expect(run.result).toEqual({
              actions: [
                { id: "gmail.search_threads", validation: { kind: "input-checked" } },
                { id: "request", validation: { kind: "checked" } },
              ],
              sent: {
                ok: true,
                response: {
                  status: 200,
                  statusText: "",
                  headers: { "content-type": "application/json" },
                  body: { type: "json", value: { emailAddress: "owner@example.com" } },
                },
                error: null,
              },
            });
            expect(gateway.proxyRequests).toEqual([
              {
                service: "gmail",
                connectedAccountId: "gmail-account",
                endpoint: "/users/me/profile",
                method: "GET",
                query: { fields: "emailAddress" },
                headers: {},
              },
            ]);
          },
        ),
        then.assert("the provider's error status is a result the caller can read", async (ctx) => {
          gateway.answerProxy(() => ({
            status: 404,
            headers: { "content-type": "application/json" },
            data: { error: { message: "Requested entity was not found." } },
          }));
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => await ${request({ method: "DELETE", path: "/users/me/drafts/missing", body: { type: "empty" } })}`,
          });
          expect(run.result).toMatchObject({
            ok: false,
            response: {
              status: 404,
              body: {
                type: "json",
                value: { error: { message: "Requested entity was not found." } },
              },
            },
            error: { code: "HTTP_ERROR" },
          });
        }),
        then.assert("another user cannot send as the owner's account", async (ctx) => {
          const run = await ctx.runCodemode({
            scope: stranger,
            code: `async () => { try { return await ${request(profile)}; } catch (error) { return error.message; } }`,
          });
          expect(run.result).toEqual(
            "Connector integration requires a confirmed account before action execution.",
          );
          expect(gateway.proxyRequests).toHaveLength(2);
        }),
      ];
    },
  }));
});

test("A Connector download stores its file as a blob and never hands out the transit URL", async () => {
  const buckets = blobsR2BucketsFromEnv(
    {
      BLOBS_R2_BUCKET: "backoffice-blobs",
      BLOBS_R2_ACCESS_KEY_ID: "access-key-1",
      BLOBS_R2_SECRET_ACCESS_KEY: "secret-key-1",
      BLOBS_R2_ENDPOINT: "https://account-1.r2.cloudflarestorage.com",
      DOCS_PUBLIC_BASE_URL: "https://backoffice.example/",
    },
    "enforced",
  );
  assert(buckets);
  const r2 = createFakeR2(buckets);
  const invoice = new TextEncoder().encode("%PDF-1.7 the invoice %%EOF");
  await runProjectConnectorScenario((gateway) => ({
    objects: {
      ...scenarioObjects,
      BLOBS: (input) => new BlobsObject({ ...input, storage: { buckets, fetch: r2.fetch } }),
    },
    name: "Connector downloads into blobs",
    vars: () => ({}),
    steps: ({ then }) => {
      const execute = (actionId: string, input: unknown) => `async () => {
        try {
          return await integrations.execute({ connectionId: ${JSON.stringify(target)}, actionId: ${JSON.stringify(actionId)}, input: ${JSON.stringify(input)} });
        } catch (error) {
          return error.message;
        }
      }`;
      const attachment = { messageId: "message-1", attachmentId: "attachment-1" };
      return [
        then.assert("the owner connects an account that may download attachments", async (ctx) => {
          gateway.catalogActions.set("gmail.download_attachment", {
            id: "gmail.download_attachment",
            service: "gmail",
            name: "Download Gmail attachment",
            description: "Download a Gmail attachment to a temporary URL.",
            inputSchema: {
              type: "object",
              properties: { messageId: { type: "string" }, attachmentId: { type: "string" } },
              required: ["messageId", "attachmentId"],
              additionalProperties: false,
            },
            outputSchema: {
              type: "object",
              properties: {
                filename: { type: "string" },
                mimeType: { type: "string" },
                sizeBytes: { type: "integer" },
                transitUrl: { type: "string", format: "uri" },
              },
              required: ["filename", "mimeType", "sizeBytes", "transitUrl"],
              additionalProperties: false,
            },
          });
          gateway.providerConfigs[0]!.actionIds.push("gmail.download_attachment");
          gateway.actionHandlers.set("gmail.download_attachment", () => ({
            output: {
              filename: "invoice.pdf",
              mimeType: "application/pdf",
              sizeBytes: invoice.byteLength,
              transitUrl: gateway.putInTransit(invoice),
            },
          }));
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.setup({ kind: "input", connectionId: ${JSON.stringify(target)}, input: { start: true } })`,
          });
          const progress = integrationSetupProgressSchema.parse(run.result);
          assert(progress.status === "needs-authorization");
          const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
          assert(requestId);
          gateway.authorize(requestId, "gmail-account");
          const checked = await ctx.runCodemode({
            scope: owner,
            code: `async () => await integrations.setup({ kind: "check", connectionId: ${JSON.stringify(target)} })`,
          });
          expect(checked.result).toMatchObject({ status: "ready" });
        }),
        then.assert("the download takes a blob key and returns the blob", async (ctx) => {
          const run = await ctx.runCodemode({
            scope: owner,
            code: `async () => (await integrations.actions({ connectionId: ${JSON.stringify(target)} }))
              .find(({ id }) => id === "gmail.download_attachment")`,
          });
          expect(run.result).toMatchObject({
            inputSchema: { required: ["messageId", "attachmentId", "blobKey"] },
            outputSchema: { required: ["filename", "mimeType", "sizeBytes", "blob"] },
          });
          expect(JSON.stringify(run.result)).not.toContain("transitUrl");
        }),
        then.assert("downloading stores the file as the blob", async (ctx) => {
          const run = await ctx.runCodemode({
            scope: owner,
            code: execute("gmail.download_attachment", {
              ...attachment,
              blobKey: "mail/invoice.pdf",
            }),
          });
          const blob = {
            key: "mail/invoice.pdf",
            sizeBytes: invoice.byteLength,
            contentType: "application/pdf",
            etag: await etagOf(invoice),
          };
          expect(run.result).toEqual({
            filename: "invoice.pdf",
            mimeType: "application/pdf",
            sizeBytes: invoice.byteLength,
            blob,
          });
          // The gateway never saw the blob key.
          expect(gateway.executions.at(-1)?.input).toEqual(attachment);
          const read = await ctx.runCodemode({
            scope: owner,
            code: `async () => Array.from((await blobs.read({ key: "mail/invoice.pdf", offset: 0, length: 1024 })).content)`,
          });
          expect(read.result).toEqual(Array.from(invoice));
        }),
        then.assert(
          "a download without a blob key refuses to hand out the transit URL",
          async (ctx) => {
            const run = await ctx.runCodemode({
              scope: owner,
              code: execute("gmail.download_attachment", attachment),
            });
            assert.strictEqual(
              run.result,
              "gmail.download_attachment downloads a file: give blobKey, the key of the blob to store it as.",
            );
          },
        ),
        then.assert("other actions take no blob key, and never run with one", async (ctx) => {
          const executions = gateway.executions.length;
          const run = await ctx.runCodemode({
            scope: owner,
            code: execute("gmail.search_threads", {
              query: "invoice",
              blobKey: "mail/search.json",
            }),
          });
          assert.strictEqual(run.result, "Only actions that download a file take blobKey.");
          expect(gateway.executions).toHaveLength(executions);
        }),
        then.assert("a file that differs from its stated size is not stored", async (ctx) => {
          gateway.actionHandlers.set("gmail.download_attachment", () => ({
            output: {
              filename: "invoice.pdf",
              mimeType: "application/pdf",
              sizeBytes: invoice.byteLength + 1,
              transitUrl: gateway.putInTransit(invoice),
            },
          }));
          const run = await ctx.runCodemode({
            scope: owner,
            code: execute("gmail.download_attachment", {
              ...attachment,
              blobKey: "mail/short.pdf",
            }),
          });
          expect(run.result).toBe(
            `Blobs returned 400: The body does not hold the ${invoice.byteLength + 1} bytes its Content-Length states.`,
          );
          const got = await ctx.runCodemode({
            scope: owner,
            code: `async () => await blobs.get({ key: "mail/short.pdf" })`,
          });
          expect(got.result).toBeNull();
        }),
      ];
    },
  }));
});
