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

async function guideStage(ctx: Ctx) {
  const me = await ctx.runtime.objects.auth
    .singleton()
    .commands.getBackofficeMe({ userId: ctx.vars.userId, activeOrganizationId: null });
  assert(me);
  return me.user.assistantGuide.stage;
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

test("the assistant guides someone new from connecting a tool to their first workflow", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects,
      name: "Assistant guide",
      env,
      vars: (): Vars => ({ session: "", cookie: "", userId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({
          email: "ada@example.test",
          onboarding: "guided",
          captureSessionCookieAs: "session",
        }),
        then.assert("onboarding leaves Ada to her assistant's welcome", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
          ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
          assert.equal(await guideStage(ctx), "welcome");
        }),
        then.assert("the tool she names goes to her real assistant to connect", async (ctx) => {
          expect(await answerGuide(ctx, { intent: "connect", tool: " Gmail " })).toEqual({
            error: null,
          });
          expect(await userMessages(ctx)).toEqual(["Help me connect Gmail."]);
          assert.equal(await guideStage(ctx), "connecting");
        }),
        then.assert(
          "once connected, what her first workflow should do goes to it too, naming the connection",
          async (ctx) => {
            expect(
              await answerGuide(ctx, {
                intent: "workflow",
                description: "Save invoices that arrive and ask me to approve them",
                connectionId: "connector#gmail",
                connectionName: "Gmail",
              }),
            ).toEqual({ error: null });
            const messages = await userMessages(ctx);
            expect(messages).toHaveLength(2);
            expect(messages[1]).toMatch(
              /^I just connected Gmail \(connection connector#gmail\)\. Build my first workflow with it: Save invoices that arrive and ask me to approve them\n/u,
            );
            assert.equal(await guideStage(ctx), "finished");
          },
        ),
        then.assert("a finished guide stays finished", async (ctx) => {
          await answerGuide(ctx, { intent: "skip" });
          assert.equal(await guideStage(ctx), "finished");
        }),
      ],
    }),
  );
});

test("someone new skips the assistant's guide without asking it anything", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects,
      name: "Skipped assistant guide",
      env,
      vars: (): Vars => ({ session: "", cookie: "", userId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({
          email: "pending@example.test",
          onboarding: "pending",
          captureSessionCookieAs: "session",
        }),
        then.assert("someone who signs up starts at the welcome, onboarding first", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
          assert.equal(await guideStage(ctx), "welcome");
        }),
        when.auth.signUp({
          email: "grace@example.test",
          onboarding: "guided",
          captureSessionCookieAs: "session",
        }),
        then.assert("Grace skips, and her assistant was asked nothing", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
          ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
          expect(await answerGuide(ctx, { intent: "skip" })).toEqual({ error: null });
          assert.equal(await guideStage(ctx), "finished");
          expect(await userMessages(ctx)).toEqual([]);
        }),
        then.assert("an answer the guide did not ask for is refused", async (ctx) => {
          const refused = await answerGuide(ctx, { intent: "connect", tool: "" });
          expect(refused).toMatchObject({ data: { error: "Answer the assistant's question." } });
        }),
      ],
    }),
  );
});
