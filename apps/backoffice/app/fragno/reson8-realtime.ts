import type { BackofficeApiErrorCode } from "@leyway/api/errors";
import {
  reson8RealtimeStreamQuerySchema,
  type Reson8RealtimeStreamQuery,
} from "@leyway/api/v0/reson8";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import { isBackofficeForbiddenError, type BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { usageBillingForScope, type UsageBilling } from "@/fragno/billing/usage-billing";
import {
  RESON8_MODEL,
  reson8AudioCostNanoEur,
  reson8AudioMeasurements,
} from "@/fragno/reson8-usage";

/** One end of a relayed WebSocket, open and accepted. */
export type Reson8RelaySocket = {
  send(data: string | ArrayBuffer): void;
  close(code: number, reason: string): void;
  onMessage(listener: (data: string | ArrayBuffer) => void): void;
  /** Also called when the socket fails, with 1011. */
  onClose(listener: (code: number, reason: string) => void): void;
};

/** Opens Reson8's realtime socket under the platform key, and only then accepts the client's. */
export type Reson8RealtimeConnector = {
  open(
    query: URLSearchParams,
  ): Promise<
    | { kind: "open"; client: Reson8RelaySocket; upstream: Reson8RelaySocket; response: Response }
    | { kind: "refused"; status: number; message: string }
  >;
};

/** How often an open stream records its usage, in audio. */
const CHECKPOINT_AUDIO_MS = 30_000;

/**
 * How much audio may wait to be recorded while Billing is down, so a stream rides out an outage of
 * a minute or so and one that outlasts it is closed. A Worker that dies with a stream loses less
 * than this and a checkpoint's audio.
 */
const MAX_UNRECORDED_AUDIO_MS = 60_000;

/** How long an open stream waits before each retry of an event; the last repeats. */
const RECORD_BACKOFF_MS = [100, 400, 1_600, 5_000, 10_000];

/**
 * How long a closed stream keeps recording what is left, within the 30 seconds `waitUntil` gives
 * after the client disconnects, so its failure is still logged.
 */
const CLOSED_RECORD_BUDGET_MS = 25_000;

/** How long a closed stream waits before each retry of an event; the last repeats. */
const CLOSED_RECORD_BACKOFF_MS = [250, 500, 1_000, 2_000, 4_000];

/**
 * How far a stream's audio may run ahead of the time since it opened, for the audio a client
 * buffers while the stream opens. Beyond it the audio is not live, and would pile up for Reson8.
 */
const MAX_AUDIO_AHEAD_MS = 10_000;

/** Time as a stream sees it. */
export type StreamClock = {
  nowEpochMs: () => number;
  /** Resolves after `ms`, or as soon as `signal` aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

export const systemStreamClock: StreamClock = {
  nowEpochMs: Date.now,
  sleep: async (ms, signal) => {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done);
    });
  },
};

type StreamOpening =
  | { kind: "open"; response: Response; finished: Promise<void> }
  | { kind: "refused"; code: BackofficeApiErrorCode; message: string };

/**
 * Opens a realtime stream for `execution`, which may transcribe in its scope, and relays it until
 * either end closes, recording its audio for the scope's owner and the execution's allocation as it
 * goes. Transcription is not limited. `finished` settles once the last of its usage is recorded,
 * and rejects when some of it could not be.
 */
export async function openReson8RealtimeStream({
  runtime,
  kernel,
  execution,
  query,
  clock,
}: {
  runtime: BackofficeRuntimeServices;
  kernel: BackofficeKernel;
  execution: BackofficeExecutionContext;
  query: URLSearchParams;
  clock: StreamClock;
}): Promise<StreamOpening> {
  const parsed = reson8RealtimeStreamQuerySchema.safeParse(Object.fromEntries(query));
  if (!parsed.success) {
    return { kind: "refused", code: "invalid_request", message: z.prettifyError(parsed.error) };
  }
  const connector = runtime.reson8Realtime;
  if (!connector) {
    return {
      kind: "refused",
      code: "not_found",
      message: "This deployment cannot relay realtime transcription.",
    };
  }
  try {
    await kernel.assertAuthorized({
      execution,
      operation: BACKOFFICE_PERMISSION.reson8.transcribe,
    });
  } catch (error) {
    if (isBackofficeForbiddenError(error)) {
      // As for operations: a credential whose installation was removed or replaced is renewed.
      return {
        kind: "refused",
        code: error.reason === "installation-inactive" ? "authentication_failed" : "forbidden",
        message: error.message,
      };
    }
    throw error;
  }
  const billing = usageBillingForScope(runtime, execution.scope);
  const opened = await connector.open(reson8UpstreamQuery(parsed.data));
  if (opened.kind === "refused") {
    return {
      kind: "refused",
      code: "operation_failed",
      message: `Reson8 refused the stream (HTTP ${opened.status}): ${opened.message}`,
    };
  }
  const finished = relayReson8Realtime({
    client: opened.client,
    upstream: opened.upstream,
    audio: parsed.data,
    recordUsage: usageRecorder(billing, execution),
    clock,
  });
  return { kind: "open", response: opened.response, finished };
}

/** What Reson8 is asked for: the client's audio and options, with Backoffice's model. */
function reson8UpstreamQuery(query: Reson8RealtimeStreamQuery): URLSearchParams {
  const upstream = new URLSearchParams({
    model: RESON8_MODEL,
    encoding: query.encoding,
    sample_rate: String(query.sample_rate),
    channels: String(query.channels),
    include_interim: String(query.include_interim),
    include_timestamps: String(query.include_timestamps),
    include_words: String(query.include_words),
    include_confidence: String(query.include_confidence),
  });
  if (query.custom_model_id !== null) {
    upstream.set("custom_model_id", query.custom_model_id);
  }
  return upstream;
}

/**
 * Usage a stream adds since its previous event, the first time with the stream itself. It is built
 * once and recorded as built, so recording it again after a lost reply records it once.
 */
type StreamUsage = { sequence: number; audioMs: number; costNanoEur: number; occurredAt: string };

/** Records a stream's usage to the scope's owner, under IDs of the stream's and its sequence. */
function usageRecorder(billing: UsageBilling, execution: BackofficeExecutionContext) {
  const streamId = crypto.randomUUID();
  return async (usage: StreamUsage): Promise<void> => {
    if (billing.kind === "system") {
      return;
    }
    await billing.recordEvent(
      {
        id: `reson8-realtime:${streamId}:${usage.sequence}`,
        scope: execution.scope,
        allocation: execution.allocation,
        source: "reson8",
        eventType: "realtime.transcribed",
        occurredAt: usage.occurredAt,
        measurements: [
          ...(usage.sequence === 0
            ? [{ meter: "transcription.sessions", unit: "session", quantity: 1 }]
            : []),
          ...reson8AudioMeasurements(usage),
        ],
        metadata: { model: RESON8_MODEL, streamId },
      },
      { propagationContext: null },
    );
  };
}

/**
 * Relays a stream: the client's audio and flush requests to Reson8, and everything Reson8 sends
 * back, closing each end when the other closes. Audio is counted by its bytes, which, as 16-bit
 * PCM, give its duration. Usage is recorded every `CHECKPOINT_AUDIO_MS` of it, one event at a time
 * and in order, retried until it is, and when the stream ends. A stream whose unrecorded audio
 * outgrows `MAX_UNRECORDED_AUDIO_MS`, or whose audio arrives faster than it is spoken, is closed,
 * so neither unrecorded audio nor work waiting on Reson8 piles up. The promise rejects when the
 * stream's usage could not all be recorded.
 */
function relayReson8Realtime({
  client,
  upstream,
  audio,
  recordUsage,
  clock,
}: {
  client: Reson8RelaySocket;
  upstream: Reson8RelaySocket;
  audio: Pick<Reson8RealtimeStreamQuery, "sample_rate" | "channels">;
  recordUsage: (usage: StreamUsage) => Promise<void>;
  clock: StreamClock;
}): Promise<void> {
  const bytesPerSecond = audio.sample_rate * 2 * audio.channels;
  const checkpointBytes = (CHECKPOINT_AUDIO_MS / 1_000) * bytesPerSecond;
  const openedAtMs = clock.nowEpochMs();
  let audioBytes = 0;
  let checkpointedBytes = 0;
  // What the events built so far add up to.
  let built = { sequence: 0, audioMs: 0, costNanoEur: 0 };
  // Events built and not yet recorded, the first being recorded. One that fails stays, its outcome
  // unknown, and is recorded again as it is.
  const unrecorded: StreamUsage[] = [];
  let recording: Promise<void> | null = null;
  let closed = false;
  // Wakes an open stream's retry when it closes, which records what is left without waiting.
  const closing = new AbortController();
  let settle: { resolve: () => void; reject: (error: unknown) => void };
  const finished = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });

  const audioMsOf = (bytes: number) => Math.round((bytes * 1_000) / bytesPerSecond);

  // Reson8 bills by the started second, so only the end of the stream rounds up, from the bytes,
  // which hold fractions of a millisecond.
  const nextUsage = (final: boolean): StreamUsage | null => {
    const audioMs = audioMsOf(audioBytes);
    const seconds = (final ? Math.ceil : Math.floor)(audioBytes / bytesPerSecond);
    const costNanoEur = reson8AudioCostNanoEur("realtime", seconds);
    if (audioMs === built.audioMs && costNanoEur === built.costNanoEur) {
      return null;
    }
    const usage = {
      sequence: built.sequence,
      audioMs: audioMs - built.audioMs,
      costNanoEur: costNanoEur - built.costNanoEur,
      occurredAt: new Date(clock.nowEpochMs()).toISOString(),
    };
    built = { sequence: built.sequence + 1, audioMs, costNanoEur };
    return usage;
  };

  const attempt = async (usage: StreamUsage) => {
    try {
      await recordUsage(usage);
      return { recorded: true } as const;
    } catch (error) {
      console.error("[reson8/realtime] Recording the stream's usage failed.", error);
      return { recorded: false, error } as const;
    }
  };

  const recordInOrder = async () => {
    let failures = 0;
    while (unrecorded.length > 0 && !closed) {
      if ((await attempt(unrecorded[0])).recorded) {
        unrecorded.shift();
        failures = 0;
      } else if (!closed) {
        await clock.sleep(backoffMs(RECORD_BACKOFF_MS, failures), closing.signal);
        failures += 1;
      }
    }
    recording = null;
  };

  const checkpoint = () => {
    const usage = nextUsage(false);
    if (usage === null) {
      return;
    }
    unrecorded.push(usage);
    // A stream that outruns recording stops, rather than holding more unrecorded audio.
    if (
      unrecorded.reduce((total, waiting) => total + waiting.audioMs, 0) > MAX_UNRECORDED_AUDIO_MS
    ) {
      end(1013, "Usage recording fell behind; try again later.", "relay");
      return;
    }
    recording ??= recordInOrder();
  };

  // Records what a closed stream has left, each event retried until the budget runs out.
  const recordRest = async (deadlineMs: number) => {
    await recording;
    const failures: unknown[] = [];
    for (const usage of [...unrecorded.splice(0), nextUsage(true)]) {
      if (usage === null) {
        continue;
      }
      for (let failed = 0; ; failed += 1) {
        const outcome = await attempt(usage);
        if (outcome.recorded) {
          break;
        }
        const delayMs = backoffMs(CLOSED_RECORD_BACKOFF_MS, failed);
        if (clock.nowEpochMs() + delayMs >= deadlineMs) {
          failures.push(outcome.error);
          break;
        }
        await clock.sleep(delayMs, new AbortController().signal);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Usage of a realtime stream could not be recorded.");
    }
  };

  // `from` ended the stream; the ends that did not are closed, the client with its code if it can be.
  const end = (code: number, reason: string, from: "client" | "upstream" | "relay") => {
    if (closed) {
      return;
    }
    closed = true;
    if (from !== "upstream") {
      upstream.close(1000, "The stream ended.");
    }
    if (from !== "client") {
      client.close(sendableCloseCode(code), reason);
    }
    closing.abort();
    // Not awaited: recording that falls behind ends the stream from within the work this waits for.
    void recordRest(clock.nowEpochMs() + CLOSED_RECORD_BUDGET_MS).then(
      settle.resolve,
      settle.reject,
    );
  };

  client.onMessage((data) => {
    if (closed) {
      return;
    }
    if (typeof data !== "string") {
      // Refused audio is never sent on, so it is not counted either.
      if (
        audioMsOf(audioBytes + data.byteLength) - (clock.nowEpochMs() - openedAtMs) >
        MAX_AUDIO_AHEAD_MS
      ) {
        end(1008, "Audio arrives faster than it is spoken.", "relay");
        return;
      }
      audioBytes += data.byteLength;
      upstream.send(data);
      if (audioBytes - checkpointedBytes >= checkpointBytes) {
        checkpointedBytes = audioBytes;
        checkpoint();
      }
      return;
    }
    // Clients send audio and flush requests; Reson8 ignores anything else, so it goes no further.
    if (isFlushRequest(data)) {
      upstream.send(data);
    }
  });
  upstream.onMessage((data) => {
    if (!closed) {
      client.send(data);
    }
  });
  client.onClose((code, reason) => {
    end(code, reason, "client");
  });
  upstream.onClose((code, reason) => {
    end(code, reason, "upstream");
  });
  return finished;
}

function isFlushRequest(data: string): boolean {
  try {
    const message: unknown = JSON.parse(data);
    return (
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "flush_request"
    );
  } catch {
    return false;
  }
}

// Reson8's codes, such as 1013 to reconnect later, tell the client what to do; the codes only a
// runtime reports, such as 1006 for a dropped connection, cannot be sent, and become a failure.
function sendableCloseCode(code: number): number {
  return code >= 1000 && code <= 4999 && ![1004, 1005, 1006, 1015].includes(code) ? code : 1011;
}

/** The delay before retrying after `failures` failed attempts: the last delay repeats. */
function backoffMs(delaysMs: readonly number[], failures: number): number {
  return delaysMs[Math.min(failures, delaysMs.length - 1)];
}
