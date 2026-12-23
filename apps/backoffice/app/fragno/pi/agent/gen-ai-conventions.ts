import type { StopReason } from "@earendil-works/pi-ai";

/** Pi's provider IDs that differ from the GenAI conventions' provider names. */
const providerNames: Partial<Record<string, string>> = {
  // Pi's `google` provider calls generativelanguage.googleapis.com.
  google: "gcp.gemini",
};

/**
 * The conventions take provider-reported finish reasons; pi reports only its normalized stop
 * reason, so each maps to its closest conventional reason. A pending or deferred response has not
 * finished.
 */
const finishReasons: Record<StopReason, string | null> = {
  stop: "stop",
  length: "length",
  toolUse: "tool_call",
  error: "error",
  aborted: "interrupted",
  pending: null,
  deferred: null,
};

/** The OpenTelemetry GenAI semantic conventions' name for one of pi's providers. */
export function genAiProviderName(provider: string): string {
  return providerNames[provider] ?? provider;
}

export function genAiFinishReasons(stop: StopReason): [string] | null {
  const reason = finishReasons[stop];
  return reason === null ? null : [reason];
}
