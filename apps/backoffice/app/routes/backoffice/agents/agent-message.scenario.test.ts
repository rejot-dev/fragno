import { assert, expect, test } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";

import type { ConversationView } from "@earendil-works/pi-durable";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeServiceExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import {
  behindBackofficeLayout,
  sessionUserId,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { createScriptedPiAgentDependencies } from "../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../workers/pi-object";
import { sendPiAgentMessage } from "./agent-message.server";

/** What the person said to their assistant, as its model reads it. */
async function userMessages(ctx: BackofficeScenarioContext): Promise<string[]> {
  const scope = personalScope(ctx.vars.userId as string);
  const response = await ctx.runtime.objects.piManager
    .for(scope)
    .http.fetchAuthorized(
      new Request("https://backoffice.example/api/pi-manager/agents/assistant/view"),
      {
        execution: createBackofficeServiceExecution({
          scope,
          service: { type: "automation", id: "agent-message-scenario" },
        }),
      },
    );
  assert.equal(response.status, 200, await response.clone().text());
  const view = await response.json<ConversationView>();
  return view.entries
    .flatMap((entry) => entry.model ?? [])
    .flatMap((message) =>
      message.role !== "user"
        ? []
        : typeof message.content === "string"
          ? [message.content]
          : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    );
}

function personalScope(userId: string) {
  return { kind: "user", userId, jurisdiction: null } as const;
}

/**
 * Sends a message from an agent's composer, as the person whose session `cookie` carries; from the
 * drawer, with the scope of the page beside it.
 */
async function sendMessage(
  ctx: BackofficeScenarioContext,
  agentName: string,
  content: string,
  pageScope: { scope: BackofficeContextScope; label: string } | null,
) {
  const request = new Request(`https://backoffice.example/backoffice/agents/${agentName}`, {
    method: "POST",
    headers: { cookie: ctx.vars.cookie as string },
  });
  const context = createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
  const formData = new FormData();
  formData.set("content", content);
  if (pageScope !== null) {
    formData.set("pageScope", backofficeScopePathSegment(pageScope.scope));
    formData.set("pageScopeLabel", pageScope.label);
  }
  return await behindBackofficeLayout(() =>
    sendPiAgentMessage({
      request,
      context,
      scope: personalScope(ctx.vars.userId as string),
      agentName,
      requestId: crypto.randomUUID(),
      formData,
    }),
  )({ request, context, params: {} });
}

test("people write only to the assistant, and other agents take work from agents and workflows", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "writing to agents",
      objects: {
        ...allLocalObjects,
        PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
          const faux = fauxProvider();
          faux.setResponses([
            fauxAssistantMessage("Here is your week."),
            fauxAssistantMessage("Reconciled."),
            fauxAssistantMessage("Found them."),
            fauxAssistantMessage("Done."),
            fauxAssistantMessage("Asked."),
          ]);
          const models = createModels();
          models.setProvider(faux.provider);
          return new PiObject({
            state,
            runtime,
            dependencies: createScriptedPiAgentDependencies(models),
            openStorage: openPiSessionStore,
            idFromConfig: piAgentIdFromConfig,
            nowEpochMs,
          });
        },
      },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "grace@example.test", captureSessionCookieAs: "session" }),
        then.assert("Grace works in her personal scope", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session as string);
          ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session as string, null);
        }),
        then.assert("the assistant defines a bookkeeper without a category", async (ctx) => {
          const { result } = await ctx.runCodemode({
            scope: personalScope(ctx.vars.userId as string),
            code: `async () => await pi.createAgent({
              agentName: "bookkeeper",
              description: "Reconciles the books every night.",
              model: null,
              permissions: ["*"],
              instructions: "",
              category: null,
            })`,
          });
          expect(result).toMatchObject({ agentName: "bookkeeper", category: null });
        }),
        then.assert("Grace's message to the bookkeeper is refused", async (ctx) => {
          await expect(sendMessage(ctx, "bookkeeper", "Reconcile March.", null)).resolves.toEqual({
            ok: false,
            error: "Bookkeeper takes work from agents and workflows, not messages.",
          });
        }),
        then.assert("her message to her assistant is queued", async (ctx) => {
          await expect(sendMessage(ctx, "assistant", "Plan my week.", null)).resolves.toMatchObject(
            {
              ok: true,
              receipt: { status: "queued" },
            },
          );
        }),
        then.assert("a workflow's prompt to the bookkeeper is queued", async (ctx) => {
          const { result } = await ctx.runCodemode({
            scope: personalScope(ctx.vars.userId as string),
            code: `async () => await pi.submitPrompt({ agentName: "bookkeeper", content: "Reconcile March." })`,
          });
          expect(result).toMatchObject({ status: "queued" });
        }),
        then.assert(
          "each of her messages names the scope she has open, which her assistant works in first",
          async (ctx) => {
            const userId = ctx.vars.userId as string;
            const books = {
              kind: "project",
              owner: { kind: "org", orgId: "org-ada-labs", jurisdiction: null },
              projectId: "books",
            } as const;
            await expect(
              sendMessage(ctx, "assistant", "Where are March's invoices?", {
                scope: books,
                label: "Ada Labs / Books",
              }),
            ).resolves.toMatchObject({ ok: true });
            await expect(
              sendMessage(ctx, "assistant", "And mine?", {
                scope: personalScope(userId),
                label: "grace@example.test",
              }),
            ).resolves.toMatchObject({ ok: true });
            await expect(
              sendMessage(ctx, "assistant", "Add an organization.", {
                scope: { kind: "system" },
                label: "System administration",
              }),
            ).resolves.toMatchObject({ ok: true });
            const asked = await userMessages(ctx);
            expect(asked).toContain(
              `Where are March's invoices?\n\n<backoffice-page-scope label="Ada Labs / Books" context="context.org(&quot;org-ada-labs&quot;).project(&quot;books&quot;)"/>`,
            );
            expect(asked).toContain(
              `And mine?\n\n<backoffice-page-scope label="grace@example.test" context="context.user(&quot;${userId}&quot;)"/>`,
            );
            // The administration pages point at the system scope's assistant, which does that work.
            expect(asked).toContain(
              `Add an organization.\n\n<backoffice-page-scope label="System administration" context="context.system()"/>`,
            );
          },
        ),
      ],
    }),
  );
});
