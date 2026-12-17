import { Icon } from "@leyway/design-system/icon";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { StandalonePage } from "@leyway/design-system/layout/standalone-page";
import type { ReactNode } from "react";
import { Link } from "react-router";

/** Backoffice's pages outside its shell, signing in and setting up, under the site's footer. */
export function BackofficeStandaloneLayout({
  headerEnd,
  children,
}: {
  headerEnd: ReactNode;
  children: ReactNode;
}) {
  return (
    <StandalonePage headerEnd={headerEnd} footer={<LandingFooter />}>
      {children}
    </StandalonePage>
  );
}

/**
 * The way back to the landing page, for pages people reach before they are signed in. The landing
 * page is Leyway's site, another app, so it loads as a document.
 */
export function BackToHomeLink() {
  const origins = useAppOrigins();
  return (
    <Link
      to={`${origins.site}/`}
      reloadDocument
      className="inline-flex min-h-11 items-center gap-space-100 text-[10px] font-bold tracking-[0.14em] text-[var(--bo-muted)] uppercase no-underline transition-colors duration-150 hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
    >
      <Icon name="arrow-left" className="size-3.5" />
      Back to home
    </Link>
  );
}
