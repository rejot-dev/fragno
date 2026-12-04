import type {
  BackofficeAllocation,
  BackofficeAllocationOwner,
  BackofficeAllocationPaths,
} from "@fragno-dev/backoffice-api/v0/shared/allocation";

/**
 * Joins a tracked path's parts: its owner, an axis, and its segments. No part holds it, nor any
 * character below the space that ends a node's range.
 */
const ALLOCATION_PATH_SEPARATOR = "\u001f";

/** Sorts after the separator and before every character a part may hold. */
const ALLOCATION_PATH_RANGE_END = " ";

/**
 * A node of an owner's tree on one axis, as tracked: its path, from the owner, such as `app:books`
 * or `backoffice`, through the axis and the node's segments, and its depth, its number of
 * segments. Owners' keys never collide: apps' all start with `app:`.
 */
type AllocationTrackerNode = { path: string; depth: number };

function trackerNode(
  owner: BackofficeAllocationOwner,
  axis: string,
  segments: readonly string[],
): AllocationTrackerNode {
  return {
    path: [owner, axis, ...segments].join(ALLOCATION_PATH_SEPARATOR),
    depth: segments.length,
  };
}

/**
 * The nodes an allocation's usage adds to: for each owner, on each of its axes, every prefix of
 * its path, from the axis's root to the path itself, so each node totals everything under it.
 * Unallocated usage adds to none.
 */
export function allocationTrackerNodes(allocation: BackofficeAllocation): AllocationTrackerNode[] {
  return (
    Object.entries(allocation) as [BackofficeAllocationOwner, BackofficeAllocationPaths][]
  ).flatMap(([owner, paths]) =>
    Object.entries(paths).flatMap(([axis, segments]) =>
      Array.from({ length: segments.length + 1 }, (_, depth) =>
        trackerNode(owner, axis, segments.slice(0, depth)),
      ),
    ),
  );
}

/**
 * A node, and the range of tracked paths its children are in, with the node itself: they and the
 * rest of its descendants sort after its path and before `end`, and only the children are one
 * deeper.
 */
export function allocationNodeRange(input: {
  owner: BackofficeAllocationOwner;
  axis: string;
  path: readonly string[];
}): AllocationTrackerNode & { end: string } {
  const node = trackerNode(input.owner, input.axis, input.path);
  return { ...node, end: `${node.path}${ALLOCATION_PATH_RANGE_END}` };
}

/** The owner and axis a tree's root is of, from its tracked path. */
export function allocationRoot(path: string): {
  owner: BackofficeAllocationOwner;
  axis: string;
} {
  const [owner, axis] = path.split(ALLOCATION_PATH_SEPARATOR);
  // Only allocations name tracked paths, so the first part is an owner's key.
  return { owner: owner as BackofficeAllocationOwner, axis };
}

/** The last segment of a child's tracked path. */
export function lastAllocationSegment(path: string): string {
  return path.slice(path.lastIndexOf(ALLOCATION_PATH_SEPARATOR) + 1);
}
