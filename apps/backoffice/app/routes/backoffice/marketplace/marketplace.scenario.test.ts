import { assert, describe, expect, test } from "vitest";

import {
  type MarketplaceCategory,
  type MarketplaceOwner,
  marketplaceSiteCatalogSchema,
  marketplaceSiteListingRefsSchema,
  marketplaceSiteListingSchema,
} from "@leyway/api/v0/marketplace";
import { z } from "zod";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  publishBundledMarketplaceReleases,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { marketplaceListingId } from "@/fragno/marketplace/owner";
import { behindBackofficeLayout } from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../workers/app-installations-object";
import { AppsObject } from "../../../../workers/apps-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { BillingObject } from "../../../../workers/billing-object";
import { CodemodeObject } from "../../../../workers/codemode-object";
import { MarketplaceObject } from "../../../../workers/marketplace-object";
import { McpObject } from "../../../../workers/mcp-object";
import { OtpObject } from "../../../../workers/otp-object";
import { ResendObject } from "../../../../workers/resend-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";
import { loader as siteCatalogLoader } from "../../api/site-marketplace";
import { loader as siteListingLoader } from "../../api/site-marketplace-listing";
import { loader as siteListingRefsLoader } from "../../api/site-marketplace-listing-refs";
import { buildBackofficeLoginPath } from "../auth-navigation";
import { loader as catalogLoaderRaw } from "./browse";
import { loader as detailLoader } from "./detail";
import { loader as marketplaceIndexLoader } from "./index";
import { loader as manageLoaderRaw, action as manageActionRaw } from "./manage";
import { loadMarketplacePackageFile as packageFileLoader } from "./package-file.server";
import { loader as scopeLayoutLoaderRaw } from "./scope-layout";

const loadMarketplacePackageFile = behindBackofficeLayout(packageFileLoader);
const catalogLoader = behindBackofficeLayout(catalogLoaderRaw);
const catalogListingLoader = behindBackofficeLayout(detailLoader);
const backofficeMarketplaceLoader = behindBackofficeLayout(marketplaceIndexLoader);
const manageLoader = behindBackofficeLayout(manageLoaderRaw);
const manageAction = behindBackofficeLayout(manageActionRaw);
const scopeLayoutLoader = behindBackofficeLayout(scopeLayoutLoaderRaw);

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  MARKETPLACE: (input) => new MarketplaceObject(input),
  OTP: (input) => new OtpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

/** Installing a package runs its install workflow, which syncs the package's agents. */
const installingObjects = {
  ...scenarioObjects,
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  MCP: (input) => new McpObject(input),
  PI_MANAGER: allLocalObjects.PI_MANAGER,
  RESEND: (input) => new ResendObject(input),
} satisfies LocalBackofficeObjects;

const ORG_ID = "org-1";

function entry(input: {
  slug: string;
  name: string;
  summary: string;
  category: MarketplaceCategory;
  tags: string[];
}) {
  return {
    owner: { scope: { kind: "org", orgId: ORG_ID } as const, publisherName: "Ada Labs" },
    slug: input.slug,
    version: "1.0.0",
    metadata: {
      name: input.name,
      summary: input.summary,
      description: `${input.summary} Installs a workflow and its supporting skill.`,
      category: input.category,
      tags: input.tags,
    },
  };
}

const INVOICE_DIGEST = entry({
  slug: "invoice-digest",
  name: "Invoice digest",
  summary: "Summarizes open invoices every morning.",
  category: "reporting",
  tags: ["finance"],
});
const TELEGRAM_ALERTS = entry({
  slug: "telegram-alerts",
  name: "Telegram alerts",
  summary: "Forwards urgent incidents to a Telegram channel.",
  category: "communication",
  tags: ["incidents"],
});
const PAYROLL_SYNC = entry({
  slug: "payroll-sync",
  name: "Payroll sync",
  summary: "Reconciles payroll exports with the ledger.",
  category: "operations",
  tags: ["finance"],
});
const listingIdOf = (value: { owner: MarketplaceOwner; slug: string }) =>
  marketplaceListingId({ ownerScope: value.owner.scope, slug: value.slug });

function routeContext(ctx: BackofficeScenarioContext, request: Request) {
  return createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
}

/** The public Marketplace as Leyway's site reads it. */
async function browse(ctx: BackofficeScenarioContext, search: string) {
  const url = new URL(`https://backoffice.test/api/site/marketplace${search}`);
  const request = new Request(url);
  const response = await siteCatalogLoader({
    request,
    url,
    pattern: "/api/site/marketplace",
    params: {},
    context: routeContext(ctx, request),
  });
  return marketplaceSiteCatalogSchema.parse(await response.json());
}

/** A public listing as Leyway's site reads it. */
async function viewListing(ctx: BackofficeScenarioContext, listingRef: string) {
  const url = new URL(`https://backoffice.test/api/site/marketplace/${listingRef}`);
  const request = new Request(url);
  const response = await siteListingLoader({
    request,
    url,
    pattern: "/api/site/marketplace/:publisher/:packageSlug",
    params: {
      publisher: listingRef.split("/")[0],
      packageSlug: listingRef.split("/").slice(1).join("/"),
    },
    context: routeContext(ctx, request),
  });
  return marketplaceSiteListingSchema.parse(await response.json());
}

/** Every public listing's ref, as Leyway's site lists them in its sitemap. */
async function listingRefs(ctx: BackofficeScenarioContext) {
  const url = new URL("https://backoffice.test/api/site/marketplace/listing-refs");
  const request = new Request(url);
  const response = await siteListingRefsLoader({
    request,
    url,
    pattern: "/api/site/marketplace/listing-refs",
    params: {},
    context: routeContext(ctx, request),
  });
  return marketplaceSiteListingRefsSchema.parse(await response.json()).listingRefs;
}

/** Where the site's listing pages hand installing to Backoffice. */
function installEntryPath(listingRef: string): string {
  return `/backoffice/marketplace?${new URLSearchParams({ listing: listingRef })}`;
}

async function openInstallEntry(
  ctx: BackofficeScenarioContext,
  listingRef: string,
  cookie: string,
) {
  const url = new URL(installEntryPath(listingRef), "https://backoffice.test");
  const request = new Request(url, { headers: cookie ? { cookie } : {} });
  // The Backoffice layout throws its sign-in redirect; the route returns its own redirects.
  const response = await backofficeMarketplaceLoader({
    request,
    url,
    pattern: "/backoffice/marketplace",
    params: {},
    context: routeContext(ctx, request),
  }).catch((error: unknown) => error);
  assert(response instanceof Response);
  return response;
}

const ORG_SCOPE = { scopeKind: "org", scopeId: "ada-labs" } as const;
const SYSTEM_SCOPE = { scopeKind: "system", scopeId: "system" } as const;
type CatalogScope = typeof ORG_SCOPE | typeof SYSTEM_SCOPE;

function catalogRequest<TParams extends Record<string, string>>(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  path: string,
  params: TParams,
  cookie: string,
) {
  const url = new URL(
    `/backoffice/marketplace/${scope.scopeKind}/${scope.scopeId}${path}`,
    "https://backoffice.test",
  );
  const request = new Request(url, { headers: { cookie } });
  return {
    request,
    url,
    pattern: "/backoffice/marketplace/:scopeKind/:scopeId",
    params: { ...scope, ...params },
    context: routeContext(ctx, request),
  };
}

async function marketplaceWorkspace(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  cookie: string,
) {
  const data = await scopeLayoutLoader(catalogRequest(ctx, scope, "/marketplace", {}, cookie));
  assert(!(data instanceof Response));
  return data.selectedScope;
}

async function viewCatalogListing(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  listingRef: string,
  cookie: string,
) {
  const data = await catalogListingLoader(
    catalogRequest(
      ctx,
      scope,
      `/marketplace/${listingRef}`,
      {
        catalog: "marketplace",
        publisher: listingRef.split("/")[0],
        packageSlug: listingRef.split("/").slice(1).join("/"),
      },
      cookie,
    ),
  );
  assert(!(data instanceof Response));
  return data;
}

async function browseCatalog(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  catalog: "marketplace" | "organization",
  cookie: string,
) {
  const data = await catalogLoader(catalogRequest(ctx, scope, `/${catalog}`, { catalog }, cookie));
  assert(!(data instanceof Response));
  return data.listings.map(({ name, featured }) => `${name}${featured ? " (featured)" : ""}`);
}

/** The workspace's own listings that a catalog files under My listings, with their status. */
async function ownedInCatalog(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  catalog: "marketplace" | "organization",
  cookie: string,
) {
  const data = await catalogLoader(catalogRequest(ctx, scope, `/${catalog}`, { catalog }, cookie));
  assert(!(data instanceof Response));
  return data.ownedListings.map(({ name, status }) => `${name} (${status})`).sort();
}

/** The listings a catalog files under Installed. */
async function installedInCatalog(
  ctx: BackofficeScenarioContext,
  scope: CatalogScope,
  catalog: "marketplace" | "organization",
  cookie: string,
) {
  const data = await catalogLoader(catalogRequest(ctx, scope, `/${catalog}`, { catalog }, cookie));
  assert(!(data instanceof Response));
  const installed = new Set(data.installedListingIds);
  return data.listings.filter(({ listingId }) => installed.has(listingId)).map(({ name }) => name);
}

async function sessionUser(ctx: BackofficeScenarioContext) {
  const sessionCookie = ctx.vars.session;
  assert(typeof sessionCookie === "string");
  const session = await ctx.runtime.objects.auth.singleton().http.fetch(
    new Request("https://backoffice.test/api/auth/get-session", {
      headers: { cookie: sessionCookie },
    }),
  );
  return z
    .object({ user: z.object({ id: z.string(), email: z.string() }) })
    .parse(await session.json()).user;
}

/** Signs the captured session in as a member with the organization active. */
async function memberCookie(ctx: BackofficeScenarioContext): Promise<string> {
  const auth = ctx.runtime.objects.auth.singleton();
  const sessionCookie = ctx.vars.session;
  assert(typeof sessionCookie === "string");
  const userId = (await sessionUser(ctx)).id;
  await auth.commands.applyScenarioFixture({
    members: [{ organizationId: ORG_ID, userId, roles: ["member"] }],
  });
  const exchange = await auth.http.fetch(
    new Request("https://backoffice.test/api/auth/backoffice-token", {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        origin: "https://backoffice.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({ selection: "required", organizationId: ORG_ID }),
    }),
  );
  assert(exchange.ok, await exchange.clone().text());
  return exchange.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

const CURATION = { startsAt: null, until: null, priority: 0, featuredBy: "system" } as const;

describe("Marketplace browsing scenarios", () => {
  test("scoped package links keep publisher identity through install handoff, management, and downloads", async () => {
    const external = {
      ...INVOICE_DIGEST,
      owner: {
        scope: { kind: "org" as const, orgId: "engineering/platform" },
        publisherName: "Other Labs",
      },
    };
    await runBackofficeScenario(
      defineBackofficeScenario<{ cookie: string }>({
        objects: scenarioObjects,
        name: "Publisher URLs are independent of the selected workspace",
        vars: () => ({ cookie: "" }),
        setup: ({ given }) => [
          given.organization.exists({ id: ORG_ID, slug: "ada-labs", name: "Ada Labs" }),
          given.organization.exists({
            id: "engineering/platform",
            slug: "other-labs",
            name: "Other Labs",
          }),
          given.marketplace.entries([INVOICE_DIGEST, external]),
        ],
        steps: ({ when, then }) => [
          then.assert(
            "public search links resolve distinct publishers with the same package slug",
            async (ctx) => {
              const page = await browse(ctx, "?q=invoice");
              expect(page.listingRefs).toEqual({
                [listingIdOf(INVOICE_DIGEST)]: "@ada-labs/invoice-digest",
                [listingIdOf(external)]: "@other-labs/invoice-digest",
              });
              expect((await viewListing(ctx, "@other-labs/invoice-digest")).listing.listingId).toBe(
                listingIdOf(external),
              );
              for (const ref of [
                "@missing/invoice-digest",
                "@ada-labs/missing-package",
                "@ada-labs/invalid/slug",
              ]) {
                await expect(viewListing(ctx, ref)).rejects.toMatchObject({ status: 404 });
              }
            },
          ),
          when.auth.signUp({ email: "publisher@example.test", captureSessionCookieAs: "session" }),
          then.assert(
            "a third-party package opens in the member's workspace without changing publishers",
            async (ctx) => {
              ctx.vars.cookie = await memberCookie(ctx);
              const response = await openInstallEntry(
                ctx,
                "@other-labs/invoice-digest",
                ctx.vars.cookie,
              );
              assert(
                response.headers.get("location") ===
                  "/backoffice/marketplace/org/ada-labs/marketplace/@other-labs/invoice-digest",
              );
              const detail = await viewCatalogListing(
                ctx,
                ORG_SCOPE,
                "@other-labs/invoice-digest",
                ctx.vars.cookie,
              );
              expect(detail.listing.listingId).toBe(listingIdOf(external));
              expect(detail.manageOrganizationSlug).toBeNull();
            },
          ),
          then.assert(
            "management reads and updates the workspace's own listing, not a submitted organization override",
            async (ctx) => {
              const url = new URL(
                "https://backoffice.test/backoffice/marketplace/org/ada-labs/marketplace/@ada-labs/invoice-digest/manage",
              );
              const request = new Request(url, { headers: { cookie: ctx.vars.cookie } });
              const args = {
                url,
                request,
                context: routeContext(ctx, request),
                pattern:
                  "/backoffice/marketplace/:scopeKind/:scopeId/:catalog/:publisher/:packageSlug/manage",
                params: {
                  ...ORG_SCOPE,
                  catalog: "marketplace",
                  publisher: "@ada-labs",
                  packageSlug: "invoice-digest",
                },
              };
              const detail = await manageLoader(args);
              assert(!(detail instanceof Response));
              expect(detail.listing.listingId).toBe(listingIdOf(INVOICE_DIGEST));
              const form = new FormData();
              form.set("intent", "update");
              form.set("organizationSlug", "other-labs");
              for (const [key, value] of Object.entries(INVOICE_DIGEST.metadata)) {
                form.set(key, Array.isArray(value) ? value.join(",") : value);
              }
              form.set("summary", "Updated through the scoped package management URL.");
              const post = new Request(url, {
                method: "POST",
                headers: { cookie: ctx.vars.cookie },
                body: form,
              });
              const result = await manageAction({
                ...args,
                request: post,
                context: routeContext(ctx, post),
              });
              assert(result instanceof Response);
              assert(
                result.headers.get("location") ===
                  "/backoffice/marketplace/org/ada-labs/marketplace/@ada-labs/invoice-digest/manage?updated=1",
              );
              assert(
                (await viewListing(ctx, "@ada-labs/invoice-digest")).listing.summary ===
                  "Updated through the scoped package management URL.",
              );
              expect((await viewListing(ctx, "@other-labs/invoice-digest")).listing.summary).toBe(
                INVOICE_DIGEST.metadata.summary,
              );
              await expect(
                manageLoader({ ...args, params: { ...args.params, publisher: "@other-labs" } }),
              ).rejects.toMatchObject({ status: 404 });
            },
          ),
          then.assert(
            "package URLs download the selected publisher's bytes and still require sign-in",
            async (ctx) => {
              for (const [publisher, listingId, content] of [
                ["@ada-labs", listingIdOf(INVOICE_DIGEST), "Ada's package"],
                ["@other-labs", listingIdOf(external), "Other Labs' package"],
              ]) {
                const manifest = await ctx.runtime.objects.marketplace
                  .singleton()
                  .commands.getListingStorage({ listingId });
                assert(manifest);
                const uploadPackageFile = async (fileKey: string, text: string) => {
                  const form = new FormData();
                  form.set("fileKey", fileKey);
                  form.set("file", new File([text], "README.md", { type: "text/markdown" }));
                  const uploaded = await ctx.runtime.objects.upload
                    .forName(manifest.uploadName)
                    .http.fetch(
                      new Request("https://backoffice.test/api/upload/files", {
                        method: "POST",
                        body: form,
                      }),
                    );
                  assert(uploaded.ok, await uploaded.clone().text());
                };
                const overviewPath = async () => {
                  const { packageFiles } = await viewCatalogListing(
                    ctx,
                    ORG_SCOPE,
                    `${publisher}/invoice-digest`,
                    ctx.vars.cookie,
                  );
                  assert(packageFiles.state === "ready");
                  return packageFiles.overviewPath;
                };
                assert((await overviewPath()) === null);
                await uploadPackageFile("1.0.0/README.md", content);
                // Without a listing README, the selected release's README is the overview.
                assert((await overviewPath()) === "/package/1.0.0/README.md");
                const args = catalogRequest(
                  ctx,
                  ORG_SCOPE,
                  `/marketplace/${publisher}/invoice-digest/package-file?packagePath=/package/1.0.0/README.md`,
                  { catalog: "marketplace", publisher, packageSlug: "invoice-digest" },
                  ctx.vars.cookie,
                );
                const response = await loadMarketplacePackageFile(args);
                assert(response.status === 200);
                expect(await response.text()).toBe(content);
                const anonymous = new Request(args.url);
                await expect(
                  loadMarketplacePackageFile({
                    ...args,
                    request: anonymous,
                    context: routeContext(ctx, anonymous),
                  }),
                ).rejects.toMatchObject({ status: 302 });
                await uploadPackageFile("README.md", `${content} listing`);
                assert((await overviewPath()) === "/package/README.md");
              }
            },
          ),
        ],
      }),
    );
  });
  test("the catalog marks the packages the workspace installed", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario<{ cookie: string }>({
        objects: installingObjects,
        name: "Installed packages are marked in the catalog",
        vars: () => ({ cookie: "" }),
        setup: ({ given }) => [
          given.organization.exists({ id: ORG_ID, slug: "ada-labs", name: "Ada Labs" }),
        ],
        steps: ({ when, then }) => [
          when.auth.signUp({ email: "member@example.test", captureSessionCookieAs: "session" }),
          then.assert("the member signs in with the organization active", async (ctx) => {
            ctx.vars.cookie = await memberCookie(ctx);
          }),
          then.assert("another package is published, but not installed", (ctx) =>
            publishBundledMarketplaceReleases(ctx, [{ slug: "slack-setup", version: "1.2.1" }]),
          ),
          when.marketplace.install({
            targetScope: { kind: "org", orgId: ORG_ID, jurisdiction: null },
            slug: "telegram-channel",
            version: "3.1.0",
            installationRoot: "/workspace",
          }),
          then.assert("only the installed package is marked installed", async (ctx) => {
            expect(
              await installedInCatalog(ctx, ORG_SCOPE, "marketplace", ctx.vars.cookie),
            ).toEqual(["Telegram Channel"]);
          }),
          then.assert(
            "the installed package's page names the release and folder it is installed in",
            async (ctx) => {
              const catalog = await catalogLoader(
                catalogRequest(
                  ctx,
                  ORG_SCOPE,
                  "/marketplace",
                  { catalog: "marketplace" },
                  ctx.vars.cookie,
                ),
              );
              assert(!(catalog instanceof Response));
              const installedOf = async (name: string) => {
                const listing = catalog.listings.find((candidate) => candidate.name === name);
                assert(listing);
                const detail = await viewCatalogListing(
                  ctx,
                  ORG_SCOPE,
                  catalog.listingRefs[listing.listingId],
                  ctx.vars.cookie,
                );
                return detail.installed;
              };
              expect(await installedOf("Telegram Channel")).toEqual({
                version: "3.1.0",
                installationRoot: "/workspace",
              });
              expect(await installedOf("Slack setup")).toBeNull();
            },
          ),
        ],
      }),
    );
    // Installing runs the package's install workflow.
  }, 30_000);
  test("visitors browse featured public listings, search everything public, and hand installs to Backoffice", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario<{ cookie: string }>({
        objects: scenarioObjects,
        name: "The public Marketplace shows curated public listing metadata without signing in",
        vars: () => ({ cookie: "" }),
        setup: ({ given }) => [
          given.organization.exists({ id: ORG_ID, slug: "ada-labs", name: "Ada Labs" }),
          given.marketplace.entries([INVOICE_DIGEST, TELEGRAM_ALERTS]),
        ],
        steps: ({ when, then }) => [
          then.assert("the organization publishes a members-only package", async (ctx) => {
            const result = await ctx.runtime.objects.marketplace
              .for({ kind: "org", orgId: ORG_ID, jurisdiction: null })
              .commands.insertStaticEntries({ entries: [PAYROLL_SYNC] });
            assert(result.ok);
          }),
          then.assert("each Marketplace features one of its listings", async (ctx) => {
            const publicFeature = await ctx.runtime.objects.marketplace
              .singleton()
              .commands.featureListing({
                ...CURATION,
                listingId: listingIdOf(INVOICE_DIGEST),
                note: "Staff pick",
              });
            assert(publicFeature.ok);
            const organizationFeature = await ctx.runtime.objects.marketplace
              .for({ kind: "org", orgId: ORG_ID, jurisdiction: null })
              .commands.featureListing({
                ...CURATION,
                listingId: listingIdOf(PAYROLL_SYNC),
                note: null,
              });
            assert(organizationFeature.ok);
          }),
          then.assert("visitors see only featured public listings", async (ctx) => {
            const page = await browse(ctx, "");
            assert(page.kind === "featured");
            expect(page.listings).toMatchObject([
              { listing: { name: "Invoice digest", featured: true }, note: "Staff pick" },
            ]);
          }),
          then.assert("search matches every public listing, featured or not", async (ctx) => {
            const byTag = await browse(ctx, "?q=finance");
            assert(byTag.kind === "search");
            expect(byTag.listings).toMatchObject([{ name: "Invoice digest", featured: true }]);
            const byTerms = await browse(ctx, "?q=ada+telegram");
            assert(byTerms.kind === "search");
            expect(byTerms.listings).toMatchObject([{ name: "Telegram alerts", featured: false }]);
            const members = await browse(ctx, "?q=payroll");
            expect(members).toMatchObject({ query: "payroll", listings: [], hasNextPage: false });
            await expect(browse(ctx, `?q=${"x".repeat(241)}`)).rejects.toMatchObject({
              status: 400,
            });
          }),
          then.assert("public listing pages refuse members-only listings", async (ctx) => {
            const detail = await viewListing(ctx, "@ada-labs/invoice-digest");
            expect(detail).toMatchObject({
              listing: {
                name: "Invoice digest",
                publisherName: "Ada Labs",
                latestVersion: "1.0.0",
              },
              versions: [{ version: "1.0.0" }],
            });
            await expect(viewListing(ctx, "@ada-labs/payroll-sync")).rejects.toMatchObject({
              status: 404,
            });
          }),
          then.assert(
            "the sitemap lists every public listing and no members-only one",
            async (ctx) => {
              expect((await listingRefs(ctx)).sort()).toEqual([
                "@ada-labs/invoice-digest",
                "@ada-labs/telegram-alerts",
              ]);
            },
          ),
          then.assert("installing sends anonymous visitors through sign-in", async (ctx) => {
            const listingRef = "@ada-labs/invoice-digest";
            const response = await openInstallEntry(ctx, listingRef, "");
            assert(response.status === 302);
            expect(response.headers.get("location")).toBe(
              buildBackofficeLoginPath(installEntryPath(listingRef)),
            );
          }),
          when.auth.signUp({
            email: "member@example.test",
            captureSessionCookieAs: "session",
          }),
          then.assert("the member signs in with the organization active", async (ctx) => {
            ctx.vars.cookie = await memberCookie(ctx);
          }),
          then.assert(
            "signed-in members land on the listing in their active organization",
            async (ctx) => {
              const response = await openInstallEntry(
                ctx,
                "@ada-labs/invoice-digest",
                ctx.vars.cookie,
              );
              assert(
                response.headers.get("location") ===
                  "/backoffice/marketplace/org/ada-labs/marketplace/@ada-labs/invoice-digest",
              );
            },
          ),
          then.assert("each catalog lists every listing, marking featured ones", async (ctx) => {
            const { cookie } = ctx.vars;
            expect((await browseCatalog(ctx, ORG_SCOPE, "marketplace", cookie)).sort()).toEqual([
              "Invoice digest (featured)",
              "Telegram alerts",
            ]);
            expect(await browseCatalog(ctx, ORG_SCOPE, "organization", cookie)).toEqual([
              "Payroll sync (featured)",
            ]);
          }),
          then.assert(
            "each catalog files the workspace's own listings, in that catalog only, under My listings",
            async (ctx) => {
              const { cookie } = ctx.vars;
              expect(await ownedInCatalog(ctx, ORG_SCOPE, "marketplace", cookie)).toEqual([
                "Invoice digest (published)",
                "Telegram alerts (published)",
              ]);
              expect(await ownedInCatalog(ctx, ORG_SCOPE, "organization", cookie)).toEqual([
                "Payroll sync (published)",
              ]);
            },
          ),
          then.assert("System scope is hidden from organization members", async (ctx) => {
            await expect(
              browseCatalog(ctx, SYSTEM_SCOPE, "marketplace", ctx.vars.cookie),
            ).rejects.toMatchObject({ status: 404 });
            await expect(
              marketplaceWorkspace(ctx, SYSTEM_SCOPE, ctx.vars.cookie),
            ).rejects.toMatchObject({ status: 404 });
          }),
          then.assert(
            "System administrators browse the public Marketplace they curate in System scope",
            async (ctx) => {
              const user = await sessionUser(ctx);
              await ctx.runtime.objects.auth.singleton().commands.applyScenarioFixture({
                users: [{ id: user.id, email: user.email, role: "admin", status: "active" }],
              });
              // The access token carries the role, so the new administrator signs in again.
              const cookie = await memberCookie(ctx);
              expect(await marketplaceWorkspace(ctx, SYSTEM_SCOPE, cookie)).toEqual({
                kind: "system",
                label: "System",
              });
              expect(
                (await browseCatalog(ctx, SYSTEM_SCOPE, "marketplace", cookie)).sort(),
              ).toEqual(["Invoice digest (featured)", "Telegram alerts"]);
              await expect(
                browseCatalog(ctx, SYSTEM_SCOPE, "organization", cookie),
              ).rejects.toMatchObject({ status: 404 });
              const detail = await viewCatalogListing(
                ctx,
                SYSTEM_SCOPE,
                "@ada-labs/telegram-alerts",
                cookie,
              );
              expect(detail).toMatchObject({
                listing: { name: "Telegram alerts", featured: false },
                installationCollectionSource: null,
                installationReference: null,
                installationUnavailableMessage: expect.stringContaining(
                  "Packages don't install into System",
                ),
              });
            },
          ),
        ],
      }),
    );
  });
});
