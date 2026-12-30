import { z } from "zod";

/**
 * What running an operation, tool, or integration action does, for callers choosing and ordering
 * calls. It mirrors MCP's tool annotations, where destructive and idempotent mean nothing for a
 * tool that only reads. Hints inform; permissions alone decide what may run.
 */
export const actionHintsSchema = z
  .lazy(() =>
    z.strictObject({
      effect: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("unstated") }),
        z.strictObject({ kind: z.literal("reads").describe("Changes nothing.") }),
        z.strictObject({
          kind: z.literal("writes"),
          destructive: z
            .boolean()
            .nullable()
            .describe("Whether it can overwrite, delete, or stop something; null when unstated."),
          idempotent: z
            .boolean()
            .nullable()
            .describe("Whether repeating the same call changes nothing more; null when unstated."),
        }),
      ]),
      external: z
        .boolean()
        .nullable()
        .describe("Whether it reaches systems outside the service; null when unstated."),
    }),
  )
  .meta({
    id: "ActionHints",
    description:
      "What running it does, as its provider states it. A third party's hints can be wrong, so they are not guarantees.",
  });

export type ActionHints = z.output<typeof actionHintsSchema>;

/**
 * The effects Leyway's own operations have. An operation that exists to start other work counts what
 * that can do. The events any change reports do not count, though routes may act on them: they would
 * make every write alike.
 */
export const ACTION_HINTS = {
  unstated: { effect: { kind: "unstated" }, external: null },
  reads: { effect: { kind: "reads" }, external: false },
  /** Each call adds something new, such as a message or a link. */
  adds: { effect: { kind: "writes", destructive: false, idempotent: false }, external: false },
  /** Brings something about once; repeating the call leaves it so. */
  ensures: { effect: { kind: "writes", destructive: false, idempotent: true }, external: false },
  /** Sets, replaces, or removes something; repeating the call leaves it so. */
  replaces: { effect: { kind: "writes", destructive: true, idempotent: true }, external: false },
  /** Can overwrite or remove something, and each call acts again. */
  changes: { effect: { kind: "writes", destructive: true, idempotent: false }, external: false },
} as const satisfies Record<string, ActionHints>;

export function reachingOutside(hints: ActionHints): ActionHints {
  return { ...hints, external: true };
}

/** The hints as one phrase, such as "Read-only; reaches outside systems", or null for none. */
export function describeActionHints({ effect, external }: ActionHints): string | null {
  const parts = [
    effect.kind === "reads" ? "read-only" : null,
    effect.kind === "writes"
      ? effect.destructive === null
        ? "writes"
        : effect.destructive
          ? "can overwrite, delete, or stop things"
          : "writes without overwriting or deleting"
      : null,
    effect.kind === "writes" && effect.idempotent ? "idempotent" : null,
    external ? "reaches outside systems" : null,
  ].filter((part) => part !== null);
  const text = parts.join("; ");
  return text === "" ? null : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
