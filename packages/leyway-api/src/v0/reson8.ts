import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { ACTION_HINTS, reachingOutside } from "./shared/action-hints";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";

/** The audio stays in the workspace; callers name the file rather than sending its bytes. */
export const reson8TranscribeInputSchema = z.object({
  path: z.string().trim().min(1).describe("Audio file in the workspace, e.g. /workspace/call.wav"),
  encoding: z
    .enum(["auto", "pcm_s16le"])
    .optional()
    .describe("pcm_s16le for raw PCM; auto detects containers such as WAV"),
  sampleRate: z.number().int().positive().optional().describe("Sample rate of raw PCM audio"),
  channels: z.number().int().positive().optional().describe("Channel count of raw PCM audio"),
  customModelId: z.string().trim().min(1).optional(),
  includeTimestamps: z.boolean().optional(),
  includeWords: z.boolean().optional(),
  includeConfidence: z.boolean().optional(),
});

const reson8WordSchema = z.object({
  text: z.string(),
  start_ms: z.number().optional(),
  duration_ms: z.number().optional(),
  confidence: z.number().optional(),
});

const reson8TranscriptionSchema = z.object({
  text: z.string(),
  start_ms: z.number().optional(),
  duration_ms: z.number().optional(),
  words: z.array(reson8WordSchema).optional(),
});

/**
 * What a realtime stream's audio is: raw 16-bit little-endian PCM, whose length gives the audio's
 * duration, which Backoffice bills; Reson8's other options pass through. The model is Backoffice's.
 */
export const reson8RealtimeStreamQuerySchema = z.object({
  encoding: z.literal("pcm_s16le"),
  sample_rate: z.coerce.number().int().min(8_000).max(48_000),
  channels: z.coerce.number().int().min(1).max(2),
  custom_model_id: z.string().trim().min(1).nullable().default(null),
  include_interim: z.stringbool().default(false),
  include_timestamps: z.stringbool().default(false),
  include_words: z.stringbool().default(false),
  include_confidence: z.stringbool().default(false),
});
export type Reson8RealtimeStreamQuery = z.output<typeof reson8RealtimeStreamQuerySchema>;

export const reson8RealtimeTicketSchema = z.object({
  ticket: z.string().min(1),
  expiresAt: z.iso.datetime(),
});
export type Reson8RealtimeTicket = z.output<typeof reson8RealtimeTicketSchema>;

export const reson8Operations = {
  "reson8.prerecorded.transcribe": {
    description: "Transcribe a prerecorded audio file from the workspace with Reson8.",
    hints: reachingOutside(ACTION_HINTS.reads),
    permissions: [BACKOFFICE_PERMISSION.reson8.transcribe, BACKOFFICE_PERMISSION.upload.read],
    input: reson8TranscribeInputSchema,
    output: reson8TranscriptionSchema,
  },
  "reson8.realtime.ticket": {
    description:
      "A ticket that opens the `reson8.realtime.stream` WebSocket in this scope, with your permissions, as the `ticket` query parameter instead of a bearer credential: for an app's browser, which cannot send WebSocket headers. Connect within a minute; the socket stays open after the ticket expires. An app's ticket opens the socket only from its registered origins. The stream relays Reson8's realtime transcription: send audio as binary frames of raw 16-bit little-endian PCM (query `encoding=pcm_s16le`, `sample_rate`, and `channels`) and `{\"type\":\"flush_request\"}` text frames, and read Reson8's transcript messages. Backoffice records the audio's duration and its cost at Reson8's price, in euros, for the scope's owner and the allocation the ticket was asked with.",
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.reson8.transcribe],
    input: z.void(),
    output: reson8RealtimeTicketSchema,
  },
} satisfies Record<string, BackofficeApiOperation>;
