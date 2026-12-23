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
      <path d="M9 2v5M15 2v5" />
      <path d="M6 7h12v3a6 6 0 0 1-12 0z" />
      <path d="M12 16v6" />
    </svg>
  );
}
