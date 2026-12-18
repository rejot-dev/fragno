import { cloudflare } from "@fragno-dev/topology/recognizers/cloudflare";
import { fragno } from "@fragno-dev/topology/recognizers/fragno";
import { reactRouter } from "@fragno-dev/topology/recognizers/react-router";

import { defineTopology } from "@fragno-dev/topology";

import { backofficeObjects } from "./topology/backoffice-objects.ts";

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
      local: [],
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
});
