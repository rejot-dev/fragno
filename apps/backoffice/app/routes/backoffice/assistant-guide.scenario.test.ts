import { assert, expect, test } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai/providers/faux";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import type { ConversationView } from "@earendil-works/pi-durable";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeServiceExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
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

import { createScriptedPiAgentDependencies } from "../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../workers/pi-object";
import { action as guideAction } from "./assistant-guide";

const ORIGIN = "https://backoffice.example";

const objects = {
  ...allLocalObjects,
  PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
    const faux = fauxProvider();
    faux.setResponses([
      fauxAssistantMessage([fauxText("Let's connect it.")]),
      fauxAssistantMessage([fauxText("What should it run on?")]),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    return new PiObject({
      state,
      dependencies: createScriptedPiAgentDependencies(models),
      runtime,
      openStorage: openPiSessionStore,
      idFromConfig: piAgentIdFromConfig,
      nowEpochMs,
    });
  },
} satisfies LocalBackofficeObjects;

type Vars = { session: string; cookie: string; userId: string };
type Ctx = BackofficeScenarioContext<Vars>;

/** Answers the assistant's guide as the agent drawer does, from whichever page is open. */
async function answerGuide(ctx: Ctx, form: Record<string, string>) {
  const url = new URL("/backoffice/assistant-guide", ORIGIN);
  const request = new Request(url, {
    method: "POST",
    headers: { cookie: ctx.vars.cookie, origin: ORIGIN },
    body: new URLSearchParams(form),
  });
  const result = await behindBackofficeLayout(guideAction)({
    request,
    url,
    pattern: "/backoffice/assistant-guide",
    params: {},
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  });
  await ctx.drain();
  return result;
}

/** Answers onboarding's questions as its page does, on their own and with no jurisdiction. */
async function answerOnboardingQuestions(ctx: Ctx) {
  const automations = ctx.runtime.objects.automations.singleton().commands;
  await automations.startUserOnboarding({ userId: ctx.vars.userId });
  await ctx.drain();
  await automations.answerUserOnboarding({
    userId: ctx.vars.userId,
    answer: { question: "usage", answer: { usage: "personal" } },
  });
  await ctx.drain();
  await automations.answerUserOnboarding({
    userId: ctx.vars.userId,
    answer: { question: "jurisdiction", answer: { jurisdiction: null } },
  });
  await ctx.drain();
}

/** What onboarding asks now, or null once it asks nothing, and whether it finished. */
async function onboarding(ctx: Ctx) {
  const state = await ctx.runtime.objects.automations
    .singleton()
    .commands.startUserOnboarding({ userId: ctx.vars.userId });
  const me = await ctx.runtime.objects.auth
    .singleton()
    .commands.getBackofficeMe({ userId: ctx.vars.userId, activeOrganizationId: null });
  assert(me);
  return {
    asks: state.status === "asking" ? state.prompt.question : null,
    finished: me.user.onboardedAt !== null,
  };
}

/** What the person asked their own assistant. */
async function userMessages(ctx: Ctx): Promise<string[]> {
  const scope: BackofficeContextScope = {
    kind: "user",
    userId: ctx.vars.userId,
    jurisdiction: null,
  };
  const response = await ctx.runtime.objects.piManager
    .for(scope)
    .http.fetchAuthorized(new Request(`${ORIGIN}/api/pi-manager/agents/assistant/view`), {
      execution: createBackofficeServiceExecution({
        scope,
        service: { type: "automation", id: "assistant-guide-scenario" },
      }),
    });
  if (response.status === 404) {
    return [];
  }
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

const env = { AUTH_EMAIL_VERIFICATION_ENABLED: "false", BACKOFFICE_APP_ORIGINS: ORIGIN };

test("the assistant finishes onboarding someone new, from an integration to their first workflow", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects,
      name: "Assistant guide",
      env,
      vars: (): Vars => ({ session: "", cookie: "", userId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({
          email: "ada@example.test",
          onboarding: "pending",
          captureSessionCookieAs: "session",
        }),
        then.assert(
          "once Ada answers onboarding's questions, her assistant asks the rest",
          async (ctx) => {
            ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
            await answerOnboardingQuestions(ctx);
            ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
            expect(await onboarding(ctx)).toEqual({ asks: "connect-integration", finished: false });
          },
        ),
        then.assert(
          "the integration she names goes to her real assistant to connect",
          async (ctx) => {
            expect(await answerGuide(ctx, { intent: "connect", integration: " Gmail " })).toEqual({
              error: null,
            });
            expect(await userMessages(ctx)).toEqual(["Help me connect Gmail."]);
            expect(await onboarding(ctx)).toEqual({ asks: "first-workflow", finished: false });
          },
        ),
        then.assert("a page left on the welcome asks her assistant nothing more", async (ctx) => {
          const stale = await answerGuide(ctx, { intent: "connect", integration: "Outlook" });
          expect(stale).toMatchObject({ init: { status: 409 } });
          expect(await userMessages(ctx)).toEqual(["Help me connect Gmail."]);
        }),
        then.assert(
          "once connected, her first workflow goes to it too, which finishes onboarding",
          async (ctx) => {
            expect(await answerGuide(ctx, { intent: "workflow", connection: "Gmail" })).toEqual({
              error: null,
            });
            expect(await userMessages(ctx)).toEqual([
              "Help me connect Gmail.",
              "Help me create my first workflow with Gmail. Ask me what it should do first.",
            ]);
            expect(await onboarding(ctx)).toEqual({ asks: null, finished: true });
          },
        ),
      ],
    }),
  );
});

test("someone new skips their assistant's welcome without asking it anything", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects,
      name: "Skipped assistant guide",
      env,
      vars: (): Vars => ({ session: "", cookie: "", userId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({
          email: "grace@example.test",
          onboarding: "pending",
          captureSessionCookieAs: "session",
        }),
        then.assert("an answer the assistant did not ask for is refused", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
          await answerOnboardingQuestions(ctx);
          ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
          const refused = await answerGuide(ctx, { intent: "connect", integration: "" });
          expect(refused).toMatchObject({ data: { error: "Answer the assistant's question." } });
        }),
        then.assert(
          "Grace skips, which finishes onboarding, and her assistant was asked nothing",
          async (ctx) => {
            expect(await answerGuide(ctx, { intent: "skip" })).toEqual({ error: null });
            expect(await onboarding(ctx)).toEqual({ asks: null, finished: true });
            expect(await userMessages(ctx)).toEqual([]);
          },
        ),
      ],
    }),
  );
});
