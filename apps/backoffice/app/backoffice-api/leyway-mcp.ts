import { codemodeLogLineSchema } from "@fragno-dev/codemode/runtime-api";
import { docsPageMarkdown } from "@fragno-private/leyway-docs/markdown.server";
import { DOCS_SECTIONS } from "@fragno-private/leyway-docs/pages";
import { codemodeCallsSchema } from "@leyway/api/v0/pi";
import { type Locale, LOCALES, localizedPath } from "@leyway/design-system/i18n/locale";
import { z } from "zod";

import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import type { LeywayMcpServer } from "@/fragno/auth/mcp-oauth";
import { renderCodemodeSystemPrompt } from "@/fragno/codemode/codemode-dts";
import { renderCodemodeGlobalsSummary } from "@/fragno/codemode/codemode-type-files";
import {
  backofficeCodemodeInputSchema,
  executeInteractiveCodemode,
} from "@/fragno/codemode/interactive-execute";
import { createRuntimeStateBackend } from "@/fragno/codemode/runtime-state-backend";
import { codemodeCallsDetail } from "@/fragno/pi/extensions/backoffice/codemode-call-details";
import { runtimeToolFamilies } from "@/fragno/runtime-tools/tool-families";

import { apiError } from "./api-error";

const systemUri = "leyway://codemode/SYSTEM.md";

// MCP requires an object at the root of an output schema, so success and failure share one shape.
const codemodeOutputSchema = z.object({
  ok: z.boolean(),
  runId: z.string(),
  // What the program returned; null when it failed or returned nothing. The output schema requires
  // the field, and JSON drops `undefined`, so clients would reject a run whose effects happened.
  result: z.unknown(),
  error: z.string().nullable(),
  logs: z.array(codemodeLogLineSchema),
  // What each provider call did; the run's history keeps their inputs and outputs under `runId`.
  calls: codemodeCallsSchema,
});

const codemodeToolDescription = [
  "Run a JavaScript Codemode program, `async () => { ... }`, in your personal Leyway workspace.",
  renderCodemodeGlobalsSummary(runtimeToolFamilies),
  "Use context handles to call tools in another workspace you can access: context.org(organizationId), context.user(userId), and nested in them context.org(organizationId).project(projectId) and .app(appId).",
  "From a script, pass `code` as a String.raw template literal so its backslashes reach the program as written.",
].join(" ");

// The docs are for people, so the agent reads them to help a person, not to work in Leyway.
const docsToolDescription = [
  "Leyway's docs, written for people learning Leyway.",
  "Read them to answer the person's questions about Leyway and link them to the right page.",
  "page null lists the pages; a slug returns one as markdown.",
].join(" ");

const docsInputSchema = z.strictObject({
  page: z.string().nullable().describe("A page's slug from the list, or null to list the pages."),
  language: z
    .enum(LOCALES)
    .describe("The docs' language: the person's, when the docs have it; else en."),
});

/**
 * The MCP server's own host, such as mcp.leyway.com: the server, and through Auth its metadata.
 * Nothing else is served there, so the app's pages and cookies never are.
 */
export async function serveLeywayMcpServerHost(
  request: Request,
  bindings: { runtime: BackofficeRuntimeServices; kernel: BackofficeKernel },
  server: LeywayMcpServer,
): Promise<Response> {
  const url = new URL(request.url);
  return url.origin + url.pathname === server.url
    ? await serveLeywayMcp(request, bindings)
    : await bindings.runtime.objects.auth.singleton().http.fetch(request);
}

export async function serveLeywayMcp(
  request: Request,
  { runtime, kernel }: { runtime: BackofficeRuntimeServices; kernel: BackofficeKernel },
): Promise<Response> {
  const url = new URL(request.url);
  const notice = reconnectNotice(runtime.config.mcpServer, url);
  // The docs are Leyway's site's, wherever the server is reached.
  const docsOrigin =
    runtime.config.docsPublicBaseUrl === undefined
      ? url.origin
      : new URL(runtime.config.docsPublicBaseUrl).origin;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== url.origin) {
    return apiError("forbidden", "The request origin is not allowed.");
  }

  const authorization = await runtime.objects.auth.singleton().commands.authorizeMcpRequest({
    url: request.url,
    method: request.method,
    authorization: request.headers.get("authorization"),
    dpop: request.headers.get("dpop"),
  });
  if (authorization.kind === "rejected") {
    return new Response(authorization.body, {
      status: authorization.status,
      headers: authorization.headers,
    });
  }
  const { scope } = authorization;

  // Codemode context handles resolve live user permissions in the workspace they address.
  const execution = createBackofficeUserExecution({ scope, userId: scope.userId });
  const mcp = createMcpHandler(
    () => {
      const server = new McpServer(
        {
          name: "leyway",
          version: "v0",
          title: "Leyway",
          description:
            "Describe how your business runs, and agents write it as workflows that run the same way every time.",
          websiteUrl: "https://leyway.com",
          // On the server's own origin, which clients may require of icons; the PNG is for those
          // that show no SVG.
          icons: [
            { src: `${url.origin}/favicon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
            { src: `${url.origin}/pwa-512x512.png`, mimeType: "image/png", sizes: ["512x512"] },
          ],
        },
        {
          instructions: withNotice(
            "Read the Codemode guide at leyway://codemode/SYSTEM.md before your first run. " +
              "Each Codemode run starts in your personal Leyway workspace. Use Codemode context handles to work in other workspaces you can access.",
            notice,
          ),
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        },
      );
      server.registerResource(
        "Codemode guide",
        systemUri,
        { mimeType: "text/markdown" },
        async (uri) => {
          const state = createRuntimeStateBackend({ runtime, kernel, execution });
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "text/markdown",
                text: await renderCodemodeSystemPrompt({ audience: "mcp", state }),
              },
            ],
          };
        },
      );
      server.registerTool(
        "codemode",
        {
          title: "Run Codemode",
          description: withNotice(codemodeToolDescription, notice),
          inputSchema: backofficeCodemodeInputSchema,
          outputSchema: codemodeOutputSchema,
          // A program can call every tool its user can, so it is hinted as the most it could do.
          annotations: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
          },
        },
        async (body) => {
          const startedAt = Date.now();
          const run = await executeInteractiveCodemode({ body, execution, runtime, kernel });
          // Only Leyway's own agents start inline workflows, and get notified when they end.
          const error = run.workflowDefinition
            ? "A top-level defineWorkflow is not started over MCP. Save it as the default export of a .workflow.js file, then start it with workflow.createInstance({ path, instanceId })."
            : (run.error ?? null);
          const output: z.infer<typeof codemodeOutputSchema> = {
            ok: error === null,
            runId: run.runId,
            result: run.result ?? null,
            error,
            logs: run.logs,
            calls: codemodeCallsDetail(run.toolCalls, startedAt),
          };
          return {
            isError: !output.ok,
            structuredContent: output,
            // For clients that read only text, as MCP asks of tools with structured results.
            content: [{ type: "text", text: JSON.stringify(output) }],
          };
        },
      );
      server.registerTool(
        "docs",
        {
          title: "Read the docs",
          description: docsToolDescription,
          inputSchema: docsInputSchema,
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async ({ page, language }) => {
          if (page === null) {
            return { content: [{ type: "text", text: docsIndex(docsOrigin, language) }] };
          }
          const markdown = await docsPageMarkdown({
            origin: docsOrigin,
            locale: language,
            slug: page,
          });
          if (markdown === null) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `The docs have no page '${page}'.\n\n${docsIndex(docsOrigin, language)}`,
                },
              ],
            };
          }
          return { content: [{ type: "text", text: markdown }] };
        },
      );
      return server;
    },
    // 2025-11-25 clients such as pi connect with `initialize`; each of their requests is answered on its own.
    { legacy: "stateless" },
  );
  const response = await mcp.fetch(request);
  response.headers.set("cache-control", "no-store");
  return response;
}

/**
 * Clients connected at /api/v0/mcp keep working there, so nothing forces them to move. This asks
 * their agent, in what it reads on connecting, to tell the person to reconnect at the server's own
 * address. Null at that address, and where the deployment has none.
 */
function reconnectNotice(server: LeywayMcpServer | null, url: URL): string | null {
  if (server === null || url.origin + url.pathname === server.url) {
    return null;
  }
  return (
    `Leyway's MCP server has a new address: ${server.url}. This address still works. ` +
    "Once in this conversation, tell the person to reconnect their MCP client at the new address; they sign in to Leyway again there."
  );
}

function withNotice(text: string, notice: string | null): string {
  return notice === null ? text : `${text}\n\n${notice}`;
}

/** The docs' pages in `locale` as markdown: each section's pages, with slug, link, and summary. */
function docsIndex(origin: string, locale: Locale): string {
  return DOCS_SECTIONS.map((section) =>
    [
      `## ${section.title[locale]}`,
      ...section.pages.map(
        (page) =>
          `- \`${page.slug}\`: [${page.title[locale]}](${origin}${localizedPath(locale, `/docs/${page.slug}`)}). ${page.description[locale]}`,
      ),
    ].join("\n"),
  ).join("\n\n");
}
