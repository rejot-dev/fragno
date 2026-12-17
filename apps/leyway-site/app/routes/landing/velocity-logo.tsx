/**
 * Velocity's wordmark, for the landing page's agency partner: a triangle and the name, all in the
 * page's ink, so it sits on any surface. Their display face is not one we ship, so the name is set
 * in our sans at its heaviest weight. It is Velocity's mark, so it lives with the app rather than in
 * the published design system. Decorative: the link around it carries the name.
 */
export function VelocityLogo() {
  return (
    <span
      aria-hidden="true"
      className="flex items-center gap-space-100 text-lg font-extrabold tracking-[-0.02em] text-[var(--bo-fg)]"
    >
      <span className="block size-3 bg-current [clip-path:polygon(0_0,100%_0,50%_100%)]" />
      {/* Trimmed to cap height and baseline, so the name centers on the triangle and in a button. */}
      <span className="[text-box:trim-both_cap_alphabetic]">Velocity</span>
    </span>
  );
}
