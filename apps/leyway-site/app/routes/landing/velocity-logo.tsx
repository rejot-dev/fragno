/**
 * Velocity's wordmark, for the landing page's agency partner: their name in capitals, at a medium
 * weight and spaced wide, as their own site sets it, in the page's ink, so it sits on any surface.
 * Their face is not one we ship, so the name is set in our sans. It is Velocity's mark, so it lives
 * with the app rather than in the published design system. Decorative: the link around it carries
 * the name. Sized by its parent's font size, so each place sets how large it shows.
 */
export function VelocityLogo() {
  return (
    <span
      aria-hidden="true"
      // Trimmed to cap height and baseline, so the name centers in a button.
      className="block font-medium tracking-[0.19em] text-[var(--bo-fg)] uppercase [text-box:trim-both_cap_alphabetic]"
    >
      Velocity
    </span>
  );
}
