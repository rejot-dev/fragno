import { assert, describe, expect, test, vi } from "vitest";

import { InMemoryFs } from "just-bash";

import { createBashHost } from "../bash-host";
import { EMPTY_BASH_HOST_CONTEXT } from "../bash-host.test-utils";
import { type CloudflareRuntime } from "./cloudflare";

const createRuntime = (overrides: Partial<CloudflareRuntime> = {}): CloudflareRuntime => ({
  browserRunCapture: vi.fn(
    async () =>
      new Response(new Uint8Array([0, 255, 1, 2]), {
        headers: { "content-type": "image/png" },
      }),
  ),
  browserRunCrawl: vi.fn(async () => ({
    action: "start" as const,
    result: { jobId: "crawl-123" },
  })),
  ...overrides,
});

describe("cloudflare runtime tools", () => {
  test("preserves capture bytes through Bash redirection", async () => {
    const fs = new InMemoryFs();
    const { bash, commandCallsResult } = await createBashHost({
      fs,
      context: {
        ...EMPTY_BASH_HOST_CONTEXT,
        automation: null,
        automations: null,
        otp: null,
        pi: null,
        cloudflare: { runtime: createRuntime() },
      },
    });

    const result = await bash.exec(
      `cloudflare.browser-run.capture --action screenshot --input-json '{"html":"<h1>Hello</h1>"}' > /tmp/page.png`,
    );

    assert(result.exitCode === 0);
    await expect(fs.readFileBuffer("/tmp/page.png")).resolves.toEqual(
      new Uint8Array([0, 255, 1, 2]),
    );
    expect(commandCallsResult).toEqual([
      {
        command: "cloudflare.browser-run.capture",
        output: "<binary>",
        exitCode: 0,
      },
    ]);
  });
});
