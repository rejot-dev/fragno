import "@fragno-private/design-system/components.css";

import { LandingAbout } from "@fragno-private/design-system/landing/about";
import { LandingHeader } from "@fragno-private/design-system/layout/landing-header";

import { LandingFooter } from "../landing/landing-footer";

export function meta() {
  return [
    { title: "About us · Leyway" },
    {
      name: "description",
      content: "Who builds Leyway, what we believe about automation, and who backs us.",
    },
    { property: "og:title", content: "About us" },
  ];
}

export default function AboutPage() {
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="mx-auto w-full max-w-landing flex-1 px-space-300 pt-space-600 pb-space-800 sm:px-space-300 lg:px-space-500 lg:pt-space-800">
        <LandingAbout />
      </main>
      <LandingFooter />
    </div>
  );
}
