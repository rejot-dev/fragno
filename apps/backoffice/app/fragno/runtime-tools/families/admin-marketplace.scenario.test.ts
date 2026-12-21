import { assert, describe, expect, test } from "vitest";

import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME } from "@/fragno/automation/marketplace-package-publish-workflow";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
} from "@/fragno/automation/scenario";
import { createRouteBackedAutomationWorkflowRuntime } from "@/fragno/automation/workflow-route-runtime";
import { captureBundledMarketplaceRelease } from "@/fragno/marketplace/bundled-release";
import { marketplaceStaticPublicationResultSchema } from "@/fragno/marketplace/contracts";
import { marketplaceListingId } from "@/fragno/marketplace/owner";
import { marketplaceReleasePackageFiles } from "@/fragno/marketplace/release-snapshot";
import { listStaticMarketplaceEntries } from "@/fragno/marketplace/static-entries";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import { executeBackofficeRuntimeTool } from "@/fragno/runtime-tools/runtime-tools";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";

import { ApiObject } from "../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../workers/app-installations-object";
import { AppsObject } from "../../../../workers/apps-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { BillingObject } from "../../../../workers/billing-object";
import { CodemodeObject } from "../../../../workers/codemode-object";
import { MarketplaceObject } from "../../../../workers/marketplace-object";
import { McpObject } from "../../../../workers/mcp-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";
import { adminMarketplacePublicationToolFamily } from "./admin-marketplace";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  MARKETPLACE: (input) => new MarketplaceObject(input),
  MCP: (input) => new McpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

describe("static Marketplace publication scenarios", () => {
  test("publishes bundled marketplace entries in System without an organization", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "System owns bundled marketplace publication",
        files: backofficeFiles.staticOnly(),
        setup: ({ given }) => [
          given.auth.user({ id: "admin-1", email: "admin@example.com", role: "admin" }),
        ],
        steps: ({ when, then }) => [
          when.codemode.run({
            scope: { kind: "system" },
            code: "async () => await admin.marketplacePushStatic({})",
            assertToolCalls: ["admin.marketplace.push-static"],
          }),
          then.assert("publication completes in singleton Automations storage", async (ctx) => {
            const entries = listStaticMarketplaceEntries();
            assert(entries.length > 0);
            for (const entry of entries) {
              const listingId = marketplaceListingId({
                ownerScope: entry.owner.scope,
                slug: entry.slug,
              });
              await expect(
                ctx.runtime.objects.marketplace
                  .singleton()
                  .commands.getListingStorage({ listingId }),
              ).resolves.toMatchObject({
                listingStatus: "published",
                versions: expect.arrayContaining([entry.version]),
              });
            }
            // A bundled release's pictures are captured as bytes: capture rejects an image that
            // is not the image its extension names, as one read as text would be.
            expect(
              (
                await ctx.runtime.objects.marketplace
                  .singleton()
                  .commands.getPublishedListing({ listingId: "system#google-meet-appointments" })
              )?.listing.media,
            ).toMatchObject({
              icon: ".marketplace/icon.png",
              screenshots: [{ path: ".marketplace/screenshots/booking-page.png" }, {}],
            });
            const context = createRouteBackedRuntimeContext({
              emitter: { kind: "caller" },
              runtime: ctx.runtime.services,
              kernel: new BackofficeKernel(ctx.runtime.services),
              execution: createBackofficeUserExecution({
                scope: { kind: "system" },
                userId: "admin-1",
              }),
            });
            assert(context.stateBackend);
            const { bash } = await createInteractiveBashHost({
              context: { ...context, stateBackend: context.stateBackend },
            });
            // A listing published before its manifest's publisher changed.
            const renamed = entries[0];
            const renamedListingId = marketplaceListingId({
              ownerScope: renamed.owner.scope,
              slug: renamed.slug,
            });
            const marketplace = ctx.runtime.objects.marketplace.singleton().commands;
            const outdated = await marketplace.updateListing({
              listingId: renamedListingId,
              owner: { ...renamed.owner, publisherName: "Fragno" },
              metadata: { ...renamed.metadata, summary: "An outdated summary." },
            });
            assert(outdated.ok);
            const result = await bash.exec("admin.marketplace.push-static --format json");
            assert(result.exitCode === 0, result.stderr);
            expect(
              (await marketplace.getPublishedListing({ listingId: renamedListingId }))?.listing,
            ).toMatchObject({ publisherName: "Leyway", summary: renamed.metadata.summary });
            const repeated = marketplaceStaticPublicationResultSchema.parse(
              JSON.parse(result.stdout),
            );
            expect(repeated.publications).toHaveLength(entries.length);
            assert(repeated.publications.every((publication) => publication.state === "published"));

            const workflow = createRouteBackedAutomationWorkflowRuntime({
              object: ctx.runtime.objects.automations.singleton(),
              execution: createBackofficeSystemExecution({ kind: "system" }),
            });
            const instances = await workflow.listInternalInstances({
              workflowName: MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME,
              pageSize: 100,
            });
            expect(instances.instances).toHaveLength(entries.length);
            assert(instances.instances.every((instance) => instance.details.status === "complete"));
            await expect(
              ctx.runtime.objects.auth.singleton().commands.getAllOrganizations(),
            ).resolves.toEqual([]);
          }),
        ],
      }),
    );
  });

  test("rejects publication in organization, project, and user contexts at every entry point", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario<{ projectId: string }>({
        objects: scenarioObjects,
        name: "non-System contexts cannot publish bundled marketplace entries",
        vars: () => ({ projectId: "" }),
        options: { allowErroredWorkflows: true },
        setup: ({ given }) => [
          given.organization.exists({ id: "org-1", name: "Ada Labs", ownerUserId: "owner-1" }),
        ],
        steps: ({ when, then, runner }) => [
          when.project.create({
            owner: { kind: "org", orgId: "org-1", jurisdiction: null },
            name: "Delivery",
            slug: "delivery",
            createdByUserId: "owner-1",
            captureIdAs: "projectId",
          }),
          then.assert("tools and object commands reject non-System publication", async (ctx) => {
            const entry = listStaticMarketplaceEntries().find(
              (entry) => entry.slug === "telegram-test-command" && entry.version === "1.0.0",
            );
            assert(entry);
            const release = await captureBundledMarketplaceRelease(entry);
            const files = marketplaceReleasePackageFiles(release);
            const publisherExecution = createBackofficeSystemExecution({ kind: "system" });
            const scopes: BackofficeContextScope[] = [
              { kind: "org", orgId: "org-1", jurisdiction: null },
              {
                kind: "project",
                owner: { kind: "org", orgId: "org-1", jurisdiction: null },
                projectId: ctx.vars.projectId,
              },
              { kind: "user", userId: "owner-1", jurisdiction: null },
            ];
            for (const scope of scopes) {
              await expect(
                ctx.runCodemode({
                  scope,
                  code: "async () => await context.current.admin.marketplacePushStatic({})",
                }),
              ).rejects.toThrow("TOOL_UNAVAILABLE: admin.marketplacePushStatic");
              const execution = createBackofficeSystemExecution(scope);
              const context = createRouteBackedRuntimeContext({
                emitter: { kind: "caller" },
                runtime: ctx.runtime.services,
                kernel: new BackofficeKernel(ctx.runtime.services),
                execution,
              });
              assert(context.stateBackend);
              const { bash } = await createInteractiveBashHost({
                context: { ...context, stateBackend: context.stateBackend },
              });
              const result = await bash.exec("admin.marketplace.push-static --format json");
              expect(result.exitCode).not.toBe(0);
              expect(result.stderr).toContain("Backoffice command unavailable");
              await expect(
                executeBackofficeRuntimeTool(
                  adminMarketplacePublicationToolFamily.tools[0],
                  {},
                  createBackofficeToolContext(context),
                ),
              ).rejects.toThrow("Static marketplace publication requires System context.");
              await expect(
                ctx.runtime.objects.marketplace
                  .singleton()
                  .commands.publishRelease(
                    { release, dryRun: false, skipAuthorCheck: false, skipVersionCheck: false },
                    { execution, propagationContext: null },
                  ),
              ).rejects.toThrow("System-owned Marketplace releases require System context.");
              const object = ctx.runtime.objects.automations.for(scope);
              await expect(object.commands.requestStaticMarketplacePublications()).rejects.toThrow(
                "Static marketplace publication requires the System Automations object.",
              );
              const workflow = createRouteBackedAutomationWorkflowRuntime({ object, execution });
              await workflow.createInternalInstance({
                workflowName: MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME,
                instanceId: `invalid-publication-${scope.kind}`,
                params: {
                  request: {
                    workflowInstanceId: `invalid-publication-${scope.kind}`,
                    intent: {
                      marketplace: { kind: "system" },
                      release,
                      execution: publisherExecution,
                      skipAuthorCheck: false,
                      skipVersionCheck: true,
                    },
                    expectedVersionRevision: null,
                    expectedFiles: files.map((file) => ({
                      fileKey: `1.0.0/${file.relativePath}`,
                      precondition: { kind: "absent" },
                    })),
                  },
                },
              });
            }
          }),
          runner.drain(),
          then.assert(
            "directly created publication workflows fail before publishing",
            async (ctx) => {
              const scopes: BackofficeContextScope[] = [
                { kind: "org", orgId: "org-1", jurisdiction: null },
                {
                  kind: "project",
                  owner: { kind: "org", orgId: "org-1", jurisdiction: null },
                  projectId: ctx.vars.projectId,
                },
                { kind: "user", userId: "owner-1", jurisdiction: null },
              ];
              for (const scope of scopes) {
                const workflow = createRouteBackedAutomationWorkflowRuntime({
                  object: ctx.runtime.objects.automations.for(scope),
                  execution: createBackofficeSystemExecution(scope),
                });
                const instance = await workflow.getInternalInstance({
                  workflowName: MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME,
                  instanceId: `invalid-publication-${scope.kind}`,
                });
                expect(instance.details).toMatchObject({
                  status: "errored",
                  error: {
                    name: "NonRetryableError",
                    message:
                      "Marketplace publication workflows require the System Automations object.",
                  },
                });
              }
              await expect(
                ctx.runtime.objects.marketplace.singleton().commands.getListingStorage({
                  listingId: "system#telegram-test-command",
                }),
              ).resolves.toBeNull();
            },
          ),
        ],
      }),
    );
  });

  test("System context still requires internal.manage authorization", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "System publication retains maintenance authorization",
        setup: ({ given }) => [given.auth.user({ id: "user-1", email: "user@example.com" })],
        steps: ({ then }) => [
          then.assert("an unprivileged System user cannot publish", async (ctx) => {
            const context = createRouteBackedRuntimeContext({
              emitter: { kind: "caller" },
              runtime: ctx.runtime.services,
              kernel: new BackofficeKernel(ctx.runtime.services),
              execution: createBackofficeUserExecution({
                scope: { kind: "system" },
                userId: "user-1",
              }),
            });
            assert(context.stateBackend);
            const { bash } = await createInteractiveBashHost({
              context: { ...context, stateBackend: context.stateBackend },
            });
            const result = await bash.exec("admin.marketplace.push-static --format json");
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("Required permission: internal.manage.");
            await expect(
              executeBackofficeRuntimeTool(
                adminMarketplacePublicationToolFamily.tools[0],
                {},
                createBackofficeToolContext(context),
              ),
            ).rejects.toThrow("Required permission: internal.manage.");
            await expect(
              ctx.runtime.objects.marketplace.singleton().commands.getListingStorage({
                listingId: "system#telegram-test-command",
              }),
            ).resolves.toBeNull();
          }),
        ],
      }),
    );
  });
});
