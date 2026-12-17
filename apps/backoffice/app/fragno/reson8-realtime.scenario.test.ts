import { assert, expect, test } from "vitest";

import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeServiceExecution } from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { defineBackofficeScenario, runBackofficeScenario } from "@/fragno/automation/scenario";
import { establishBackofficeAuthenticatedRequest } from "@/layouts/backoffice-authenticated-request.server";
import { loader as dictationSocket } from "@/routes/api/reson8-realtime";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { AuthObject } from "../../workers/auth-object";
import { AutomationsObject } from "../../workers/automations-object";
import { BillingObject } from "../../workers/billing-object";
import { UploadObject } from "../../workers/upload-object";
import {
  openReson8RealtimeStream,
  type Reson8RelaySocket,
  type StreamClock,
} from "./reson8-realtime";

const scenarioObjects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  BILLING: (input) => new BillingObject(input),
  // The organization's own objects, which the scenario's setup reaches.
  AUTOMATIONS: (input) => new AutomationsObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const orgId = "org-1";
const scope = { kind: "org", orgId, jurisdiction: null } as const;
const audioQuery = "encoding=pcm_s16le&sample_rate=16000&channels=1&include_interim=true";
// 16 kHz mono 16-bit PCM is 32,000 bytes a second.
const tenSeconds = new ArrayBuffer(320_000);

/** One end of a stream in memory: what was sent to it, how it was closed, and its peer's side. */
function socketEnd() {
  const sent: (string | number)[] = [];
  const closes: { code: number; reason: string }[] = [];
  let messageListener: (data: string | ArrayBuffer) => void = () => {};
  let closeListener: (code: number, reason: string) => void = () => {};
  const socket: Reson8RelaySocket = {
    // Audio is recorded by its length, which is what matters of it.
    send: (data) => sent.push(typeof data === "string" ? data : data.byteLength),
    close: (code, reason) => closes.push({ code, reason }),
    onMessage: (listener) => {
      messageListener = listener;
    },
    onClose: (listener) => {
      closeListener = listener;
    },
  };
  return {
    socket,
    sent,
    closes,
    receive: (data: string | ArrayBuffer) => messageListener(data),
    closedByPeer: (code: number, reason: string) => closeListener(code, reason),
  };
}

type Reson8Realtime = ReturnType<typeof createReson8Realtime>;

/** Reson8's realtime endpoint, which opens each stream it is asked for. */
function createReson8Realtime() {
  const streams: {
    query: Record<string, string>;
    client: ReturnType<typeof socketEnd>;
    upstream: ReturnType<typeof socketEnd>;
  }[] = [];
  return {
    streams,
    connector: {
      open: async (query: URLSearchParams) => {
        const stream = {
          query: Object.fromEntries(query),
          client: socketEnd(),
          upstream: socketEnd(),
        };
        streams.push(stream);
        return {
          kind: "open" as const,
          client: stream.client.socket,
          upstream: stream.upstream.socket,
          // Node cannot answer 101; the relay hands the response on as it is.
          response: new Response(null, { status: 204 }),
        };
      },
    },
  };
}

/**
 * Backoffice as a stream sees it: its clock, which the scenario moves, and Billing, which can lose
 * the reply to an event it recorded, or be down.
 */
function createStreamBackoffice(runtime: InMemoryBackofficeRuntime, reson8: Reson8Realtime) {
  // Events are recorded in the month they occur in, so the clock starts now.
  const clock = { nowMs: Date.now() };
  // Retries waiting for time to pass, which only the scenario lets it.
  const sleepers = new Set<{ dueMs: number; wake: () => void }>();
  const streamClock: StreamClock = {
    nowEpochMs: () => clock.nowMs,
    sleep: async (ms, signal) =>
      await new Promise<void>((resolve) => {
        const sleeper = {
          dueMs: clock.nowMs + ms,
          wake: () => {
            sleepers.delete(sleeper);
            resolve();
          },
        };
        sleepers.add(sleeper);
        signal.addEventListener("abort", sleeper.wake);
      }),
  };
  const billing: { fault: "none" | "reply-lost-once" | "down" } = { fault: "none" };
  const realBilling = runtime.services.objects.billing;
  // The real ledgers, but for how they answer `recordEvent`.
  const faultyBilling: typeof realBilling = Object.assign(Object.create(realBilling), {
    for: (owner: Parameters<typeof realBilling.for>[0]) => {
      const ledger = realBilling.for(owner);
      const commands: typeof ledger.commands = Object.assign(Object.create(ledger.commands), {
        recordEvent: async (...args: Parameters<typeof ledger.commands.recordEvent>) => {
          if (billing.fault === "down") {
            throw new Error("Billing is unavailable.");
          }
          const recorded = await ledger.commands.recordEvent(...args);
          if (billing.fault === "reply-lost-once") {
            billing.fault = "none";
            throw new Error("The reply was lost.");
          }
          return recorded;
        },
      });
      return Object.assign(Object.create(ledger), { commands });
    },
  });
  const services = {
    ...runtime.services,
    objects: { ...runtime.services.objects, billing: faultyBilling },
    reson8Realtime: reson8.connector,
  };
  return {
    clock,
    billing,
    /** Opens a stream as an app's work for `client`, which its allocation names. */
    open: async (query: string, client: string) =>
      await openReson8RealtimeStream({
        runtime: services,
        kernel: new BackofficeKernel(services),
        execution: {
          ...createBackofficeServiceExecution({
            scope,
            service: { type: "automation", id: "dictation" },
          }),
          allocation: { "app:bookkeeping": { client: [client] } },
        },
        query: new URLSearchParams(query),
        clock: streamClock,
      }),
    /** Lets `ms` pass, waking each retry as it is due and letting it try again. */
    wait: async (ms: number) => {
      const untilMs = clock.nowMs + ms;
      for (;;) {
        const [next] = [...sleepers].sort((a, b) => a.dueMs - b.dueMs);
        if (next === undefined || next.dueMs > untilMs) {
          break;
        }
        clock.nowMs = Math.max(clock.nowMs, next.dueMs);
        next.wake();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      clock.nowMs = untilMs;
    },
    /** Streams `seconds` of audio in ten-second chunks, as fast as it is spoken. */
    speak: (stream: ReturnType<typeof socketEnd>, seconds: number) => {
      for (let spoken = 0; spoken < seconds; spoken += 10) {
        stream.receive(tenSeconds);
        clock.nowMs += 10_000;
      }
    },
  };
}

test("a realtime stream relays audio to Reson8 and records its duration and cost, for each client", async () => {
  const reson8 = createReson8Realtime();
  const period = new Date().toISOString().slice(0, 7);
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "Reson8 realtime streams",
      objects: scenarioObjects,
      setup: ({ given }) => [given.organization.exists({ id: orgId })],
      steps: ({ then }) => [
        then.assert("audio a duration cannot be read from is refused", async ({ runtime }) => {
          const backoffice = createStreamBackoffice(runtime, reson8);
          expect(
            await backoffice.open("encoding=auto&sample_rate=16000&channels=1", "acme"),
          ).toMatchObject({ kind: "refused", code: "invalid_request" });
          expect(reson8.streams).toEqual([]);
        }),
        then.assert(
          "Reson8 hears the audio and flushes, the client its transcripts",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            const opened = await backoffice.open(audioQuery, "acme");
            assert(opened.kind === "open");
            const [{ query, client, upstream }] = reson8.streams;
            // Backoffice picks the model it knows the price of.
            expect(query).toEqual({
              model: "rumble-2",
              encoding: "pcm_s16le",
              sample_rate: "16000",
              channels: "1",
              include_interim: "true",
              include_timestamps: "false",
              include_words: "false",
              include_confidence: "false",
            });

            backoffice.speak(client, 70);
            client.receive('{"type":"flush_request","id":"flush-1"}');
            // Reson8 ignores anything else a client sends, so it goes no further.
            client.receive('{"type":"keep_alive"}');
            upstream.receive('{"type":"transcript","text":"Hello","is_final":true}');
            client.closedByPeer(1000, "Done");
            await opened.finished;

            expect(upstream.sent).toEqual([
              ...Array.from({ length: 7 }, () => 320_000),
              '{"type":"flush_request","id":"flush-1"}',
            ]);
            expect(client.sent).toEqual(['{"type":"transcript","text":"Hello","is_final":true}']);
            expect(upstream.closes).toEqual([{ code: 1000, reason: "The stream ended." }]);
            expect(client.closes).toEqual([]);
          },
        ),
        // 70 seconds of audio, recorded at 30 and 60 seconds and as the stream ended, at Reson8's
        // €0.24 an hour: 4,666,667 nano-EUR, the second's fraction rounded up once.
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.audio",
          quantity: "70000",
          eventCount: "3",
        }),
        then.billing.tracker({ scope, period, meter: "transcription.sessions", quantity: "1" }),
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.cost",
          quantity: "4666667",
          eventCount: "3",
        }),
        then.assert(
          "Reson8 ending a stream closes the client with its code",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            const opened = await backoffice.open(audioQuery, "globex");
            assert(opened.kind === "open");
            const { client, upstream } = reson8.streams[1];
            // A second and one sample: two started seconds, though under a millisecond more.
            client.receive(new ArrayBuffer(32_002));
            upstream.closedByPeer(1013, "try_again_later");
            await opened.finished;
            expect(client.closes).toEqual([{ code: 1013, reason: "try_again_later" }]);
            expect(upstream.closes).toEqual([]);
          },
        ),
        then.assert(
          "each client's transcription is read apart, in euros, as no AI cost",
          async ({ runtime }) => {
            const clients = await runtime.objects.billing.for(scope).commands.getAllocationBranch({
              owner: "app:bookkeeping",
              axis: "client",
              path: [],
              periods: [period],
              children: { periods: [period], limit: 10 },
            });
            const cost = (audioMs: string, nanoEur: string) => [
              {
                period,
                cost: expect.objectContaining({
                  total: "0",
                  transcription: { audioMs, nanoEur },
                }),
              },
            ];
            expect(clients.children).toEqual([
              { segment: "acme", periods: cost("70000", "4666667") },
              { segment: "globex", periods: cost("1000", "133334") },
            ]);
            expect(clients.periods).toEqual(cost("71000", "4800001"));
          },
        ),
        then.assert(
          "an event whose reply Billing lost is recorded again as it was, once",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            backoffice.billing.fault = "reply-lost-once";
            const opened = await backoffice.open(audioQuery, "initech");
            assert(opened.kind === "open");
            const { client } = reson8.streams[2];
            backoffice.speak(client, 40);
            client.closedByPeer(1000, "Done");
            await opened.finished;
            expect(client.closes).toEqual([]);
          },
        ),
        // 30 seconds at the checkpoint, recorded once though Billing was asked twice, then 10.
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.audio",
          quantity: "111000",
          eventCount: "6",
        }),
        then.assert(
          "dictation rides out a minute of Billing being down, and its usage is recorded after",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            backoffice.billing.fault = "down";
            const opened = await backoffice.open(audioQuery, "initech");
            assert(opened.kind === "open");
            const { client } = reson8.streams[3];
            backoffice.speak(client, 30);
            await backoffice.wait(30_000);
            backoffice.speak(client, 30);
            backoffice.billing.fault = "none";
            await backoffice.wait(10_000);
            backoffice.speak(client, 10);
            client.closedByPeer(1000, "Done");
            await opened.finished;
            expect(client.closes).toEqual([]);
          },
        ),
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.audio",
          quantity: "181000",
          eventCount: "9",
        }),
        then.assert(
          "a stream more than a minute of audio ahead of Billing is closed, and says its usage is lost",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            backoffice.billing.fault = "down";
            const opened = await backoffice.open(audioQuery, "initech");
            assert(opened.kind === "open");
            const { client, upstream } = reson8.streams[4];
            backoffice.speak(client, 90);
            expect(client.closes).toEqual([
              { code: 1013, reason: "Usage recording fell behind; try again later." },
            ]);
            expect(upstream.closes).toEqual([{ code: 1000, reason: "The stream ended." }]);
            // Audio the client sends after is not relayed.
            client.receive(tenSeconds);
            expect(upstream.sent).toHaveLength(9);
            // The closed stream keeps trying for as long as `waitUntil` lets it.
            const lost = expect(opened.finished).rejects.toThrow(
              "Usage of a realtime stream could not be recorded.",
            );
            await backoffice.wait(30_000);
            await lost;
          },
        ),
        then.assert(
          "audio that arrives faster than it is spoken is refused",
          async ({ runtime }) => {
            const backoffice = createStreamBackoffice(runtime, reson8);
            const opened = await backoffice.open(audioQuery, "initech");
            assert(opened.kind === "open");
            const { client, upstream } = reson8.streams[5];
            // A connecting client's buffered audio is welcome; ten more seconds at once are not.
            client.receive(tenSeconds);
            client.receive(tenSeconds);
            await opened.finished;
            expect(upstream.sent).toEqual([320_000]);
            expect(client.closes).toEqual([
              { code: 1008, reason: "Audio arrives faster than it is spoken." },
            ]);
          },
        ),
        // Only the ten seconds Reson8 heard are recorded.
        then.billing.tracker({
          scope,
          period,
          meter: "transcription.audio",
          quantity: "191000",
          eventCount: "10",
        }),
      ],
    }),
  );
});

test("Backoffice's pages dictate as the signed-in person, from Backoffice's own origin only", async () => {
  const reson8 = createReson8Realtime();
  const origin = "https://backoffice.example";
  /** Opens dictation in the person's organization, as Backoffice's chat does. */
  const dictate = async (
    runtime: InMemoryBackofficeRuntime,
    input: { cookie: string; orgId: string; browserOrigin: string },
  ) => {
    const scopeSegment = backofficeScopePathSegment({
      kind: "org",
      orgId: input.orgId,
      jurisdiction: null,
    });
    const request = new Request(`${origin}/api/reson8/${scopeSegment}/realtime?${audioQuery}`, {
      headers: { cookie: input.cookie, upgrade: "websocket", origin: input.browserOrigin },
    });
    return await dictationSocket({
      request,
      context: routerContext(runtime, request),
      params: { scopeSegment },
    } as unknown as Parameters<typeof dictationSocket>[0]);
  };
  const routerContext = (runtime: InMemoryBackofficeRuntime, request: Request) => {
    const services = { ...runtime.services, reson8Realtime: reson8.connector };
    return createBackofficeRouterContextProvider(request, {
      runtime: services,
      kernel: new BackofficeKernel(services),
      env: runtime.env as unknown as CloudflareEnv,
      ctx: { waitUntil: () => {} } as unknown as ExecutionContext,
    });
  };
  /** The browser's cookies once a Backoffice page set the access token the route reads. */
  const signedIn = async (runtime: InMemoryBackofficeRuntime, sessionCookie: string) => {
    const url = new URL("/backoffice", origin);
    const request = new Request(url, { headers: { cookie: sessionCookie } });
    try {
      await establishBackofficeAuthenticatedRequest(
        { request, context: routerContext(runtime, request), url },
        async () => new Response(null),
      );
      return sessionCookie;
    } catch (error) {
      assert(error instanceof Response, String(error));
      const cookies = new Map(
        [sessionCookie, ...error.headers.getSetCookie().map((cookie) => cookie.split(";")[0])]
          .flatMap((header) => header.split("; "))
          .map((cookie) => cookie.split("=", 2) as [string, string]),
      );
      return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }
  };
  await runBackofficeScenario(
    defineBackofficeScenario<{ adaCookie: string; graceCookie: string; orgId: string }>({
      name: "Backoffice dictation",
      objects: allLocalObjects,
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false", SIGN_UP_ACCESS_CODES_REQUIRED: "false" },
      vars: () => ({ adaCookie: "", graceCookie: "", orgId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "adaCookie" }),
        when.auth.signUp({ email: "grace@example.test", captureSessionCookieAs: "graceCookie" }),
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.adaCookie,
          name: "Ada Labs",
          slug: "ada-labs",
          captureOrganizationIdAs: "orgId",
        }),
        then.assert("a member dictates from Backoffice's pages", async ({ runtime, vars }) => {
          vars.adaCookie = await signedIn(runtime, vars.adaCookie);
          vars.graceCookie = await signedIn(runtime, vars.graceCookie);
          const response = await dictate(runtime, {
            cookie: vars.adaCookie,
            orgId: vars.orgId,
            browserOrigin: origin,
          });
          assert.equal(response.status, 204, await response.clone().text());
          expect(reson8.streams).toHaveLength(1);
        }),
        then.assert(
          "another origin on the site cannot dictate with the member's cookie",
          async ({ runtime, vars }) => {
            const response = await dictate(runtime, {
              cookie: vars.adaCookie,
              orgId: vars.orgId,
              browserOrigin: "https://docs.backoffice.example",
            });
            assert.equal(response.status, 403);
            expect(reson8.streams).toHaveLength(1);
          },
        ),
        then.assert(
          "someone outside the organization is refused, not failed",
          async ({ runtime, vars }) => {
            const response = await dictate(runtime, {
              cookie: vars.graceCookie,
              orgId: vars.orgId,
              browserOrigin: origin,
            });
            assert.equal(response.status, 403, await response.clone().text());
            expect(reson8.streams).toHaveLength(1);
          },
        ),
      ],
    }),
  );
});
