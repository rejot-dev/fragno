import { type Locale, useLocale } from "../i18n/locale";
import { LandingColumn } from "./landing-section";

// The businesses already running on Leyway, by their own logos. Each logo's height is set by eye, so
// the marks look about the same size whatever their proportions. Each logo links to its business's
// website. The logos themselves are the businesses', so the app supplies them rather than the
// published design system.
export type LandingCustomerId = "dpc-bouw" | "x-road" | "momentum-club" | "moyai" | "smaac";

type Customer = { id: LandingCustomerId; name: string; heightClassName: string; website: string };
const LANDING_CUSTOMERS: readonly Customer[] = [
  { id: "dpc-bouw", name: "DPC Bouw", heightClassName: "h-8", website: "https://dpc-bouw.nl/" },
  { id: "x-road", name: "X-Road", heightClassName: "h-9", website: "https://x-road.nl/" },
  {
    id: "momentum-club",
    name: "Momentum Club",
    heightClassName: "h-7",
    website: "https://getmomentum.club/",
  },
  { id: "moyai", name: "Moyai", heightClassName: "h-9", website: "https://moyai.ai/" },
  { id: "smaac", name: "Smaac", heightClassName: "h-8", website: "https://www.smaac.nl/en" },
];

const COPY: Record<Locale, { label: string }> = {
  en: { label: "Already running on Leyway" },
  nl: { label: "Draait al op Leyway" },
};

/**
 * The customers' logos in a row within the page's content column. With no caption on the page,
 * screen readers hear the list named as businesses already running on Leyway.
 */
export function LandingCustomerLogos({
  customerLogos,
}: {
  /** Each customer's logo, by URL. */
  customerLogos: Record<LandingCustomerId, string>;
}) {
  const copy = COPY[useLocale()];
  return (
    <LandingColumn>
      <ul
        aria-label={copy.label}
        className="flex flex-wrap items-center justify-center gap-x-space-500 gap-y-space-300 sm:gap-x-space-800"
      >
        {LANDING_CUSTOMERS.map((customer) => (
          <li key={customer.id} className="flex items-center">
            {/* A business's own colors would clash side by side, so every logo is a silhouette in
                  the page's ink: darkened to black, and inverted to white in the dark theme. The
                  logo's alt text names the link. */}
            <a
              href={customer.website}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center opacity-60 transition-opacity hover:opacity-100"
            >
              <img
                src={customerLogos[customer.id]}
                alt={customer.name}
                className={`w-auto brightness-0 dark:invert ${customer.heightClassName}`}
              />
            </a>
          </li>
        ))}
      </ul>
    </LandingColumn>
  );
}
