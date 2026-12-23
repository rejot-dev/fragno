import { fileURLToPath } from "node:url";

import { cloudflare } from "@fragno-dev/topology/recognizers/cloudflare";
import { fragno } from "@fragno-dev/topology/recognizers/fragno";
import { reactRouter } from "@fragno-dev/topology/recognizers/react-router";
import {
  cloudflareLocalTraces,
  cloudflareSpans,
  cloudflareTraces,
} from "@fragno-dev/topology/traces/cloudflare";

import { defineTopology } from "@fragno-dev/topology";

import { backofficeObjects } from "./topology/backoffice-objects.ts";
import { reactRouterSpans } from "./topology/react-router-spans.ts";

/**
 * Leyway's topology: what the code cannot say about how Backoffice is laid out. Check it with
 * `pnpm topology check`; see `.agents/skills/topology/SKILL.md`.
 */
export default defineTopology({
  sources: ["app", "workers"],
  ignore: [
    "**/*.test.ts",
    "**/*.test.tsx",
    "**/*.test-support.ts",
    "**/*.test-utils.ts",
    "**/*.stories.tsx",
    "**/scenario.ts",
    "**/scenario-*.ts",
    "workers/vitest-*.ts",
  ],
  tsconfig: "tsconfig.cloudflare.json",
  recognizers: [
    backofficeObjects(),
    fragno({
      // The Durable Object each Fragment's routes and hooks run in.
      placement: {
        automations: "AUTOMATIONS",
        workflows: "AUTOMATIONS",
        upload: "UPLOAD",
        auth: "AUTH",
        billing: "BILLING",
        codemode: "CODEMODE",
        "pi-manager": "PI_MANAGER",
        resend: "RESEND",
        blobs: "BLOBS",
        overrides: "OVERRIDES",
        apps: "APPS",
        "site-requests": "SITE_REQUESTS",
        "mcp-fragment": "MCP",
        "github-app-fragment": "GITHUB",
        "telegram-fragment": "TELEGRAM",
        "cloudflare-fragment": "CLOUDFLARE",
        "project-connector-fragment": "PROJECT_CONNECTOR",
        otp: "OTP",
        "api-fragment": "API",
        reson8: "worker:rejot-backoffice-web",
      },
    }),
    cloudflare({ workers: ["wrangler.jsonc", "wrangler.web.jsonc"] }),
    reactRouter({
      routes: "app/routes.ts",
      appDirectory: "app",
      locus: "worker:rejot-backoffice-web",
      requestHandler: { module: "workers/app.ts", export: ["default", "fetch"] },
    }),
  ],
  loci: {
    browser: {
      kind: "client",
      placement: "user",
      partitioning: { kind: "none" },
      concurrency: "parallel",
      storage: "colocated",
      description: "A Backoffice tab, with its Lofi SQLite replicas.",
    },
  },
  descriptions: {
    "worker:rejot-backoffice-web":
      "Serves Backoffice: its pages, form submissions, and API routes. Holds no data; it asks the Durable Objects.",
    "worker:rejot-backoffice":
      "Hosts Backoffice's Durable Objects (`workers/objects.ts`); requests reach them through the web Worker.",
    "worker:cf-sandbox-bridge":
      "Compiles and runs codemode programs and site Workers in sandboxes, apart from Backoffice.",
    "durable-object:Auth":
      "Who people are and what they may do: Better Auth's users, sessions, organizations, and OAuth clients. One for the system.",
    "durable-object:Automations":
      "A scope's automations: projects, files' workflows, runs, events, shares, and connections. Browsers replicate it through Lofi.",
    "durable-object:Upload":
      "A scope's files, the workspace, in the object's own database. Browsers replicate the file list.",
    "durable-object:Blobs":
      "Records a scope's blobs, whose bytes live in R2 and move through presigned URLs.",
    "durable-object:Codemode":
      "Runs a scope's codemode programs and workflow ticks through the sandbox bridge, recording each run and its tool calls; builds sites.",
    "durable-object:Pi": "One agent: its conversation, turns, and view socket.",
    "durable-object:PiManager":
      "A scope's agents: their definitions, queues, and permissions; makes and records the scope's model calls.",
    "durable-object:Billing":
      "An owner's usage ledger: what AI and transcription cost, by allocation, against its limits.",
    "durable-object:Apps":
      "The registry of apps that can be installed, and their actions. One for the system.",
    "durable-object:AppInstallations":
      "The apps installed in an organization or user's scopes, the actions they were granted, and member consent.",
    "durable-object:Overrides":
      "The overrides of the scopes a root owner owns, or the system's own.",
    "durable-object:Marketplace": "Marketplace listings, their versions, and package publishing.",
    "durable-object:Presence":
      "Who in an organization or user's scopes was active in the last minutes.",
    "durable-object:Api":
      "A scope's connections to other APIs, their OAuth, and the webhook endpoints and deliveries they send.",
    "durable-object:Mcp": "A scope's MCP servers, their OAuth, and their readiness.",
    "durable-object:ProjectConnectorDurableObject":
      "A scope's accounts on providers reached through OOMOL's connector, and their actions.",
    "durable-object:GitHub":
      "An organization or user's GitHub installations, linked repositories, and webhook deliveries.",
    "durable-object:GitHubWebhookRouter":
      "Routes GitHub's webhooks and returns to the owner that installed the app. One for the system.",
    "durable-object:Telegram": "A scope's Telegram bot: its chats, messages, and commands.",
    "durable-object:Resend": "A scope's email through Resend: mailboxes, sent and received email.",
    "durable-object:Otp": "One-time codes: email verification, identity claims, and access codes.",
    "durable-object:Cloudflare":
      "Deploys apps' Workers and runs Browser Run sessions through Cloudflare's API. One for the system.",
    "durable-object:SandboxManager":
      "A scope's sandboxes: which run, and the commands sent to them.",
    "durable-object:Sandbox": "One sandbox container, which the sandbox manager drives.",
    "durable-object:SiteReplica":
      "A copy of a scope's Automations data that its sites read with SQL, following Automations' outbox.",
    "durable-object:SiteRequests":
      "The requests a scope's sites handle and what they logged, and the requests agents send them.",
  },
  channels: {
    "lofi.outbox": {
      mode: "push",
      durability: "durable",
      delivery: "at-least-once",
      ordering: "total",
      enqueue: "transactional",
      description:
        "A Fragno outbox a browser's Lofi replica follows; see app/fragno/lofi/README.md.",
    },
  },
  externals: {
    resend: {
      description: "Resend, which sends and receives email.",
      packages: ["resend"],
      hosts: ["api.resend.com"],
      local: ["webhooks.verify"],
    },
    llm: {
      description:
        "Model providers, such as Anthropic and OpenAI, through Pi's model API or directly.",
      packages: ["@earendil-works/pi-ai"],
      hosts: ["api.openai.com", "api.anthropic.com"],
      // Lists the models credentials are configured for.
      local: ["getAvailable"],
    },
    telegram: {
      description: "Telegram's Bot API.",
      packages: [],
      hosts: ["api.telegram.org"],
      local: [],
    },
    github: {
      description: "GitHub's API and OAuth.",
      packages: ["octokit"],
      hosts: ["github.com"],
      local: ["webhooks.verify"],
    },
    cloudflare: {
      description: "Cloudflare's API and documentation.",
      packages: ["cloudflare"],
      hosts: ["cloudflare.com"],
      local: [],
    },
    reson8: {
      description: "Reson8, which transcribes speech.",
      packages: [],
      hosts: ["api.reson8.dev"],
      local: [],
    },
    "mcp-servers": {
      description: "MCP servers people connect, through the MCP client.",
      packages: ["@modelcontextprotocol/client"],
      hosts: [],
      local: [],
    },
    posthog: {
      description: "PostHog, which receives product analytics and telemetry.",
      packages: ["posthog-node"],
      hosts: ["posthog.com"],
      local: [],
    },
    "project-connector": {
      description: "OOMOL's connector service, which reaches people's projects.",
      packages: ["@oomol-lab/connector"],
      hosts: [],
      local: [],
    },
    "installed-apps": {
      description: "The backends of apps installed in a scope, which their actions call.",
      packages: [],
      hosts: [],
      local: [],
    },
    r2: {
      description: "R2's S3 API, which blobs use instead of the bucket binding.",
      packages: ["aws4fetch"],
      hosts: ["r2.cloudflarestorage.com"],
      local: ["sign"],
    },
  },
  replicas: [
    {
      source: { locus: "AUTOMATIONS", store: "automations", entities: "all" },
      target: "browser",
      channel: "lofi.outbox",
    },
    {
      source: { locus: "AUTOMATIONS", store: "workflows", entities: "all" },
      target: "browser",
      channel: "lofi.outbox",
    },
    {
      source: { locus: "UPLOAD", store: "upload", entities: ["file"] },
      target: "browser",
      channel: "lofi.outbox",
    },
  ],
  budgets: {},
  traces: {
    sources: [
      cloudflareLocalTraces({
        stateDirectory: fileURLToPath(new URL(".wrangler/state/v3", import.meta.url)),
      }),
      cloudflareTraces({
        accountId: "cda934461b3c3f24b4899fc8a100ffe6",
        apiToken: () => {
          const token = process.env.CLOUDFLARE_API_TOKEN;
          if (!token) {
            throw new Error(
              "Reading production's traces takes CLOUDFLARE_API_TOKEN, a token that may read Workers Observability.",
            );
          }
          return token;
        },
        requests: { span: "react_router.request", kind: ["http.route", "http.request.method"] },
        samplesPerKind: 5,
      }),
    ],
    readers: [reactRouterSpans("worker:rejot-backoffice-web"), cloudflareSpans()],
  },
});
