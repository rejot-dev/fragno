/**
 * The pointer of someone using the app, its fingertip resting on the middle of what it points at:
 * place it in a relatively positioned box around that. It is the hand a pointer turns into over
 * something to press, since previews only point at what they are about to press. It glides in from
 * below, and dips while `pressed` (components.css).
 */
export function AppPreviewPointer({ pressed }: { pressed: boolean }) {
  return (
    // The view box holds the whole hand, at a pixel per unit, since its drop shadow clips whatever
    // lies outside it. The fingertip lies 5.4px in from its left edge, so the box sits that far left
    // of the middle.
    <svg
      aria-hidden="true"
      viewBox="0.6 0.6 17 21"
      className={`app-preview-pointer pointer-events-none absolute top-1/2 left-[calc(50%-5.4px)] z-50 h-[21px] w-[17px] drop-shadow-sm ${pressed ? "app-preview-pointer-pressed" : ""}`}
    >
      <path
        d="M6 1.5c1 0 1.7.7 1.7 1.7V9v-.3c0-.9.7-1.5 1.6-1.5s1.6.6 1.6 1.5v.8c0-.9.7-1.5 1.5-1.5s1.5.6 1.5 1.5v.8c0-.8.7-1.4 1.4-1.4s1.4.6 1.4 1.4V15c0 3.3-2.4 5.5-5.6 5.5H9.4c-2 0-3.3-.8-4.5-2.4l-3.3-4.6c-.5-.7-.4-1.6.3-2.1s1.6-.4 2.1.3l.3.6V3.2c0-1 .7-1.7 1.7-1.7z"
        fill="white"
        stroke="black"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M7.7 9v3M10.9 9.5v2.5M13.9 10.3v2"
        fill="none"
        stroke="black"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  );
}
