import type { ReactNode } from "react";

import { LandingCustomerLogos, type LandingCustomerId } from "./customers";
import { LandingClosing } from "./hero";
import { LandingHowItWorks } from "./how-it-works";
import { type LandingIntegration, LandingIntegrations } from "./integrations";
import { LandingColumn as Column } from "./landing-section";
import { LandingPricing } from "./pricing";
import { LandingWorkflows } from "./workflows";

/**
 * The homepage after its hero, in reading order: the customers' logos, the integrations, how it
 * works, building workflows, the plans with the agency partner under them, and the point of view it
 * closes on.
 * The cases, agents-write, partners, audit trail, and tools sections are off the page for now.
 */
export function LandingHomeSections({
  preview,
  customerLogos,
  integrations,
  velocityMark,
}: {
  /**
   * The dashboard preview the page shows under its hero, overlapping the hero's lower edge, where
   * the white band below starts.
   */
  preview: ReactNode;
  /** The logos of the businesses running on Leyway, by URL, for the row under the preview. */
  customerLogos: Record<LandingCustomerId, string>;
  /** Every integration Leyway supports, best-known first, for the integrations band. */
  integrations: readonly LandingIntegration[];
  /** The agency partner's wordmark, for the agency partner's block under the plans. */
  velocityMark: ReactNode;
}) {
  return (
    <>
      {/* One white band under a faint dot grid from the hero's lower edge to below the integrations:
          the preview, the businesses already running on Leyway, and the integrations it supports.
          The preview's negative margin carries the band up into the hero, but the band is not
          positioned, so the hero, which is, paints over it and the white starts at the hero's edge.
          Keep it unpositioned. */}
      {/* The dots fade out in an ellipse towards the band's sides: over them lies a gradient from
          clear in the middle to the band's own white at its edges. A layer of the background rather
          than a masked overlay, which would need the band positioned. */}
      <div className="bg-(--bo-panel) [background-image:radial-gradient(ellipse_closest-side_at_50%_50%,transparent_55%,var(--bo-panel)_100%),radial-gradient(color-mix(in_srgb,var(--bo-fg)_9%,transparent)_1px,transparent_1px)] [background-size:100%_100%,16px_16px]">
        {preview}
        {/* With room above and below, so the row reads apart from the preview and the
            integrations. */}
        <div className="pt-space-800">
          <LandingCustomerLogos customerLogos={customerLogos} />
        </div>
        <LandingIntegrations integrations={integrations} />
      </div>
      {/* Then what Leyway offers, as cards, a section below the integrations. */}
      <div className="mt-section">
        <LandingHowItWorks />
      </div>
      {/* Then building workflows, a section of its own: a request beside the workflow written from
          it, its band opening on a hairline across the page. */}
      <div className="mt-section border-t border-(--bo-border)">
        <LandingWorkflows />
      </div>
      {/* The plans, a section below the workflows. The header can link here; the margin keeps it
          clear of the sticky header. */}
      <div id="pricing" className="scroll-mt-20 pt-section">
        <LandingPricing velocityMark={velocityMark} />
      </div>
      {/* The page closes on white, like the band under the hero, with the light theme's ink in both
          themes, so the footer's dark gray below reads as the page's end. It clips the closing's
          watermark at its edges. A small shadow along its top edge lifts it off the plans above;
          positioned, so the shadow paints over them. */}
      <div className="relative mt-section overflow-hidden bg-[#ffffff] py-section text-[#111827] shadow-[0_-8px_24px_-8px_rgb(11_11_10/0.08)] [--bo-bg:#ffffff] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <Column>
          <LandingClosing />
        </Column>
      </div>
    </>
  );
}
