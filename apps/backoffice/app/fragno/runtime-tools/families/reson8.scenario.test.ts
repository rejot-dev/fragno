import { expect, test, assert } from "vitest";

import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";

import { createBackofficeServiceExecution } from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { defineBackofficeScenario, runBackofficeScenario } from "@/fragno/automation/scenario";
import { usageBillingForScope } from "@/fragno/billing/usage-billing";
import { createReson8Server } from "@/fragno/reson8";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { ApiObject } from "../../../../workers/api-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { BillingObject } from "../../../../workers/billing-object";
import { CodemodeObject } from "../../../../workers/codemode-object";
import { UploadObject } from "../../../../workers/upload-object";
import { createReson8Runtime } from "./reson8-runtime";

const scenarioObjects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  UPLOAD: (input) => new UploadObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  API: (input) => new ApiObject(input),
} satisfies LocalBackofficeObjects;

const orgId = "org-1";
const scope = { kind: "org", orgId, jurisdiction: null } as const;
const platformApiKey = "platform-reson8-key";
// The provider must receive the file's bytes unchanged; their content does not matter.
const recording = "raw pcm samples";

/** Reson8's prerecorded endpoint, recording what each request carried. */
function createReson8Provider() {
  // Reson8 reports the duration when asked for timestamps, unless it breaks its contract.
  const reports = { duration: true };
  const requests: {
    endpoint: string;
    authorization: string | null;
    bytes: number[];
    query: object;
  }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const endpoint = `${request.method} ${url.origin}${url.pathname}`;
    requests.push({
      endpoint,
      authorization: request.headers.get("authorization"),
      bytes: [...new Uint8Array(await request.arrayBuffer())],
      query: Object.fromEntries(url.searchParams),
    });
    assert(endpoint === "POST https://api.reson8.dev/v1/speech-to-text/prerecorded");
    return Response.json(
      reports.duration
        ? { text: "Hello from Reson8", start_ms: 0, duration_ms: 1500 }
        : { text: "Hello from Reson8" },
    );
  };
  return { requests, fetch, reports };
}

async function terminal(runtime: InMemoryBackofficeRuntime, reson8Fetch: typeof fetch) {
  const services = {
    ...runtime.services,
    reson8: createReson8Server(platformApiKey, reson8Fetch),
    // Only issuing tickets is tried here; streams are `reson8-realtime.scenario.test.ts`'s.
    reson8Realtime: {
      open: async () => ({ kind: "refused" as const, status: 503, message: "Not here." }),
    },
  };
  const { bash } = await createInteractiveBashHost({
    context: createRouteBackedRuntimeContext({
      emitter: { kind: "caller" },
      runtime: services,
      kernel: new BackofficeKernel(services),
      execution: createBackofficeServiceExecution({
        scope,
        service: { type: "automation", id: "transcriber" },
      }),
    }),
  });
  return bash;
}

test("an organization's prerecorded transcription is recorded at Reson8's price, in euros", async () => {
  const provider = createReson8Provider();
  const period = new Date().toISOString().slice(0, 7);
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "Reson8 prerecorded transcription",
      objects: scenarioObjects,
      setup: ({ given }) => [
        given.organization.exists({ id: orgId }),
        given.codemode.writeFile({ orgId, path: "/workspace/voice.raw", content: recording }),
      ],
      steps: ({ then }) => [
        then.assert("the terminal prints the transcript", async ({ runtime }) => {
          const bash = await terminal(runtime, provider.fetch);
          const result = await bash.exec(
            "reson8.prerecorded.transcribe --input voice.raw --encoding pcm_s16le --sample-rate 16000 --channels 1",
            { cwd: "/workspace" },
          );
          assert(result.stderr === "");
          expect(result).toMatchObject({ exitCode: 0, stdout: "Hello from Reson8\n" });
          expect(provider.requests).toEqual([
            {
              endpoint: "POST https://api.reson8.dev/v1/speech-to-text/prerecorded",
              authorization: `ApiKey ${platformApiKey}`,
              bytes: [...new TextEncoder().encode(recording)],
              // Backoffice picks the model it knows the price of, and asks for timestamps, with
              // which Reson8 reports the duration it bills.
              query: {
                model: "rumble-2",
                encoding: "pcm_s16le",
                sample_rate: "16000",
                channels: "1",
                include_timestamps: "true",
              },
            },
          ]);
        }),
        then.assert("timestamps are left out unless asked for", async ({ runtime }) => {
          const bash = await terminal(runtime, provider.fetch);
          const result = await bash.exec(
            "reson8.prerecorded.transcribe --input voice.raw --format json",
            {
              cwd: "/workspace",
            },
          );
          assert(result.exitCode === 0, result.stderr);
          expect(JSON.parse(result.stdout)).toEqual({ text: "Hello from Reson8" });
        }),
        then.assert(
          "a realtime ticket opens a stream, which bills its own audio, and calls Reson8 for nothing",
          async ({ runtime }) => {
            const bash = await terminal(runtime, provider.fetch);
            const result = await bash.exec("reson8.realtime.ticket --format json");
            assert(result.exitCode === 0, result.stderr);
            expect(JSON.parse(result.stdout)).toEqual({
              ticket: expect.any(String),
              expiresAt: expect.any(String),
            });
            expect(provider.requests).toHaveLength(2);
          },
        ),
        // Two transcriptions of 1.5 seconds, each billed by Reson8 as two started seconds at €0.16
        // an hour: 88,889 nano-EUR each.
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.audio",
          quantity: "3000",
          eventCount: "2",
        }),
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.requests",
          quantity: "2",
          eventCount: "2",
        }),
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.cost",
          quantity: "177778",
          eventCount: "2",
        }),
        then.assert("none of it is AI cost in dollars", async ({ runtime }) => {
          const statement = await runtime.objects.billing.for(scope).commands.getStatement({
            period,
          });
          expect(statement.trackers.map(({ meter }) => meter)).not.toContain("ai.cost.total");
        }),
        then.assert(
          "a transcription Reson8 reports no duration for fails, and records nothing",
          async ({ runtime }) => {
            provider.reports.duration = false;
            const bash = await terminal(runtime, provider.fetch);
            const result = await bash.exec("reson8.prerecorded.transcribe --input voice.raw", {
              cwd: "/workspace",
            });
            provider.reports.duration = true;
            assert.notEqual(result.exitCode, 0);
            expect(result.stderr).toContain("RESON8_INVALID_RESPONSE");
          },
        ),
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.requests",
          quantity: "2",
          eventCount: "2",
        }),
        then.assert(
          "personal transcription belongs to the user, not an organization",
          async ({ runtime }) => {
            const owner = { kind: "user", userId: "transcriber", jurisdiction: null } as const;
            const personal = createReson8Runtime({
              reson8: createReson8Server(platformApiKey, provider.fetch),
              scope: owner,
              allocation: UNALLOCATED,
              billing: usageBillingForScope(runtime.services, owner),
              issueRealtimeTicket: async () => {
                throw new Error("No ticket is asked for.");
              },
              nowEpochMs: () => Date.now(),
            });
            const transcription = await personal.transcribePrerecorded({
              audio: new TextEncoder().encode(recording),
              query: {},
            });
            assert.equal(transcription.text, "Hello from Reson8");
            const statement = await runtime.objects.billing
              .for(owner)
              .commands.getStatement({ period });
            expect(statement.trackers).toContainEqual(
              expect.objectContaining({
                meter: "transcription.audio",
                quantity: "1500",
                eventCount: "1",
              }),
            );
            expect(
              (
                await runtime.objects.billing
                  .for({ kind: "org", orgId: orgId, jurisdiction: null })
                  .commands.getStatement({ period })
              ).trackers,
            ).toContainEqual(
              expect.objectContaining({
                meter: "transcription.requests",
                quantity: "2",
                eventCount: "2",
              }),
            );
          },
        ),
      ],
    }),
  );
});
