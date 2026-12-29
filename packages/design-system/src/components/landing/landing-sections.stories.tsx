import { type ComponentProps, type ReactNode, useState } from "react";

import { LandingAgencyClients } from "./agency-clients";
import { LandingAgentsWrite } from "./agents-write";
import { LandingAnalyticsConsent } from "./analytics-consent";
import { LandingAppsPlatform } from "./apps-platform";
import { LandingAuditTrail } from "./audit-trail";
import { LandingBookACall } from "./book-a-call";
import { LandingCase, LandingCases } from "./cases";
import { LandingComputers } from "./computers";
import { LandingGenerativeUi } from "./generative-ui";
import { LandingClosing, LandingHero } from "./hero";
import { LandingHeroPhoto } from "./hero-photo";
import { LandingIntegrations } from "./integrations";
import { STORY_INTEGRATION_CATEGORIES } from "./integrations-story-support";
import { LandingPageColumn } from "./landing-section";
import { LandingLivePages } from "./live-pages";
import { LandingPartners } from "./partners";
import { LandingPricing } from "./pricing";
import { LandingTools } from "./tools";
import { LandingWorkflows } from "./workflows";
import { LandingWorkspaces } from "./workspaces";

export default { title: "Landing/Sections" };

// Velocity's wordmark is theirs and lives with the app; stories show a neutral one in its place.
const VELOCITY_MARK = (
  <span
    aria-hidden="true"
    className="block font-medium tracking-[0.19em] text-(--bo-fg) uppercase [text-box:trim-both_cap_alphabetic]"
  >
    Partner
  </span>
);

function Column({ children }: { children: ReactNode }) {
  return <LandingPageColumn>{children}</LandingPageColumn>;
}

export function Hero() {
  return <LandingHero />;
}

export function HeroPhotoSunsetRidges() {
  return <HeroPhotoFrame photo="sunset-ridges" />;
}

export function HeroPhotoStarryPeaks() {
  return <HeroPhotoFrame photo="starry-peaks" />;
}

export function HeroPhotoCloudSea() {
  return <HeroPhotoFrame photo="cloud-sea" />;
}

export function HeroPhotoDolomitesFire() {
  return <HeroPhotoFrame photo="dolomites-fire" />;
}

export function HeroPhotoLayeredDawn() {
  return <HeroPhotoFrame photo="layered-dawn" />;
}

export function HeroPhotoClearValley() {
  return <HeroPhotoFrame photo="clear-valley" />;
}

export function HeroPhotoMatterhorn() {
  return <HeroPhotoFrame photo="matterhorn" />;
}

export function HeroPhotoGoldenSilhouettes() {
  return <HeroPhotoFrame photo="golden-silhouettes" />;
}

export function HeroPhotoFitzRoy() {
  return <HeroPhotoFrame photo="fitz-roy" />;
}

function HeroPhotoFrame({ photo }: { photo: ComponentProps<typeof LandingHeroPhoto>["photo"] }) {
  return (
    <div className="relative h-[640px] overflow-hidden bg-[var(--bo-charcoal)]">
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroPhoto photo={photo} />
      </div>
    </div>
  );
}

export function AgentsWrite() {
  return (
    <Column>
      <LandingAgentsWrite />
    </Column>
  );
}

export function Workflows() {
  return (
    <div className="py-section">
      <LandingWorkflows />
    </div>
  );
}

export function Cases() {
  return (
    <div className="py-space-600 lg:py-space-800">
      <LandingCases />
    </div>
  );
}

export function Case() {
  return (
    <Column>
      <LandingCase slug="online-shop" />
    </Column>
  );
}

export function AuditTrail() {
  return (
    <Column>
      <LandingAuditTrail />
    </Column>
  );
}

export function LivePages() {
  return (
    <Column>
      <LandingLivePages />
    </Column>
  );
}

export function Workspaces() {
  return (
    <Column>
      <LandingWorkspaces />
    </Column>
  );
}

export function Tools() {
  return (
    <Column>
      <LandingTools />
    </Column>
  );
}

export function Partners() {
  return (
    <Column>
      <LandingPartners velocityMark={VELOCITY_MARK} />
    </Column>
  );
}

export function Closing() {
  return (
    <Column>
      <LandingClosing />
    </Column>
  );
}

export function AgencyClients() {
  return (
    <Column>
      <LandingAgencyClients />
    </Column>
  );
}

export function Computers() {
  return (
    <Column>
      <LandingComputers />
    </Column>
  );
}

export function AppsPlatform() {
  return (
    <Column>
      <LandingAppsPlatform />
    </Column>
  );
}

export function GenerativeUi() {
  return (
    <Column>
      <LandingGenerativeUi />
    </Column>
  );
}

export function Integrations() {
  return <LandingIntegrations categories={STORY_INTEGRATION_CATEGORIES} />;
}

export function Pricing() {
  return <LandingPricing velocityMark={VELOCITY_MARK} />;
}

/** The "Book a call" pill every public page but the docs shows in its bottom right corner. */
export function BookACall() {
  return <LandingBookACall />;
}

/**
 * The bar asking for analytics consent, with the Book a call pill at its right end. Answering
 * closes it; reload the story to see it again.
 */
export function AnalyticsConsent() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <LandingAnalyticsConsent
        open={open}
        onAllow={() => {
          setOpen(false);
        }}
        onDecline={() => {
          setOpen(false);
        }}
      />
      <LandingBookACall />
    </>
  );
}
