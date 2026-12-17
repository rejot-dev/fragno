import { describe, expect, test } from "vitest";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../workers/api-object";
import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { MarketplaceObject } from "../../../workers/marketplace-object";
import { OtpObject } from "../../../workers/otp-object";
import { TelegramObject } from "../../../workers/telegram-object";
import { UploadObject } from "../../../workers/upload-object";
import { loader as sitemapLoader } from "./sitemap";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  MARKETPLACE: (input) => new MarketplaceObject(input),
  OTP: (input) => new OtpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const ORG_ID = "org-1";
const ORIGIN = "https://leyway.test";

const INVOICE_DIGEST = {
  owner: { scope: { kind: "org", orgId: ORG_ID } as const, publisherName: "Ada Labs" },
  slug: "invoice-digest",
  version: "1.0.0",
  metadata: {
    name: "Invoice digest",
    summary: "Summarizes open invoices every morning.",
    description: "Summarizes open invoices every morning. Installs a workflow.",
    category: "reporting" as const,
    tags: ["finance"],
  },
};

async function fetchSitemap(ctx: BackofficeScenarioContext) {
  const url = new URL(`${ORIGIN}/sitemap.xml`);
  const request = new Request(url);
  const response = await sitemapLoader({
    request,
    url,
    pattern: "/sitemap.xml",
    params: {},
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  });
  return await response.text();
}

describe("Sitemap scenarios", () => {
  test("search engines find a newly published listing in every language", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "A published listing joins the sitemap with its other languages",
        vars: () => ({}),
        setup: ({ given }) => [
          given.organization.exists({ id: ORG_ID, slug: "ada-labs", name: "Ada Labs" }),
          given.marketplace.entries([INVOICE_DIGEST]),
        ],
        steps: ({ then }) => [
          then.assert("each language's page names the other as its alternate", async (ctx) => {
            const sitemap = await fetchSitemap(ctx);
            for (const locale of ["en", "nl"]) {
              expect(sitemap).toContain(
                `<url><loc>${ORIGIN}/${locale}/marketplace/@ada-labs/invoice-digest</loc>` +
                  `<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/en/marketplace/@ada-labs/invoice-digest"/>` +
                  `<xhtml:link rel="alternate" hreflang="nl" href="${ORIGIN}/nl/marketplace/@ada-labs/invoice-digest"/>` +
                  `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/marketplace/@ada-labs/invoice-digest"/></url>`,
              );
            }
          }),
        ],
      }),
    );
  });
});
