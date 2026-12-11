/**
 * The pointer of someone using the app, resting on the middle of what it points at: place it in a
 * relatively positioned box around that. It glides in from below, and dips while `pressed`
 * (components.css).
 */
export function AppPreviewPointer({ pressed }: { pressed: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 20"
      className={`app-preview-pointer pointer-events-none absolute top-1/2 left-1/2 z-50 h-6 w-5 drop-shadow-sm ${pressed ? "app-preview-pointer-pressed" : ""}`}
    >
      <path
        d="M1 1v15.5l4-3.6 2.6 5.8 2.6-1.2-2.6-5.7H13z"
        fill="white"
        stroke="black"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
