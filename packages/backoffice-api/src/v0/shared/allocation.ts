import { z } from "zod";

/**
 * Who, inside the ledger that pays for it, a unit of work's usage is for. Allocation never changes
 * which ledger pays: that is always the execution scope's root owner. It labels the usage so the
 * app that started the work can report what each of its customers, and each of its tasks, cost.
 *
 * An app allocates the work of its own requests, under its own app ID, by sending
 * `BACKOFFICE_ALLOCATION_HEADER`. Every unit of work that follows inherits it unchanged: events,
 * the workflows and agent turns they start, and the codemode, model calls, and subagents those
 * run. Nothing else can set or change it, so an agent or a guest program cannot relabel usage.
 *
 * `paths` places the work in one or more trees the app defines, each under an axis it names: a
 * path's segments run from the coarsest to the finest, such as
 * `{ client: [clientId, projectId, taskId] }`, and usage rolls up along each path's prefixes. Axes
 * are independent ways of grouping the same usage, such as by client and by person. An allocation
 * need not name every axis the app uses, so an axis totals the usage of the allocations that named
 * it, not all of the app's, and totals across axes count usage more than once.
 */
export type BackofficeAllocation =
  | { kind: "unallocated" }
  | { kind: "app"; appId: string; paths: BackofficeAllocationPaths };

/** An allocation's path on each of its axes. */
export type BackofficeAllocationPaths = Readonly<Record<string, readonly string[]>>;

export const BACKOFFICE_ALLOCATION_MAX_AXES = 4;
export const BACKOFFICE_ALLOCATION_MAX_SEGMENTS = 8;
/**
 * The most characters an allocation's paths take as JSON. Every event, hook, agent turn, and queued
 * message the work starts stores a copy, which the axis and segment limits alone let reach 6 KB.
 */
export const BACKOFFICE_ALLOCATION_MAX_LENGTH = 1024;

export const UNALLOCATED: BackofficeAllocation = { kind: "unallocated" };

/** The header an installed app sends to allocate the work of its request. */
export const BACKOFFICE_ALLOCATION_HEADER = "leyway-allocation";

/**
 * A path segment. Opaque identifiers only: allocations are copied into ledgers that outlive what
 * they name, so they must not carry names, emails, or other personal data. Ledgers join a path's
 * segments with a control character, which segments therefore cannot hold.
 */
export const backofficeAllocationSegmentSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[A-Za-z0-9._:/-]+$/u,
    "Allocation segments are opaque identifiers: letters, digits, and . _ : / -.",
  );

/** An axis an app groups its usage by, such as `client` or `person`. */
export const backofficeAllocationAxisSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/u, "Allocation axes are lowercase letters, digits, and -.");

const allocationPathsSchema = z
  .record(
    backofficeAllocationAxisSchema,
    z.array(backofficeAllocationSegmentSchema).min(1).max(BACKOFFICE_ALLOCATION_MAX_SEGMENTS),
  )
  .refine(
    (paths) => Object.keys(paths).length <= BACKOFFICE_ALLOCATION_MAX_AXES,
    `An allocation has at most ${BACKOFFICE_ALLOCATION_MAX_AXES} axes.`,
  );

/** What an app asks to allocate its request's work to; Backoffice adds the app's ID. */
export const backofficeAllocationRequestSchema = z.strictObject({
  paths: allocationPathsSchema.refine(
    (paths) => JSON.stringify(paths).length <= BACKOFFICE_ALLOCATION_MAX_LENGTH,
    `An allocation's paths take at most ${BACKOFFICE_ALLOCATION_MAX_LENGTH} characters as JSON.`,
  ),
});

export type BackofficeAllocationRequest = z.infer<typeof backofficeAllocationRequestSchema>;

export const backofficeAllocationSchema: z.ZodType<BackofficeAllocation> = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({ kind: z.literal("unallocated") }),
    z.strictObject({
      kind: z.literal("app"),
      appId: z.string().min(1),
      paths: allocationPathsSchema,
    }),
  ],
);

/**
 * An allocation as stored with work. Work recorded before allocations existed has none, and work
 * allocated before allocations were paths has `dimensions` instead: both are unallocated.
 */
export const storedBackofficeAllocationSchema = z.preprocess(
  (value) =>
    value === null || value === undefined || (typeof value === "object" && "dimensions" in value)
      ? UNALLOCATED
      : value,
  backofficeAllocationSchema,
);

export function backofficeAllocationsEqual(
  left: BackofficeAllocation,
  right: BackofficeAllocation,
): boolean {
  if (left.kind === "unallocated" || right.kind === "unallocated") {
    return left.kind === right.kind;
  }
  const axes = Object.keys(left.paths);
  return (
    left.appId === right.appId &&
    axes.length === Object.keys(right.paths).length &&
    axes.every((axis) => {
      const leftPath = left.paths[axis];
      const rightPath = right.paths[axis];
      return (
        rightPath !== undefined &&
        leftPath.length === rightPath.length &&
        leftPath.every((segment, index) => segment === rightPath[index])
      );
    })
  );
}
