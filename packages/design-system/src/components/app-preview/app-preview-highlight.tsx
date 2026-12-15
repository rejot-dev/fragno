import type { ReactNode } from "react";

/**
 * Points at part of a preview: a ring around `children`, with the rest of the screen blurred
 * behind it (components.css). Hovering the screen clears the blur, leaving the ring, so the reader
 * can see the rest. Previews are pictures, so the frame's label must say what the highlight points
 * at. Neither the ring nor the blur moves the content, so a highlighted screen lays out exactly like
 * the plain one.
 */
export function AppPreviewHighlight({ children }: { children: ReactNode }) {
  return (
    <div data-preview-highlight className="relative">
      {children}
      {/* Above the screen's gloss (z-30) and shades (z-40). In a soft tint of the page's ink,
          which reads in either theme. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-space-150 z-50 rounded-[14px] ring-[1.5px] ring-[color-mix(in_srgb,var(--bo-fg)_35%,transparent)]"
      />
    </div>
  );
}
