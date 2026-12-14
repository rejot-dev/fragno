import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";

import type { DurableHookQueueEntry } from "@/fragno/durable-hooks";

type DurableHookStatus = DurableHookQueueEntry["status"];

/** Every status, in the order the queue's filter lists them: the ones that need attention first. */
export const DURABLE_HOOK_STATUSES = [
  "processing",
  "pending",
  "failed",
  "completed",
] as const satisfies readonly DurableHookStatus[];

// In UTC, the zone the server renders in, so hydration sees the same text; logs are in UTC too.
const timestampFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "long",
  timeZone: "UTC",
});

export const formatTimestamp = (value?: string | Date | null) => {
  if (!value) {
    return "";
  }
  return timestampFormat.format(value instanceof Date ? value : new Date(value));
};

export const formatPayload = (payload: unknown) => {
  if (payload === undefined) {
    return "";
  }
  if (payload === null) {
    return "null";
  }
  try {
    const serialized = JSON.stringify(payload, null, 2);
    return serialized ?? String(payload);
  } catch {
    return String(payload);
  }
};

export function durableHookStatusLabel(status: DurableHookStatus): string {
  switch (status) {
    case "processing":
      return "Processing";
    case "pending":
      return "Pending";
    case "failed":
      return "Failed";
    case "completed":
      return "Completed";
  }
  throw new Error("Unsupported durable hook status.");
}

export function durableHookStatusTone(status: DurableHookStatus): BackofficeStatusTone {
  switch (status) {
    case "processing":
      return "info";
    case "completed":
      return "live";
    case "failed":
      return "failed";
    case "pending":
      return "waiting";
  }
  throw new Error("Unsupported durable hook status.");
}
