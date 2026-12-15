import type { ReactNode } from "react";

import { LandingCases } from "./cases";
import { LandingGetStarted, type LandingCustomerId } from "./get-started";
import { LandingClosing } from "./hero";
import { LandingHowItWorks } from "./how-it-works";
import { LandingColumn as Column } from "./landing-section";
import { LandingPricing } from "./pricing";

/**
 * The homepage after its hero, in reading order: how it works, the two ways to start, example
 * businesses running on it, the plans, and the point of view it closes on. The agents-write, partners, audit
 * trail, and tools sections are off the page for now.
 */
export function LandingHomeSections({
  customerLogos,
  velocityMark,
}: {
  /** The logos of the businesses running on Leyway, by URL, for the get-started section. */
  customerLogos: Record<LandingCustomerId, string>;
  /** The agency partner's wordmark, for the get-started section. */
  velocityMark: ReactNode;
}) {
  return (
    <>
      {/* Right under the dashboard demo, how the product works, step by step. Closer than a
          section apart: without a heading, the panels' own top padding already adds to the gap. */}
      <div className="mt-space-600">
        <LandingHowItWorks />
      </div>
      {/* Then the two ways to start: alone in the app, or with the agency partner. As far below the
          how-it-works panels as they sit below the preview, so the panels' own padding and this
          margin leave them centered between the two. */}
      <div className="mt-space-600">
        <LandingGetStarted customerLogos={customerLogos} velocityMark={velocityMark} />
      </div>
      {/* The header's Product link lands here; the margin keeps it clear of the sticky header. */}
      <div id="product" className="scroll-mt-16 pt-section">
        <LandingCases />
      </div>
      {/* The plans, a section below the cases. The header can link here; the margin keeps it clear of
          the sticky header. */}
      <div id="pricing" className="scroll-mt-16 pt-section">
        <LandingPricing />
      </div>
      {/* The page closes on a plain light gray, with the light theme's ink in both themes, so the
          footer's dark gray below reads as the page's end. It clips the closing's watermark at its edges. */}
      <div className="mt-section overflow-hidden bg-[var(--bo-stone)] py-section text-[#111827] [--bo-bg:var(--bo-stone)] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <Column>
          <LandingClosing />
        </Column>
      </div>
    </>
  );
}
