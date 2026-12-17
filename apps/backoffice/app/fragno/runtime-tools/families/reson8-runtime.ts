import { createRouteCaller } from "@fragno-dev/core/api";
import type { Reson8RealtimeTicket } from "@leyway/api/v0/reson8";
import type { BackofficeAllocation } from "@leyway/api/v0/shared/allocation";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  reson8PrerecordedTranscriptionSchema,
  type Reson8PrerecordedTranscription,
} from "@fragno-dev/reson8-fragment";

import type { UsageBilling } from "@/fragno/billing/usage-billing";
import type { Reson8Fragment } from "@/fragno/reson8";
import {
  RESON8_MODEL,
  reson8AudioCostNanoEur,
  reson8AudioMeasurements,
} from "@/fragno/reson8-usage";

import { isSuccessStatus, throwOnRouteRuntimeError } from "../runtime-errors";

export type Reson8Runtime = {
  transcribePrerecorded(args: {
    audio: ArrayBuffer | ArrayBufferView;
    query: Record<string, string>;
  }): Promise<Reson8PrerecordedTranscription>;
  createRealtimeTicket(): Promise<Reson8RealtimeTicket>;
};

/**
 * Reson8 under the platform key. Transcriptions are attributed to their scope's root owner, as are
 * the realtime streams a ticket opens, which Backoffice relays and bills as they run.
 */
export function createReson8Runtime({
  reson8,
  scope,
  allocation,
  billing,
  issueRealtimeTicket,
  nowEpochMs,
}: {
  reson8: Reson8Fragment;
  scope: BackofficeContextScope;
  allocation: BackofficeAllocation;
  billing: UsageBilling;
  issueRealtimeTicket: () => Promise<Reson8RealtimeTicket>;
  nowEpochMs: () => number;
}): Reson8Runtime {
  // In-process, so the request carries no caller headers for the fragment to prefer over its key.
  const callRoute = createRouteCaller<Reson8Fragment>({
    baseUrl: "https://reson8.internal",
    mountRoute: "/api/reson8",
    fetch: (request) => reson8.handler(request),
  });

  return {
    async transcribePrerecorded({ audio, query }) {
      // Reson8 reports the audio's duration, which it bills, only with timestamps.
      const response = await callRoute("POST", "/speech-to-text/prerecorded", {
        body: audio,
        query: { ...query, model: RESON8_MODEL, include_timestamps: "true" },
        headers: { "content-type": "application/octet-stream" },
      });
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return throwOnRouteRuntimeError(response, {
          runtimeLabel: "Reson8",
          label: "reson8.prerecorded.transcribe",
        });
      }
      const transcription = reson8PrerecordedTranscriptionSchema.parse(response.data);
      // Asked for with timestamps, Reson8 reports the audio's whole duration, silence included.
      if (transcription.duration_ms === undefined) {
        throw new Error(
          "RESON8_INVALID_RESPONSE: Reson8 reported no duration for the transcribed audio.",
        );
      }
      if (billing.kind === "customer") {
        const audioMs = Math.round(transcription.duration_ms);
        await billing.recordEvent(
          {
            id: `reson8-prerecorded:${crypto.randomUUID()}`,
            scope,
            allocation,
            source: "reson8",
            eventType: "prerecorded.transcribed",
            occurredAt: new Date(nowEpochMs()).toISOString(),
            measurements: [
              { meter: "transcription.requests", unit: "request", quantity: 1 },
              ...reson8AudioMeasurements({
                audioMs,
                // Reson8 bills by the started second.
                costNanoEur: reson8AudioCostNanoEur("prerecorded", Math.ceil(audioMs / 1_000)),
              }),
            ],
            metadata: { model: RESON8_MODEL },
          },
          { propagationContext: null },
        );
      }
      return query.include_timestamps === "true" ? transcription : withoutTimestamps(transcription);
    },
    createRealtimeTicket: issueRealtimeTicket,
  };
}

/** The transcription as asked for when the caller wanted no timestamps. */
function withoutTimestamps({
  start_ms: _start,
  duration_ms: _duration,
  words,
  ...transcription
}: Reson8PrerecordedTranscription): Reson8PrerecordedTranscription {
  return words === undefined
    ? transcription
    : {
        ...transcription,
        words: words.map(({ start_ms: _wordStart, duration_ms: _wordDuration, ...word }) => word),
      };
}
