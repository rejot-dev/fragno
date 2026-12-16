import { assert, expect, test } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { defineExtension } from "@earendil-works/pi-durable";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeServiceExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createCodemodeTool } from "@/fragno/pi/extensions/backoffice/codemode-tool";

import { ApiObject } from "../../../../../workers/api-object";
import { createScriptedPiAgentDependencies } from "../../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../../workers/pi-object";

const PI_SCENARIO_AVAILABLE_MODELS = [
  {
    provider: "faux",
    modelId: "faux-1",
    label: "Faux 1",
    contextWindow: 128_000,
    thinkingLevels: ["off"],
  },
] as const;

const alice = { kind: "user", userId: "alice", jurisdiction: null } as const;
const providerOrigin = "https://gifs.provider.test";
const target = { connectionId: "api#gifs" };
const knownInput = {
  baseUrl: providerOrigin,
  type: "apiKey",
  location: "query",
  parameter: "api_key",
};
const keySecret = {
  field: "key",
  label: "GIFs API key",
  description: "Create one on the GIFs developer dashboard: https://gifs.provider.test/dashboard",
};

const keyRequest = {
  ...target,
  operation: "setup",
  input: knownInput,
  title: "Connect GIFs",
  secrets: [keySecret],
} as const;

/** The agent asks for the key with one codemode call, `code`, then ends its turn. */
function agentAskingForTheKey(requests: string[], code: string): LocalBackofficeObjects {
  return {
    PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
      const faux = fauxProvider();
      faux.setResponses([
        fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
        fauxAssistantMessage([fauxText("The form asks for your GIFs key.")]),
      ]);
      const models = createModels();
      models.setProvider(faux.provider);
      return new PiObject({
        state,
        runtime,
        dependencies: {
          ...createScriptedPiAgentDependencies(models),
          extensions: (_config, agent) => [
            defineExtension({ name: "scenario", tools: [createCodemodeTool(agent, null)] }),
          ],
        },
        openStorage: openPiSessionStore,
        idFromConfig: piAgentIdFromConfig,
        nowEpochMs,
      });
    },
    API: (options) =>
      new ApiObject({
        ...options,
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const authorization = request.headers.get("authorization");
          requests.push(authorization ? `${request.url} ${authorization}` : request.url);
          return Response.json({ data: [] });
        },
      }),
  };
}

async function promptAgent(ctx: BackofficeScenarioContext) {
  const execution = createBackofficeUserExecution({ scope: alice, userId: "alice" });
  const submitted = await ctx.runtime.objects.piManager.for(alice).http.fetchAuthorized(
    new Request("https://pi-manager.test/api/pi-manager/agents/assistant/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "connect-gifs", content: "Connect GIFs." }),
    }),
    { execution, propagationContext: null },
  );
  assert.equal(submitted.status, 202, await submitted.clone().text());
}

async function agentConversation(scope: BackofficeContextScope, ctx: BackofficeScenarioContext) {
  const response = await ctx.runtime.objects.piManager
    .for(scope)
    .http.fetchAuthorized(
      new Request("https://pi-manager.test/api/pi-manager/agents/assistant/view"),
      {
        execution: createBackofficeServiceExecution({
          scope,
          service: { type: "automation", id: "request-input-scenario" },
        }),
      },
    );
  assert.equal(response.status, 200, await response.clone().text());
  return await response.text();
}

test("an agent collects a connection's key in a form card, and the key reaches only the provider", async () => {
  const requests: string[] = [];
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "integrations.requestInput collects secrets outside the conversation",
      objects: {
        ...allLocalObjects,
        ...agentAskingForTheKey(
          requests,
          `async () => await integrations.requestInput(${JSON.stringify(keyRequest)})`,
        ),
      },
      piAvailableModels: PI_SCENARIO_AVAILABLE_MODELS,
      // The form is a static workflow, read from the product's files.
      files: backofficeFiles.staticOnly(),
      vars: () => ({ instanceId: "", waitingFor: "" }),
      setup: ({ given }) => [given.auth.user({ id: "alice" })],
      steps: ({ then }) => [
        then.assert(
          "a request names only secret fields, and keeps secrets out of input",
          async (ctx) => {
            const run = await ctx.runCodemode({
              scope: alice,
              code: `async () => {
              const request = ${JSON.stringify({ ...target, operation: "setup", title: "Connect GIFs" })};
              const attempt = (extra) => integrations.requestInput({ ...request, ...extra }).then(
                () => "accepted",
                (error) => error.message,
              );
              return {
                notSecret: await attempt({ input: ${JSON.stringify(knownInput)}, secrets: [{ ...${JSON.stringify(keySecret)}, field: "baseUrl" }] }),
                keyInInput: await attempt({ input: { ...${JSON.stringify(knownInput)}, key: "from-chat" }, secrets: [${JSON.stringify(keySecret)}] }),
              };
            }`,
            });
            expect(run.result).toEqual({
              notSecret: expect.stringContaining("baseUrl is not a secret field of api#gifs"),
              keyInInput: expect.stringContaining("leave it out of input"),
            });
          },
        ),
        then.assert("the agent's request shows a form waiting for the key", async (ctx) => {
          await promptAgent(ctx);
          await ctx.runtime.drain();
          // The agent's call returns the form's run, which waits for the user.
          const [toolResult] = JSON.parse(await agentConversation(alice, ctx))
            .entries.flatMap(
              (entry: { model?: { role: string; content: { text: string }[] }[] }) =>
                entry.model ?? [],
            )
            .filter((message: { role: string }) => message.role === "toolResult");
          const { instanceId } = JSON.parse(toolResult.content[0].text) as { instanceId: string };
          const read = await ctx.runCodemode({
            scope: alice,
            code: `async () => await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })`,
          });
          const instance = read.result as {
            id: string;
            details: { status: string };
            meta: { name: string };
            waitingFor: string[];
          };
          assert(instance.meta.name === "integration-input");
          const [waitingFor] = instance.waitingFor;
          assert(waitingFor);
          ctx.vars.instanceId = instance.id;
          ctx.vars.waitingFor = waitingFor;
        }),
        then.assert(
          "submitting the form connects GIFs with the key, which never enters the conversation",
          async (ctx) => {
            await ctx.runCodemode({
              scope: alice,
              code: `async () => await workflow.sendEvent(${JSON.stringify({
                instanceId: ctx.vars.instanceId,
                type: ctx.vars.waitingFor,
                payload: { key: "gifs-key" },
              })})`,
            });
            await ctx.runtime.drain();
            const run = await ctx.runCodemode({
              scope: alice,
              code: `async () => ({
                instance: await workflow.getInstance({ instanceId: ${JSON.stringify(ctx.vars.instanceId)} }),
                settings: (await integrations.get(${JSON.stringify(target)})).settings,
                search: await integrations.execute({ ...${JSON.stringify(target)}, actionId: "request", input: {
                  method: "GET", path: "/v1/gifs/search", query: { q: "cat" }, body: { type: "empty" },
                } }),
              })`,
            });
            expect(run.result).toMatchObject({
              instance: {
                details: {
                  status: "complete",
                  output: { connectionId: "api#gifs", status: "ready" },
                },
              },
              settings: { ...knownInput, location: "query", parameter: "api_key" },
              search: { ok: true },
            });
            expect(requests).toEqual([`${providerOrigin}/v1/gifs/search?q=cat&api_key=gifs-key`]);
            expect(await agentConversation(alice, ctx)).not.toContain("gifs-key");
          },
        ),
        then.assert(
          "a webhook's nested secret stays out of input and the form places it inside auth",
          async (ctx) => {
            const webhook = { connectionId: "webhook#acme" };
            const input = {
              name: "Acme",
              verification: { type: "none" },
              deliveryIdentity: { type: "jsonBodyPath", path: ["id"] },
              auth: { type: "bearer" },
            };
            const tokenSecret = {
              field: "auth.token",
              label: "Acme webhook token",
              description: "The token Acme signs its deliveries with.",
            };
            const instanceId = "acme-webhook-input";
            const started = await ctx.runCodemode({
              scope: alice,
              code: `async () => {
                const inInput = await integrations.requestInput(${JSON.stringify({
                  ...webhook,
                  operation: "setup",
                  title: "Connect Acme",
                  input: { ...input, auth: { type: "bearer", token: "from-chat" } },
                  secrets: [tokenSecret],
                })}).then(() => "accepted", (error) => error.message);
                await workflow.createInstance(${JSON.stringify({
                  path: "/static/automations/integration-input.workflow.js",
                  instanceId,
                  payload: {
                    ...webhook,
                    operation: "setup",
                    title: "Connect Acme",
                    input,
                    secrets: [tokenSecret],
                  },
                })});
                return { inInput };
              }`,
            });
            expect(started.result).toEqual({
              inInput: expect.stringContaining("auth.token is secret"),
            });
            await ctx.runtime.drain();
            const waiting = await ctx.runCodemode({
              scope: alice,
              code: `async () => await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })`,
            });
            const [waitingFor] = (waiting.result as { waitingFor: string[] }).waitingFor;
            assert(waitingFor);
            // The form sends its fields under their names, dots and all.
            await ctx.runCodemode({
              scope: alice,
              code: `async () => await workflow.sendEvent(${JSON.stringify({
                instanceId,
                type: waitingFor,
                payload: { "auth.token": "acme-token" },
              })})`,
            });
            await ctx.runtime.drain();
            const done = await ctx.runCodemode({
              scope: alice,
              code: `async () => await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })`,
            });
            expect(done.result).toMatchObject({
              details: {
                status: "complete",
                output: { connectionId: "webhook#acme", status: "ready" },
              },
            });
          },
        ),
        then.assert(
          "the form fills each of several keys, and a Basic key sent as username with an empty password",
          async (ctx) => {
            const sources = [
              {
                connectionId: "api#demio",
                input: {
                  baseUrl: providerOrigin,
                  type: "apiKeys",
                  keys: [
                    { location: "query", parameter: "api_key" },
                    { location: "query", parameter: "api_secret" },
                  ],
                },
                fields: ["keys.0.key", "keys.1.key"],
                payload: { "keys.0.key": "demio-key", "keys.1.key": "demio-secret" },
              },
              {
                connectionId: "api#close",
                input: { baseUrl: providerOrigin, type: "basic", password: "" },
                fields: ["username"],
                payload: { username: "close-key" },
              },
            ];
            for (const source of sources) {
              const instanceId = `${source.connectionId.replace("api#", "")}-input`;
              await ctx.runCodemode({
                scope: alice,
                code: `async () => await workflow.createInstance(${JSON.stringify({
                  path: "/static/automations/integration-input.workflow.js",
                  instanceId,
                  payload: {
                    connectionId: source.connectionId,
                    operation: "setup",
                    title: "Connect",
                    input: source.input,
                    secrets: source.fields.map((field) => ({
                      field,
                      label: field,
                      description: "From the provider's dashboard.",
                    })),
                  },
                })})`,
              });
              await ctx.runtime.drain();
              const waiting = await ctx.runCodemode({
                scope: alice,
                code: `async () => await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })`,
              });
              const [waitingFor] = (waiting.result as { waitingFor: string[] }).waitingFor;
              assert(waitingFor);
              await ctx.runCodemode({
                scope: alice,
                code: `async () => await workflow.sendEvent(${JSON.stringify({
                  instanceId,
                  type: waitingFor,
                  payload: source.payload,
                })})`,
              });
              await ctx.runtime.drain();
              const run = await ctx.runCodemode({
                scope: alice,
                code: `async () => ({
                  instance: await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} }),
                  request: await integrations.execute({ connectionId: ${JSON.stringify(source.connectionId)}, actionId: "request", input: {
                    method: "GET", path: "/v1/events", body: { type: "empty" },
                  } }),
                })`,
              });
              expect(run.result).toMatchObject({
                instance: {
                  details: {
                    status: "complete",
                    output: { connectionId: source.connectionId, status: "ready" },
                  },
                },
                request: { ok: true },
              });
            }
            expect(requests.slice(-2)).toEqual([
              `${providerOrigin}/v1/events?api_key=demio-key&api_secret=demio-secret`,
              `${providerOrigin}/v1/events Basic ${btoa("close-key:")}`,
            ]);
          },
        ),
      ],
    }),
  );
});

test("the person's assistant asks for an organization's key in a form that waits there", async () => {
  const acme = { kind: "org", orgId: "acme", jurisdiction: null } as const;
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "integrations.requestInput in another scope shows its form from that scope",
      objects: {
        ...allLocalObjects,
        ...agentAskingForTheKey(
          [],
          `async () => await context.org("acme").integrations.requestInput(${JSON.stringify(keyRequest)})`,
        ),
      },
      piAvailableModels: PI_SCENARIO_AVAILABLE_MODELS,
      files: backofficeFiles.staticOnly(),
      setup: ({ given }) => [
        given.auth.user({ id: "alice" }),
        given.auth.organization({
          id: "acme",
          name: "Acme",
          ownerUserId: "alice",
          ownerRoles: ["owner"],
        }),
        given.organization.exists({ id: "acme", name: "Acme", ownerUserId: "alice" }),
      ],
      steps: ({ then }) => [
        then.assert(
          "the conversation shows the form's run in Acme, where it waits for the key",
          async (ctx) => {
            await promptAgent(ctx);
            await ctx.runtime.drain();
            const [toolResult] = JSON.parse(await agentConversation(alice, ctx))
              .entries.flatMap((entry: { model?: { role: string }[] }) => entry.model ?? [])
              .filter((message: { role: string }) => message.role === "toolResult") as {
              details: { shownRuns: unknown };
            }[];
            assert(toolResult);
            const { shownRuns } = toolResult.details;
            expect(shownRuns).toEqual([{ instanceId: expect.any(String), scope: acme }]);
            const [{ instanceId }] = shownRuns as { instanceId: string }[];
            const read = await ctx.runCodemode({
              scope: acme,
              code: `async () => await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })`,
            });
            expect(read.result).toMatchObject({
              meta: { name: "integration-input" },
              waitingFor: [expect.any(String)],
            });
          },
        ),
      ],
    }),
  );
});
