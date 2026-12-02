import { LeywayMark } from "@fragno-private/design-system/brand/leyway-mark";
import { LeywayWordmark } from "@fragno-private/design-system/brand/leyway-wordmark";
import { Link } from "react-router";

// Like the header's links, these rest a shade softer than the ink and brighten to it on hover.
const footerLinkClassName =
  "inline-flex min-h-9 items-center text-sm font-semibold text-[color-mix(in_srgb,var(--bo-fg)_68%,transparent)] no-underline transition-colors duration-150 hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bo-accent)]";

/** Provides the Leyway product, community, legal, and Fragno reference links. */
export function LandingFooter() {
  return (
    // The hero film's gray closes the page. It stays fixed in both themes, so the footer redefines
    // the theme colors its content reads instead of each element naming its own.
    <footer
      data-landing-dark
      className="bg-[var(--bo-charcoal)] [--bo-accent:#ffffff] [--bo-border:var(--bo-charcoal-border)] [--bo-fg:#f1f4f9] [--bo-muted-2:#7d899c] [--bo-muted:#a8b3c5]"
    >
      <div className="max-w-landing mx-auto px-7 py-16 sm:px-8 lg:px-12">
        <div className="grid gap-10 md:grid-cols-[1.3fr_0.7fr_0.7fr]">
          <div className="space-y-6">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center gap-3 text-[var(--bo-fg)] no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
              aria-label="Leyway home"
            >
              <LeywayMark className="h-[calc(var(--spacing)*9*480/920)] w-auto" />
              <LeywayWordmark className="h-9" />
            </Link>
            <p className="max-w-xs text-sm leading-6 text-pretty text-[var(--bo-muted)]">
              AI that shows its work.
            </p>
          </div>

          <nav aria-labelledby="landing-footer-connect">
            <h2
              id="landing-footer-connect"
              className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
            >
              Connect
            </h2>
            <ul className="mt-3">
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://github.com/rejot-dev"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://x.com/wilcokr"
                  target="_blank"
                  rel="noreferrer"
                >
                  X
                </a>
              </li>
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://discord.gg/jdXZxyGCnC"
                  target="_blank"
                  rel="noreferrer"
                >
                  Discord
                </a>
              </li>
            </ul>
          </nav>

          <nav aria-labelledby="landing-footer-legal">
            <h2
              id="landing-footer-legal"
              className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
            >
              Legal
            </h2>
            <ul className="mt-3">
              <li>
                <Link className={footerLinkClassName} to="/legal/privacy">
                  Privacy policy
                </Link>
              </li>
              <li>
                <Link className={footerLinkClassName} to="/legal/subprocessors">
                  Subprocessors
                </Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-[color:var(--bo-border)] pt-8 text-xs text-[var(--bo-muted-2)] md:flex-row md:items-center md:justify-between">
          {/* Rendered on the server per request; around New Year the visitor's clock can disagree. */}
          <p suppressHydrationWarning>© {new Date().getFullYear()} ReJot Nederland B.V.</p>
        </div>
      </div>
    </footer>
  );
}
