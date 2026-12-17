import { BACKOFFICE_TRANSCRIPTION_METERS } from "@leyway/api/v0/billing";

import type { BillingMeasurementInput } from "@/fragno/billing/contracts";

/**
 * The model Backoffice transcribes with, so it knows the price it records. Unasked, Reson8 would
 * pick `resonant-1`, which it does not list a price for.
 */
export const RESON8_MODEL = "rumble-2";

/**
 * Reson8's list price for `rumble-2` on its Launch plan, in nano-EUR per hour of audio, which it
 * bills by the second: €0.16 prerecorded and €0.24 realtime. What clients pay is decided from the
 * cost recorded at this price, later.
 */
const NANO_EUR_PER_HOUR = { prerecorded: 160_000_000, realtime: 240_000_000 } as const;

export type Reson8TranscriptionMode = keyof typeof NANO_EUR_PER_HOUR;

/** What `seconds` of audio cost at Reson8's price, rounded up to a whole nano-EUR. */
export function reson8AudioCostNanoEur(mode: Reson8TranscriptionMode, seconds: number): number {
  return Math.ceil((seconds * NANO_EUR_PER_HOUR[mode]) / 3_600);
}

/** The measurements of transcribed audio: its duration, and its cost at Reson8's price. */
export function reson8AudioMeasurements(input: {
  audioMs: number;
  costNanoEur: number;
}): BillingMeasurementInput[] {
  return [
    { meter: BACKOFFICE_TRANSCRIPTION_METERS.audio, unit: "millisecond", quantity: input.audioMs },
    { meter: BACKOFFICE_TRANSCRIPTION_METERS.cost, unit: "nano-eur", quantity: input.costNanoEur },
  ];
}
