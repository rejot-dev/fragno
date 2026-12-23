/**
 * Agents, as a navigation icon: two agent faces, one in front of the other, because a workspace
 * has many. Drawn on Feather's 24px grid with its round stroke, so it sits among Feather icons.
 */
export function AgentsIcon({ className, strokeWidth }: { className: string; strokeWidth: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* The face behind shows only where the front one does not cover it. */}
      <path d="M16 8V6a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h2" />
      <rect x="8" y="8" width="14" height="14" rx="4" />
      <path d="M13 13v2M17 13v2" />
    </svg>
  );
}
