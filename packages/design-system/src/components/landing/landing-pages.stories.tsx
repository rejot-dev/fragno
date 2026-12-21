import { LandingAbout } from "./about";
import { LandingAgenticWorkspace } from "./agentic-workspace";
import { LandingAppsPlatform } from "./apps-platform";
import { LandingComputers } from "./computers";
import { LandingGenerativeUi } from "./generative-ui";
import { LandingHealthcareAdministration } from "./healthcare-administration";
import { LandingHero } from "./hero";
import { LandingHomeSections } from "./home";
import { STORY_INTEGRATIONS } from "./integrations-story-support";
import { LandingPageColumn } from "./landing-section";
import { LandingTools } from "./tools";

export default { title: "Landing/Pages", parameters: { frame: "page" } };

// The real logos belong to their businesses and live with the app, so stories show a neutral
// wordmark in their place; the section turns it white like a real logo.
function placeholderLogo(name: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"><text x="0" y="28" font-family="sans-serif" font-size="24" font-weight="700">${name}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Velocity's wordmark is theirs and lives with the app; stories show a neutral one in its place.
const VELOCITY_MARK = (
  <span
    aria-hidden="true"
    className="block font-medium tracking-[0.19em] text-(--bo-fg) uppercase [text-box:trim-both_cap_alphabetic]"
  >
    Partner
  </span>
);

const CUSTOMER_LOGOS = {
  "dpc-bouw": placeholderLogo("Customer"),
  "x-road": placeholderLogo("Customer"),
  "momentum-club": placeholderLogo("Customer"),
  moyai: placeholderLogo("Customer"),
  smaac: placeholderLogo("Customer"),
};

/** The homepage as Backoffice renders it, between its header and footer. */
export function Home() {
  return (
    <>
      <LandingHero />
      <LandingHomeSections
        preview={null}
        customerLogos={CUSTOMER_LOGOS}
        integrations={STORY_INTEGRATIONS}
        velocityMark={VELOCITY_MARK}
      />
    </>
  );
}

/** For developers: building on the platform and the heavier tools it offers. */
export function Developers() {
  return (
    <LandingPageColumn>
      <header className="border-b border-[color:var(--bo-border)] pb-space-600">
        <h1 className="max-w-4xl text-[clamp(3rem,7vw,6.5rem)] leading-[0.9] font-[560] tracking-[-0.07em] text-balance">
          Build on Leyway
        </h1>
        <p className="mt-space-300 max-w-2xl text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
          Sign people in with Leyway, give agents your app&rsquo;s actions, and run real code when a
          workflow is not enough.
        </p>
      </header>
      <LandingAppsPlatform />
      <LandingTools />
      <LandingComputers />
      <LandingGenerativeUi />
    </LandingPageColumn>
  );
}

/** Who builds Leyway, at /en/about and /nl/about. */
export function About() {
  return <LandingAbout />;
}

/**
 * For sales: organisations that assess who qualifies for extra support, at
 * /en/for/healthcare-administration and /nl/for/healthcare-administration.
 */
export function HealthcareAdministration() {
  return (
    <LandingHealthcareAdministration
      certificationMarks={{ "27001": placeholderLogo("ISO"), "42001": placeholderLogo("ISO") }}
    />
  );
}

/** Internal concept, shared by link: Leyway as the agentic workspace, at /concepts/agentic-workspace. */
export function AgenticWorkspace() {
  return <LandingAgenticWorkspace />;
}
