import { afterAll, beforeAll, assert, expect, test } from "vitest";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { allBackofficePermissionRequirements } from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createBackofficeAgentContext } from "@/fragno/pi/agent/backoffice-agent-context";
import { piAgentActor } from "@/fragno/pi/agent/pi-agent-actor";
import { createCodemodeTool } from "@/fragno/pi/extensions/backoffice/codemode-tool";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

let server: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeTestServer();
});
afterAll(async () => {
  await server?.close();
});

const acme = { kind: "org", orgId: "acme", jurisdiction: null } as const;
const website = { kind: "project", owner: acme, projectId: "website" } as const;
const brandIntelligence = { kind: "app", owner: acme, appId: "brand-intelligence" } as const;

/**
 * Runs `code` in a turn of the last of `agents`, in `scope`, for `userId`: each agent prompted the
 * next, so they are delegates in that order.
 */
async function asAgent(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
  agents: readonly string[],
  code: string,
) {
  const { actors } = createBackofficeUserExecution({ scope, userId });
  const tool = createCodemodeTool(
    createBackofficeAgentContext({
      config: { agentName: agents.at(-1) ?? "assistant", scope },
      runtime: ctx.runtime.services,
      readActiveTurn: async () => ({
        requestId: null,
        turn: {
          actors: { ...actors, delegation: agents.map((agent) => piAgentActor(scope, agent)) },
          scopeRestriction: null,
          allocation: UNALLOCATED,
          agent: {
            model: { provider: "test", modelId: "test", thinkingLevel: "low" },
            instructions: "",
            permissions: [...allBackofficePermissionRequirements],
            skills: null,
            skillFolders: [],
            disabledSkills: [],
          },
        },
      }),
    }),
    null,
  );
  const { isError, details } = await tool.execute(
    { code },
    { taskId: "feedback", details: async () => {} } as never,
    BACKGROUND_CONTEXT,
  );
  assert(details && typeof details === "object" && !Array.isArray(details));
  assert(!isError, JSON.stringify(details));
}

/** The terminal of `userId`, in `scope`. */
async function terminal(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
) {
  return (
    await createInteractiveBashHost({
      context: createRouteBackedRuntimeContext({
        emitter: { kind: "caller" },
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        execution: createBackofficeUserExecution({ scope, userId }),
      }),
    })
  ).bash;
}

/** The feedback events of one type an administrator lists in System. */
async function listFeedback(ctx: BackofficeScenarioContext, eventType: string) {
  const listed = await (
    await terminal(ctx, "admin-1", { kind: "system" })
  ).exec(`events.list --source feedback --event-type ${eventType} --format json`);
  expect(listed.exitCode, listed.stderr).toBe(0);
  return JSON.parse(listed.stdout).events as unknown[];
}

test("people's feedback and the issues agents run into reach Leyway's System scope", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "feedback",
      objects: allLocalObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [
        given.auth.user({ id: "owner" }),
        given.auth.organization({ id: acme.orgId, slug: "acme", ownerUserId: "owner" }),
        given.auth.user({ id: "member" }),
        given.auth.member({ orgId: acme.orgId, userId: "member", roles: ["member"] }),
        given.auth.user({ id: "admin-1", role: "admin" }),
      ],
      steps: ({ then }) => [
        then.assert(
          "an agent the assistant prompted reports an issue it ran into on its own",
          async (ctx) => {
            await asAgent(
              ctx,
              "member",
              website,
              ["assistant", "researcher"],
              `async () => await feedback.reportIssue({ message: "web.extract returned an empty page for a PDF link; its declaration does not say PDFs are unsupported.", tags: ["tool-error", "web"] })`,
            );
          },
        ),
        then.assert("a person sends feedback from their terminal in an app", async (ctx) => {
          const sent = await (
            await terminal(ctx, "member", brandIntelligence)
          ).exec(
            `feedback.report --message "I want to rerun a failed workflow from the dashboard." --tag feature-request --tag workflows`,
          );
          expect(sent.exitCode, sent.stderr).toBe(0);
          assert(sent.stdout === "Sent to the Leyway team. Thank you!\n");
        }),
        then.assert(
          "an administrator reads both, with who reported them and where",
          async (ctx) => {
            expect(await listFeedback(ctx, "feedback.reported")).toEqual([
              expect.objectContaining({
                payload: {
                  message: "I want to rerun a failed workflow from the dashboard.",
                  tags: ["feature-request", "workflows"],
                  reportedIn: brandIntelligence,
                  organizationId: acme.orgId,
                  reporter: { userId: "member", agentName: null, appId: "brand-intelligence" },
                },
              }),
            ]);
            expect(await listFeedback(ctx, "issue.reported")).toEqual([
              expect.objectContaining({
                payload: {
                  message:
                    "web.extract returned an empty page for a PDF link; its declaration does not say PDFs are unsupported.",
                  tags: ["tool-error", "web"],
                  reportedIn: website,
                  organizationId: acme.orgId,
                  reporter: { userId: "member", agentName: "researcher", appId: null },
                },
              }),
            ]);
          },
        ),
      ],
    }),
  );
});
