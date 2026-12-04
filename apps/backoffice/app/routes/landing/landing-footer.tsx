import { LeywayMark } from "@fragno-private/design-system/brand/leyway-mark";
import { LeywayWordmark } from "@fragno-private/design-system/brand/leyway-wordmark";
import discordUrl from "@fragno-private/design-system/connection-icons/discord.svg?url";
import githubUrl from "@fragno-private/design-system/connection-icons/github.svg?url";
import xUrl from "@fragno-private/design-system/connection-icons/x.svg?url";
import { Link } from "react-router";

// Like the header's links, these rest a shade softer than the ink and brighten to it on hover.
const footerLinkClassName =
  "inline-flex min-h-9 items-center gap-space-100 text-sm font-semibold text-[color-mix(in_srgb,var(--bo-fg)_68%,transparent)] no-underline transition-colors duration-150 hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bo-accent)]";

/** Provides the Leyway product, community, legal, and Fragno reference links. */
export function LandingFooter() {
  return (
    // A near-black closes the page, darker than the hero's gray so the page ends on its deepest
    // tone. It stays fixed in both themes, so the footer redefines the theme colors its content
    // reads instead of each element naming its own.
    <footer
      data-landing-dark
      className="bg-[#121211] [--bo-accent:#ffffff] [--bo-border:#2a2a28] [--bo-fg:#f1f4f9] [--bo-muted-2:#7d899c] [--bo-muted:#a8b3c5]"
    >
      <div className="mx-auto max-w-landing px-page py-space-800">
        <div className="grid gap-space-400 md:grid-cols-[1.3fr_0.7fr_0.7fr]">
          <div className="space-y-space-200">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center gap-space-100 text-[var(--bo-fg)] no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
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
            <ul className="mt-space-100">
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://github.com/rejot-dev"
                  target="_blank"
                  rel="noreferrer"
                >
                  <SocialMark url={githubUrl} />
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
                  <SocialMark url={xUrl} />X
                </a>
              </li>
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://discord.gg/jdXZxyGCnC"
                  target="_blank"
                  rel="noreferrer"
                >
                  <SocialMark url={discordUrl} />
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
            <ul className="mt-space-100">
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

        <div className="mt-space-600 flex flex-col gap-space-150 border-t border-[color:var(--bo-border)] pt-space-300 text-xs text-[var(--bo-muted-2)] md:flex-row md:items-center md:justify-between">
          {/* Rendered on the server per request; around New Year the visitor's clock can disagree. */}
          <p suppressHydrationWarning>© {new Date().getFullYear()} ReJot Nederland B.V.</p>
          <p>Made in Amsterdam, Netherlands</p>
        </div>
      </div>
    </footer>
  );
}

/**
 * A social network's logo in the link's own color, so it dims and brightens with its label. The
 * logo file is the shape only: it masks a square of the text color, whatever colors it is drawn in.
 */
function SocialMark({ url }: { url: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat]"
      // Quoted: small logos are inlined as data URLs, whose single quotes end an unquoted url().
      style={{ maskImage: `url("${url}")` }}
    />
  );
}
