/**
 * The landing page's headline and the paragraph under it, in white for the hero's dark band. The
 * page sets them, and Copywriting's tagline candidates render through it, so candidates are judged
 * in the hero's own type.
 */
export function LandingHeroCopy({
  headline,
  lede,
}: {
  headline: readonly [string, string];
  lede: string;
}) {
  return (
    <>
      {/* Set open rather than tight: near-natural spacing and a little air between the lines, in
        one white, so the heading reads calm over the photo. */}
      {/* From lg up, where the copy sits left, the "A"'s ink starts 0.011em right of its origin in
        this font, weight and tracking; the margin pulls it back so the heading's ink lines up with
        the paragraph below. */}
      <h1 className="mx-auto max-w-[1040px] font-heading text-[clamp(2.5rem,5.75vw,5rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance lg:mr-0 lg:-ml-[0.011em] lg:text-[76.5px]">
        {headline[0]}
        <br />
        {headline[1]}
      </h1>
      {/* A size between body and heading, with room between its lines, in a white a little softer
        than the heading's so the heading leads. */}
      <p className="mx-auto mt-space-300 max-w-[36rem] text-[clamp(1.125rem,1.7vw,1.375rem)] leading-[1.65] text-pretty text-white/88 lg:mx-0">
        {lede}
      </p>
    </>
  );
}
