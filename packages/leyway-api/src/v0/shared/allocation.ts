import { z } from "zod";

/**
 * Who, inside the ledger that pays for it, a unit of work's usage is for. Allocation never changes
 * which ledger pays: that is always the execution scope's root owner. It labels the usage so its
 * owners, the app that started the work and Backoffice itself, can report what each of their
 * customers, tasks, or workflows cost.
 *
 * Each owner labels under its own key, so none relabels another's usage:
 * - `app:<appId>`: an installed app, for the work of its own requests, by sending
 *   `BACKOFFICE_ALLOCATION_HEADER`.
 * - `backoffice`: Backoffice, such as the workflow a run belongs to.
 *
 * Every unit of work that follows inherits the allocation: events, the workflows and agent turns
 * they start, and the codemode, model calls, and subagents those run. Only Backoffice adds to it,
 * under its own key; an agent or a guest program cannot relabel usage.
 *
 * An owner's paths place the work in one or more trees the owner defines, each under an axis it
 * names: a path's segments run from the coarsest to the finest, such as
 * `{ client: [clientId, projectId, taskId] }`, and usage rolls up along each path's prefixes. Axes
 * are independent ways of grouping the same usage, such as by client and by person. An allocation
 * need not name every axis an owner uses, so an axis totals the usage of the allocations that named
 * it, not all of the owner's, and totals across axes count usage more than once. Work no owner
 * labelled is unallocated: `{}`.
 */
export type BackofficeAllocation = Readonly<
  Partial<Record<BackofficeAllocationOwner, BackofficeAllocationPaths>>
>;

/** Who labels usage: an installed app, or Backoffice. */
export type BackofficeAllocationOwner = `app:${string}` | "backoffice";

/** An allocation's path on each of its owner's axes. */
export type BackofficeAllocationPaths = Readonly<Record<string, readonly string[]>>;

export const BACKOFFICE_ALLOCATION_MAX_AXES = 4;
export const BACKOFFICE_ALLOCATION_MAX_SEGMENTS = 8;
/**
 * The most characters an app's allocation paths take as JSON. Every event, hook, agent turn, and
 * queued message the work starts stores a copy, which the axis and segment limits alone let reach
 * 6 KB.
 */
export const BACKOFFICE_ALLOCATION_MAX_LENGTH = 1024;

export const UNALLOCATED: BackofficeAllocation = {};

/** The header an installed app sends to allocate the work of its request. */
export const BACKOFFICE_ALLOCATION_HEADER = "leyway-allocation";

/** The key an installed app's labels are under. */
export function backofficeAppAllocationOwner(appId: string): `app:${string}` {
  return `app:${appId}`;
}

/**
 * A path segment an app sends. Opaque identifiers only: allocations are copied into ledgers that
 * outlive what they name, so they must not carry names, emails, or other personal data.
 */
export const backofficeAllocationSegmentSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[A-Za-z0-9._:/-]+$/u,
    "Allocation segments are opaque identifiers: letters, digits, and . _ : / -.",
  );

// Ledgers join a path's parts with a control character, so parts hold only the space and above.
// Without the `u` flag, which the app owner's template drops, so it matches by UTF-16 code unit.
const NO_CONTROL_CHARACTERS = /^[ -\uffff]+$/;

/** A segment of any owner, such as the path of the workflow file Backoffice labels a run with. */
const trackedSegmentSchema = z.string().min(1).max(1024).regex(NO_CONTROL_CHARACTERS);

/** An axis an owner groups its usage by, such as `client` or `person`. */
export const backofficeAllocationAxisSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/u, "Allocation axes are lowercase letters, digits, and -.");

function allocationPathsSchema(segment: z.ZodType<string>) {
  return z
    .record(
      backofficeAllocationAxisSchema,
      z.array(segment).min(1).max(BACKOFFICE_ALLOCATION_MAX_SEGMENTS),
    )
    .refine(
      (paths) => Object.keys(paths).length <= BACKOFFICE_ALLOCATION_MAX_AXES,
      `An allocation has at most ${BACKOFFICE_ALLOCATION_MAX_AXES} axes.`,
    );
}

/** What an app asks to allocate its request's work to; Backoffice files it under the app's ID. */
export const backofficeAllocationRequestSchema = z.strictObject({
  paths: allocationPathsSchema(backofficeAllocationSegmentSchema).refine(
    (paths) => JSON.stringify(paths).length <= BACKOFFICE_ALLOCATION_MAX_LENGTH,
    `An allocation's paths take at most ${BACKOFFICE_ALLOCATION_MAX_LENGTH} characters as JSON.`,
  ),
});

export type BackofficeAllocationRequest = z.infer<typeof backofficeAllocationRequestSchema>;

const allocationOwnerSchema = z.union([
  z.literal("backoffice"),
  z.templateLiteral(["app:", z.string().regex(NO_CONTROL_CHARACTERS)]),
]);

/**
 * A node of an owner's tree on one axis, as Backoffice reads it: `[]` is the axis's root. Its
 * segments follow the rules of any owner's, so it is a node a ledger can hold.
 */
export const backofficeAllocationNodeSchema = z.strictObject({
  owner: allocationOwnerSchema,
  axis: backofficeAllocationAxisSchema,
  path: z.array(trackedSegmentSchema).max(BACKOFFICE_ALLOCATION_MAX_SEGMENTS),
});

export const backofficeAllocationSchema: z.ZodType<BackofficeAllocation> = z.partialRecord(
  allocationOwnerSchema,
  allocationPathsSchema(trackedSegmentSchema),
);

/**
 * An allocation as stored with work, in any shape it was ever stored in, read as today's:
 * - none, for work recorded before allocations existed, and `dimensions`, for work allocated
 *   before allocations were paths: unallocated;
 * - `{ kind: "unallocated" }` and `{ kind: "app", appId, paths }`, for work allocated before
 *   Backoffice labelled usage too.
 */
export const storedBackofficeAllocationSchema = z.preprocess((value) => {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "object" && "dimensions" in value)
  ) {
    return UNALLOCATED;
  }
  if (typeof value === "object" && "kind" in value) {
    const stored = value as
      | { kind: "unallocated" }
      | { kind: "app"; appId: string; paths: unknown };
    return stored.kind === "app"
      ? { [backofficeAppAllocationOwner(stored.appId)]: stored.paths }
      : UNALLOCATED;
  }
  return value;
}, backofficeAllocationSchema);

function pathsEqual(left: BackofficeAllocationPaths, right: BackofficeAllocationPaths): boolean {
  const axes = Object.keys(left);
  return (
    axes.length === Object.keys(right).length &&
    axes.every((axis) => {
      const leftPath = left[axis];
      const rightPath = right[axis];
      return (
        rightPath !== undefined &&
        leftPath.length === rightPath.length &&
        leftPath.every((segment, index) => segment === rightPath[index])
      );
    })
  );
}

export function backofficeAllocationsEqual(
  left: BackofficeAllocation,
  right: BackofficeAllocation,
): boolean {
  const owners = Object.keys(left) as BackofficeAllocationOwner[];
  return (
    owners.length === Object.keys(right).length &&
    owners.every((owner) => {
      const rightPaths = right[owner];
      return rightPaths !== undefined && pathsEqual(left[owner]!, rightPaths);
    })
  );
}
