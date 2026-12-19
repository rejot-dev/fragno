import { type Locale, useLocale, useLocalizedPath } from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";
import { useState } from "react";

// A snapshot of the Connector catalog's providers Leyway connects, which Backoffice's
// `site-integrations:snapshot` script writes. Authoritative, so it is cast rather than validated.
import snapshot from "../content/integrations.json";

/** A Connector catalog provider Leyway connects; its logo is the provider's own, served by the catalog. */
export type SupportedIntegration = {
  id: string;
  name: string;
  iconUrl: string;
  categories: readonly string[];
};

/** Every integration Leyway supports, by name. */
export const SUPPORTED_INTEGRATIONS: readonly SupportedIntegration[] = snapshot;

const COPY: Record<
  Locale,
  { search: string; matches: (count: number, formatted: string) => string; empty: string }
> = {
  en: {
    search: "Search by name or category",
    matches: (count, formatted) => `${formatted} ${count === 1 ? "integration" : "integrations"}`,
    empty:
      "No integration in the list matches. The assistant can still connect any service with an API: name it in Integrations.",
  },
  nl: {
    search: "Zoek op naam of categorie",
    matches: (count, formatted) => `${formatted} ${count === 1 ? "integratie" : "integraties"}`,
    empty:
      "Geen integratie in de lijst past. De assistent kan nog steeds elke dienst met een API koppelen: noem hem in Integraties.",
  },
};

/**
 * Every supported integration, grouped under the first letter of its name, so a reader can jump
 * to it. On the page, with logos and a search that narrows the list by name or category; in the
 * docs' markdown, a plain list, where logos would only be noise and a search does nothing.
 */
export function SupportedIntegrations({ variant }: { variant: "page" | "markdown" }) {
  const locale = useLocale();
  const copy = COPY[locale];
  const localized = useLocalizedPath();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase(locale);
  const matches = SUPPORTED_INTEGRATIONS.filter(
    (integration) =>
      integration.name.toLocaleLowerCase(locale).includes(needle) ||
      integration.categories.some((category) =>
        category.toLocaleLowerCase(locale).includes(needle),
      ),
  );
  return (
    <div className="mt-space-400">
      {variant === "page" && (
        // Stays at the top of the window while the reader scrolls the list, below the sticky
        // header, which is 20 spacing units and its border tall, as the docs' sidebar measures it.
        <div className="sticky top-[calc(var(--spacing)*20+1px)] z-10 bg-(--bo-bg) py-space-150">
          <label className="relative block">
            <span className="sr-only">{copy.search}</span>
            <Icon
              name="search"
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-space-200 size-4 -translate-y-1/2 text-(--bo-muted)"
              strokeWidth={2}
            />
            <input
              type="search"
              value={query}
              placeholder={copy.search}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              className="min-h-12 w-full rounded-full border border-(--bo-border) bg-(--bo-panel) pr-space-200 pl-space-500 text-sm text-(--bo-fg) outline-none placeholder:text-(--bo-muted) focus-visible:border-(--bo-violet)"
            />
          </label>
          <p aria-live="polite" className="mt-space-100 text-xs text-(--bo-muted)">
            {copy.matches(matches.length, new Intl.NumberFormat(locale).format(matches.length))}
          </p>
        </div>
      )}
      {matches.length === 0 && (
        <p className="mt-space-300 text-sm text-(--bo-muted)">{copy.empty}</p>
      )}
      {groupsByLetter(matches).map(([letter, integrations]) => (
        <section key={letter} aria-labelledby={`integrations-${letter}`}>
          <h3
            id={`integrations-${letter}`}
            className="mt-space-500 mb-space-150 border-b border-(--bo-border) pb-space-100 font-heading text-lg font-semibold"
          >
            {letter}
          </h3>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-space-100 text-sm">
            {integrations.map((integration) => (
              <li key={integration.id} className="min-w-0">
                {/* Each leads to the integration's own page on the site. */}
                <a
                  href={localized(`/integrations/${integration.id}`)}
                  className="flex min-w-0 items-center gap-space-150 rounded-lg border border-(--bo-border) bg-(--bo-panel) px-space-150 py-space-150 text-(--bo-fg) no-underline transition-colors hover:border-(--bo-border-strong)"
                >
                  {variant === "page" && (
                    <img
                      src={integration.iconUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      width={16}
                      height={16}
                      className="size-4 shrink-0 object-contain"
                    />
                  )}
                  <span className="truncate">{integration.name}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Names starting with a digit share one "0–9" group, ahead of the letters. */
function groupsByLetter(
  integrations: readonly SupportedIntegration[],
): readonly (readonly [string, readonly SupportedIntegration[]])[] {
  const groups = new Map<string, SupportedIntegration[]>();
  for (const integration of integrations) {
    const first = integration.name.charAt(0).toLocaleUpperCase("en");
    const letter = /[A-Z]/.test(first) ? first : "0–9";
    groups.set(letter, [...(groups.get(letter) ?? []), integration]);
  }
  return [...groups.entries()].sort(([a], [b]) =>
    a === "0–9" ? -1 : b === "0–9" ? 1 : a.localeCompare(b, "en"),
  );
}
