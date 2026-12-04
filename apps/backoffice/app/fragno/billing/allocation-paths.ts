import type { BackofficeAllocation } from "@fragno-dev/backoffice-api/v0/shared/allocation";

/**
 * Joins a tracked path's parts: the app's ID, an axis, and its segments. Segments, axes, and app
 * IDs never hold it, nor any character below the space that ends a node's range.
 */
const ALLOCATION_PATH_SEPARATOR = "\u001f";

/** Sorts after the separator and before every character a part may hold. */
const ALLOCATION_PATH_RANGE_END = " ";

/**
 * A node of an app's tree on one axis, as tracked: its path, from the app's root through the axis
 * and the node's segments, and its depth, its number of segments. Apps are the only owners that
 * label usage so far; the `app:` root keeps the paths of other owners, such as Backoffice's own
 * axes, from ever colliding with an app's ID.
 */
type AllocationTrackerNode = { path: string; depth: number };

function trackerNode(appId: string, axis: string, segments: readonly string[]) {
  return {
    path: [`app:${appId}`, axis, ...segments].join(ALLOCATION_PATH_SEPARATOR),
    depth: segments.length,
  };
}

/**
 * The nodes an allocation's usage adds to: on each axis, every prefix of its path, from the axis's
 * root to the path itself, so each node totals everything under it. Unallocated usage adds to
 * none.
 */
export function allocationTrackerNodes(allocation: BackofficeAllocation): AllocationTrackerNode[] {
  if (allocation.kind === "unallocated") {
    return [];
  }
  return Object.entries(allocation.paths).flatMap(([axis, segments]) =>
    Array.from({ length: segments.length + 1 }, (_, depth) =>
      trackerNode(allocation.appId, axis, segments.slice(0, depth)),
    ),
  );
}

/**
 * A node, and the range of tracked paths its children are in, with the node itself: they and the
 * rest of its descendants sort after its path and before `end`, and only the children are one
 * deeper.
 */
export function allocationNodeRange(input: {
  appId: string;
  axis: string;
  path: readonly string[];
}): AllocationTrackerNode & { end: string } {
  const node = trackerNode(input.appId, input.axis, input.path);
  return { ...node, end: `${node.path}${ALLOCATION_PATH_RANGE_END}` };
}

/** The last segment of a child's tracked path. */
export function lastAllocationSegment(path: string): string {
  return path.slice(path.lastIndexOf(ALLOCATION_PATH_SEPARATOR) + 1);
}
