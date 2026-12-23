import { assert, expect, test, vi } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { defineBackofficeScenario, runBackofficeScenario } from "@/fragno/automation/scenario";
import { entitlementInScope } from "@/fragno/entitlements/entitlements.server";
import { setOverrideInScope } from "@/fragno/overrides/overrides.server";

import { createScriptedPiAgentDependencies } from "../../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../../workers/pi-object";
import type { OtlpSpan } from "./agent-trace-spans";
import { createAgentTracesExtension, type AgentTraceSink } from "./agent-traces-extension";

const north = { kind: "org", orgId: "north", jurisdiction: null } as const;
const execution = createBackofficeUserExecution({ scope: north, userId: "alice" });

/** Said by the person, the model, a program, and an error, so any of them leaking is seen. */
const CONTENT = "confidential-content";

/** Enough tool calls that a run's entries are read in several pages. */
const REPEATS = 25;

const program = `async () => {
  await state.writeFile({ path: "/workspace/${CONTENT}.txt", content: "${CONTENT}" });
  await pi.submitPrompt({ agentName: "assistant", requestId: "check-" + crypto.randomUUID(), subagent: true, content: "Check ${CONTENT}." });
  return "${CONTENT}";
}`;

const respond: FauxResponseStep = (context) => {
  const asked = JSON.stringify(
    context.messages.filter((message) => message.role === "user").at(-1)?.content,
  );
  if (asked.includes("Check")) {
    return fauxAssistantMessage(`Checked ${CONTENT}.`);
  }
  if (asked.includes("Fail")) {
    return fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: `The provider refused ${CONTENT}.`,
    });
  }
  const asks = context.messages.map((message) => message.role).lastIndexOf("user");
  const results = context.messages.slice(asks).filter((message) => message.role === "toolResult");
  if (asked.includes("Repeat") && results.length < REPEATS) {
    return fauxAssistantMessage(
      [fauxToolCall("codemode", { code: `async () => "result ${results.length}"` })],
      { stopReason: "toolUse" },
    );
  }
  if (asked.includes("Repeat")) {
    return fauxAssistantMessage("Repeated.");
  }
  switch (results.length) {
    case 0:
      return fauxAssistantMessage([fauxToolCall("codemode", { code: program })], {
        stopReason: "toolUse",
      });
    case 1:
      return fauxAssistantMessage(
        [fauxToolCall("codemode", { code: `async () => { throw new Error("${CONTENT}"); }` })],
        { stopReason: "toolUse" },
      );
    default:
      return fauxAssistantMessage(`Done with ${CONTENT}.`);
  }
};

function tracedAgents(
  sink: AgentTraceSink,
  background: (work: Promise<void>) => void,
): LocalBackofficeObjects {
  return {
    PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
      const faux = fauxProvider();
      faux.setResponses(Array.from({ length: 100 }, () => respond));
      const models = createModels();
      models.setProvider(faux.provider);
      return new PiObject({
        state,
        runtime,
        dependencies: {
          ...createScriptedPiAgentDependencies(models),
          settings: { retry: { enabled: false } },
          extensions: (config, agent) => [
            createAgentTracesExtension({
              config,
              agent,
              objectId: "assistant-object",
              serviceVersion: "version-1",
              recordsContent: async () =>
                (await entitlementInScope(runtime, config.scope, "agent-traces.content")) ===
                "full",
              sink,
              background,
            }),
          ],
        },
        openStorage: openPiSessionStore,
        idFromConfig: piAgentIdFromConfig,
        nowEpochMs,
      });
    },
  };
}

async function ask(runtime: InMemoryBackofficeRuntime, requestId: string, content: string) {
  const submitted = await runtime.objects.piManager.for(north).http.fetchAuthorized(
    new Request("https://pi-manager.test/api/pi-manager/agents/assistant/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId, content }),
    }),
    { execution, propagationContext: null },
  );
  assert.equal(submitted.status, 202, await submitted.clone().text());
  await runtime.drain();
}

async function promptStatus(runtime: InMemoryBackofficeRuntime, requestId: string) {
  const response = await runtime.objects.piManager
    .for(north)
    .http.fetchAuthorized(
      new Request(`https://pi-manager.test/api/pi-manager/agents/assistant/prompts/${requestId}`),
      { execution, propagationContext: null },
    );
  return (await response.json<{ status: string }>()).status;
}

function attribute(span: OtlpSpan, key: string) {
  const value = span.attributes.find((candidate) => candidate.key === key)?.value;
  return value === undefined ? undefined : Object.values(value)[0];
}

/** The run named `agentName` with what is under each of its spans, by name. */
function traceOf(spans: readonly OtlpSpan[], agentName: string) {
  const roots = spans.filter((span) => span.name === `invoke_agent ${agentName}`);
  expect(roots).toHaveLength(1);
  const [root] = roots;
  const own = spans.filter((span) => span.traceId === root.traceId);
  const under = (parent: OtlpSpan) => own.filter((span) => span.parentSpanId === parent.spanId);
  return { root, own, under };
}

test("agent runs are traced with their content only where the entitlement grants it", async () => {
  let sent: OtlpSpan[] = [];
  let ingests = 0;
  let refusing = false;
  // While set, the sink takes requests but answers none.
  const hang = { until: null as Promise<void> | null };
  let exports: Promise<void>[] = [];
  async function exported() {
    await Promise.all(exports);
    exports = [];
  }
  const sink: AgentTraceSink = {
    async ingest(payload) {
      ingests += 1;
      await hang.until;
      if (refusing) {
        return new Response("Agent tracing is off.", { status: 403 });
      }
      const { resourceSpans } = JSON.parse(JSON.stringify(payload)) as {
        resourceSpans: { scopeSpans: { spans: OtlpSpan[] }[] }[];
      };
      sent.push(...resourceSpans.flatMap(({ scopeSpans }) => scopeSpans.flatMap((s) => s.spans)));
      return new Response(null);
    },
  };

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "agent traces with and without content",
      options: { drain: false },
      objects: { ...allLocalObjects, ...tracedAgents(sink, (work) => exports.push(work)) },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      setup: ({ given }) => [
        given.auth.user({ id: "alice" }),
        given.auth.organization({ id: "north", slug: "north-co", ownerUserId: "alice" }),
      ],
      steps: ({ then }) => [
        then.assert("without a grant, traces say what ran but nothing said", async (ctx) => {
          await ask(ctx.runtime, "metadata", `Work on ${CONTENT}.`);
          await ask(ctx.runtime, "metadata-failure", `Fail on ${CONTENT}.`);
          await exported();

          expect(sent.map((span) => span.name)).toEqual(
            expect.arrayContaining([
              "chat faux-1",
              "execute_tool codemode",
              "execute_tool state.writeFile",
            ]),
          );
          expect(JSON.stringify(sent)).not.toContain(CONTENT);
        }),
        then.assert("with a grant, a run is one trace holding all it said and did", async (ctx) => {
          await setOverrideInScope(ctx.runtime.services, {
            kind: "entitlement",
            scope: north,
            key: "agent-traces.content",
            value: "full",
          });
          sent = [];
          await ask(ctx.runtime, "full", `Work on ${CONTENT}.`);
          await exported();

          const { root, own, under } = traceOf(sent, "backoffice-assistant");
          expect(root.parentSpanId).toBeUndefined();
          assert(attribute(root, "rejot.run.outcome") === "answered");
          expect(attribute(root, "gen_ai.input.messages")).toContain(`Work on ${CONTENT}.`);
          expect(attribute(root, "gen_ai.output.messages")).toContain(`Done with ${CONTENT}.`);

          const chats = under(root).filter((span) => span.name === "chat faux-1");
          expect(chats).toHaveLength(3);
          for (const chat of chats) {
            expect(attribute(chat, "gen_ai.input.messages")).toContain(`Work on ${CONTENT}.`);
            expect(attribute(chat, "gen_ai.output.messages")).toContain(CONTENT);
            expect(attribute(chat, "gen_ai.system_instructions")).toContain("Backoffice");
            expect(attribute(chat, "gen_ai.tool.definitions")).toContain("awaitSubagents");
            expect(Number(attribute(chat, "gen_ai.usage.input_tokens"))).toBeGreaterThan(0);
          }

          const [worked, failed, ...others] = under(root).filter((span) =>
            span.name.startsWith("execute_tool"),
          );
          expect(others).toEqual([]);
          expect(attribute(worked, "gen_ai.tool.call.arguments")).toContain("state.writeFile");
          expect(attribute(worked, "gen_ai.tool.call.result")).toContain(CONTENT);
          expect(under(worked).map((span) => span.name)).toEqual([
            "execute_tool state.writeFile",
            "execute_tool pi.submitPrompt",
          ]);
          expect(failed.status).toMatchObject({ code: 2 });
          expect(failed.status.message).toContain(CONTENT);

          for (const span of own) {
            assert(attribute(span, "gen_ai.agent.name") === "backoffice-assistant");
            assert(attribute(span, "gen_ai.agent.id") === "assistant-object");
            expect(attribute(span, "gen_ai.conversation.id")).toBeDefined();
            expect(attribute(span, "rejot.request.id")).toEqual("full");
            assert(attribute(span, "rejot.org.id") === "north");
            assert(attribute(span, "user.id") === "alice");
            assert(attribute(span, "rejot.trigger") === "backoffice");
          }
        }),
        then.assert("the subagent it started is a trace of its own", () => {
          const parent = traceOf(sent, "backoffice-assistant");
          const subagent = traceOf(sent, "backoffice-subagent");
          expect(subagent.root.traceId).not.toBe(parent.root.traceId);
          assert(attribute(subagent.root, "gen_ai.agent.id") === "assistant-object");
          // The request ID its transcript is named by.
          expect(attribute(subagent.root, "rejot.request.id")).toMatch(/^check-/);
          expect(attribute(subagent.root, "gen_ai.output.messages")).toContain(
            `Checked ${CONTENT}.`,
          );
        }),
        then.assert("a failed run says why", async (ctx) => {
          sent = [];
          await ask(ctx.runtime, "failure", `Fail on ${CONTENT}.`);
          await exported();

          const { root, under } = traceOf(sent, "backoffice-assistant");
          assert(attribute(root, "rejot.run.outcome") === "model_error");
          expect(root.status).toMatchObject({
            code: 2,
            message: expect.stringContaining(`The provider refused ${CONTENT}.`),
          });
          expect(under(root).map((span) => span.status.code)).toEqual([2]);
        }),
        then.assert("a sink that refuses traces does not fail the run", async (ctx) => {
          refusing = true;
          await ask(ctx.runtime, "refused", `Work on ${CONTENT}.`);
          await exported();
          assert((await promptStatus(ctx.runtime, "refused")) === "completed");
          refusing = false;
        }),
        then.assert("a run longer than a page of entries is traced whole", async (ctx) => {
          sent = [];
          await ask(ctx.runtime, "long", "Repeat the program.");
          await exported();

          const { root, under } = traceOf(sent, "backoffice-assistant");
          expect(attribute(root, "gen_ai.input.messages")).toContain("Repeat the program.");
          expect(attribute(root, "gen_ai.output.messages")).toContain("Repeated.");
          const calls = under(root).filter((span) => span.name === "execute_tool codemode");
          expect(
            calls.map((call) => [
              attribute(call, "gen_ai.tool.call.arguments"),
              attribute(call, "gen_ai.tool.call.result"),
            ]),
          ).toEqual(
            Array.from({ length: REPEATS }, (_, index) => [
              expect.stringContaining(`result ${index}`),
              `result ${index}`,
            ]),
          );
        }),
        then.assert(
          "a sink that hangs holds up no run, and few exports wait for it",
          async (ctx) => {
            const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
            try {
              let answer!: () => void;
              hang.until = new Promise<void>((resolve) => (answer = resolve));
              ingests = 0;
              sent = [];
              await ask(ctx.runtime, "hanging", "Repeat the program.");
              assert((await promptStatus(ctx.runtime, "hanging")) === "completed");
              assert.equal(ingests, 1);
              expect(warnings).toHaveBeenCalledWith(expect.objectContaining({ stage: "dropped" }));

              hang.until = null;
              answer();
              await exported();
              expect(sent).toHaveLength(16);

              sent = [];
              await ask(ctx.runtime, "recovered", `Work on ${CONTENT}.`);
              await exported();
              traceOf(sent, "backoffice-assistant");
            } finally {
              warnings.mockRestore();
            }
          },
        ),
      ],
    }),
  );
});
