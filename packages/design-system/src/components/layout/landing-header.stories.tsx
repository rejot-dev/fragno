import type { ReactNode } from "react";

import { Button } from "../controls/button";
import { LandingHeader } from "./landing-header";
import { StandalonePageAccount } from "./standalone-page";

export default { title: "Layout/Landing header", parameters: { frame: "page" } };

// Enough page under the header to scroll it, so it shows its sticky, scrolled look.
function LightPage({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[200vh] bg-white">
      {children}
      <p className="mx-auto max-w-landing px-space-500 py-space-600 text-[var(--bo-muted)]">
        Scroll to see the header stick and draw its line.
      </p>
    </div>
  );
}

export function Product() {
  return (
    <LightPage>
      <LandingHeader startsOverDark={false} nav="product" />
    </LightPage>
  );
}

export function BackHome() {
  return (
    <LightPage>
      <LandingHeader startsOverDark={false} nav="back-home" />
    </LightPage>
  );
}

export function SignedIn() {
  return (
    <LightPage>
      <LandingHeader
        startsOverDark={false}
        nav={{
          end: (
            <StandalonePageAccount
              email="ada@example.com"
              signOut={
                <Button variant="ghost" type="button">
                  Sign out
                </Button>
              }
            />
          ),
        }}
      />
    </LightPage>
  );
}

/** Clear with white ink while it lies over a dark surface, and white once the page below reaches it. */
export function OverDarkHero() {
  return (
    <div className="min-h-[200vh] bg-white">
      <LandingHeader startsOverDark={true} nav="product" />
      <section
        data-landing-dark
        className="relative -mt-[calc(var(--spacing)*16+1px)] h-[80vh] overflow-hidden bg-[var(--bo-charcoal)]"
      >
        <div aria-hidden="true" className="landing-film-mono" />
      </section>
    </div>
  );
}
