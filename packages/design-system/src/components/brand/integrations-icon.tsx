/**
 * Integrations, as a navigation icon: a two-pronged plug on its cable, because an integration is a
 * tool plugged into Leyway. Drawn on Feather's 24px grid with its
 * round stroke, so it sits among Feather icons.
 */
export function IntegrationsIcon({
  className,
  strokeWidth,
}: {
  className: string;
  strokeWidth: number;
}) {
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
      {/* As wide as Feather's own icons, so it lines up with them before a label. */}
      <path d="M8 2v5M16 2v5" />
      <path d="M4 7h16v3a8 8 0 0 1-16 0z" />
      <path d="M12 18v4" />
    </svg>
  );
}
