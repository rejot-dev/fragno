import "@leyway/design-system/components.css";

import { SUPPORTED_INTEGRATIONS } from "@fragno-private/leyway-docs/integrations";
import { LeywayMark } from "@leyway/design-system/brand/leyway-mark";
import { PillArrow, PillButtonLink, PillLabel } from "@leyway/design-system/controls/pill-button";
import {
  isLocale,
  type Locale,
  useLocale,
  useLocalizedPath,
} from "@leyway/design-system/i18n/locale";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { LandingColumn } from "@leyway/design-system/landing/landing-section";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { Link, useLocation, useNavigate } from "react-router";

import { LANDING_INTEGRATION_CATEGORIES } from "../landing/integrations";
import type { Route } from "./+types/integration";

/**
 * What the Connector catalog says about an integration, beyond the list's name, logo, and
 * categories: Backoffice's `site-integrations:snapshot` script writes it beside this route.
 */
type IntegrationDetails = {
  description: string | null;
  homepageUrl: string | null;
  documentationUrl: string | null;
  /** The first of its actions, as the catalog names and describes them. */
  actions: readonly { name: string; description: string | null }[];
  /** How many actions it has in all, some of them past `actions`. */
  actionCount: number;
};

// The other integrations a page suggests, from its first category.
const RELATED_COUNT = 8;

const COPY: Record<
  Locale,
  {
    all: string;
    back: string;
    title: (name: string) => string;
    metaTitle: (name: string) => string;
    lede: (name: string) => string;
    connect: (name: string) => string;
    actions: (name: string) => string;
    actionsIntro: string;
    moreActions: (count: string) => string;
    about: (name: string) => string;
    categories: string;
    links: string;
    website: string;
    apiDocs: string;
    related: (category: string) => string;
  }
> = {
  en: {
    all: "All integrations",
    back: "Back",
    title: (name) => `Automate ${name} with Leyway`,
    metaTitle: (name) => `${name} integration · Leyway`,
    lede: (name) =>
      `Connect ${name} to Leyway and your agents can carry out tasks in ${name} for you. Once it is connected, you can build powerful automations around it.`,
    connect: (name) => `Connect ${name}`,
    actions: (name) => `What your agents can do in ${name}`,
    actionsIntro:
      "Every action a workflow takes runs under the access you approve, and shows up in its history.",
    moreActions: (count) => `And ${count} more actions.`,
    about: (name) => `About ${name}`,
    categories: "Categories",
    links: "Links",
    website: "Website",
    apiDocs: "API documentation",
    related: (category) => `More in ${category}`,
  },
  nl: {
    all: "Alle integraties",
    back: "Terug",
    title: (name) => `Automatiseer ${name} met Leyway`,
    metaTitle: (name) => `${name}-integratie · Leyway`,
    lede: (name) =>
      `Koppel ${name} aan Leyway en je agents kunnen taken in ${name} voor je uitvoeren. Zodra het gekoppeld is, bouw je er krachtige automatiseringen omheen.`,
    connect: (name) => `Koppel ${name}`,
    actions: (name) => `Wat je agents in ${name} kunnen doen`,
    actionsIntro:
      "Elke actie van een workflow draait binnen de toegang die jij goedkeurt, en staat in de geschiedenis.",
    moreActions: (count) => `En nog ${count} acties.`,
    about: (name) => `Over ${name}`,
    categories: "Categorieën",
    links: "Links",
    website: "Website",
    apiDocs: "API-documentatie",
    related: (category) => `Meer in ${category}`,
  },
};

export async function loader({ params }: Route.LoaderArgs) {
  const integration = SUPPORTED_INTEGRATIONS.find(({ id }) => id === params.integration);
  // The locale layout validates the language too, but its loader runs beside this one, not before.
  if (!isLocale(params.lang) || !integration) {
    throw new Response("Not Found", { status: 404 });
  }
  // Loaded only here, so the details of every integration stay out of the pages' bundles. The
  // snapshot is authoritative, so it is cast rather than validated.
  const { default: details } = (await import("./integration-details.json")) as {
    default: Record<string, IntegrationDetails>;
  };
  const category = integration.categories[0];
  return {
    integration,
    details: details[integration.id],
    // The best-known first, as the landing page orders them.
    related: LANDING_INTEGRATION_CATEGORIES.filter(({ name }) => name === category)
      .flatMap(({ integrations }) => integrations)
      .filter((other) => other.id !== integration.id)
      .slice(0, RELATED_COUNT),
    title: COPY[params.lang].metaTitle(integration.name),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [];
  }
  const description = loaderData.details.description ?? loaderData.integration.name;
  return [
    { title: loaderData.title },
    { name: "description", content: description },
    { property: "og:title", content: loaderData.title },
    { property: "og:description", content: description },
  ];
}

/**
 * One integration's page, for people searching for what Leyway does with a tool they use: what
 * agents can do in it, what it is, where it lives, and the integrations beside it.
 */
export default function IntegrationPage({ loaderData }: Route.ComponentProps) {
  const { integration, details, related } = loaderData;
  const locale = useLocale();
  const copy = COPY[locale];
  const localized = useLocalizedPath();
  const origins = useAppOrigins();
  const number = new Intl.NumberFormat(locale);
  const category = integration.categories[0];
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-(--bo-bg) font-sans text-(--bo-fg)"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="flex-1">
        {/* White, as the landing page's integrations band. */}
        <div className="border-b border-(--bo-border) bg-(--bo-panel) pt-space-300 pb-section">
          <LandingColumn>
            <BackLink label={copy.back} />
            <div className="mx-auto mt-space-300 flex max-w-3xl flex-col items-center text-center">
              <Pairing iconUrl={integration.iconUrl} />
              <h1 className="mt-space-400 font-heading text-[clamp(2rem,4vw,3.5rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance">
                {copy.title(integration.name)}
              </h1>
              <p className="mt-stack max-w-2xl text-base leading-relaxed text-pretty text-(--bo-muted) sm:text-lg">
                {copy.lede(integration.name)}
              </p>
              {/* The app's Integrations open on the signed-in person's own workspace, where they
                  connect it. The pill draws in the ink with a white label, as the header's does. */}
              <div className="mt-space-400 flex flex-wrap justify-center gap-space-100">
                <PillButtonLink
                  to={`${origins.app}/backoffice/integrations`}
                  // Backoffice is another app, so it loads as a document.
                  reloadDocument
                  variant="filled"
                  size="default"
                  ring={false}
                >
                  <PillLabel>{copy.connect(integration.name)}</PillLabel>
                  <PillArrow />
                </PillButtonLink>
                <PillButtonLink
                  to={localized("/docs/supported-integrations")}
                  variant="outlined"
                  size="default"
                  ring={false}
                >
                  <PillLabel>{copy.all}</PillLabel>
                </PillButtonLink>
              </div>
            </div>
          </LandingColumn>
        </div>

        <LandingColumn>
          {/* On wide screens the About card stands beside the actions, its top level with the first
              of them; on phones it comes first, above the actions, which run long. Grid areas rather
              than order, so the heading spans neither. */}
          <div className="grid gap-x-cards gap-y-space-300 py-section [grid-template-areas:'about'_'heading'_'actions'] lg:grid-cols-[minmax(0,1fr)_20rem] lg:[grid-template-areas:'heading_.'_'actions_about']">
            <div className="min-w-0 [grid-area:heading]">
              <h2
                id="integration-actions"
                className="font-heading text-[clamp(1.5rem,2.4vw,2rem)] leading-tight font-semibold tracking-[-0.02em] text-balance"
              >
                {copy.actions(integration.name)}
              </h2>
              <p className="mt-stack max-w-2xl text-sm leading-relaxed text-pretty text-(--bo-muted)">
                {copy.actionsIntro}
              </p>
            </div>
            <div className="min-w-0 [grid-area:actions]">
              <ul className="grid gap-space-100 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
                {details.actions.map((action) => (
                  <li
                    key={action.name}
                    className="flex gap-space-150 rounded-lg border border-(--bo-border) bg-(--bo-panel) px-space-200 py-space-150"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-md border border-(--bo-border) bg-(--bo-panel) text-(--bo-muted)">
                      <Icon name={actionIcon(action.name)} className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{actionTitle(action.name)}</p>
                      {action.description ? (
                        <p className="mt-space-050 text-sm leading-relaxed text-pretty text-(--bo-muted)">
                          {action.description}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
              {details.actionCount > details.actions.length ? (
                <p className="mt-space-200 text-sm text-(--bo-muted)">
                  {copy.moreActions(number.format(details.actionCount - details.actions.length))}
                </p>
              ) : null}
            </div>

            {/* What the tool is and where it lives: its own site and API docs open beside this one.
                On phones, set apart from the heading under it. */}
            <aside
              aria-labelledby="integration-about"
              className="mb-space-500 self-start rounded-[20px] border border-(--bo-border) bg-(--bo-panel) p-card [grid-area:about] lg:mb-0"
            >
              <h2 id="integration-about" className="text-sm font-semibold">
                {copy.about(integration.name)}
              </h2>
              {details.description ? (
                <p className="mt-space-100 text-sm leading-relaxed text-pretty text-(--bo-muted)">
                  {details.description}
                </p>
              ) : null}
              <h3 className="mt-space-300 text-xs font-semibold text-(--bo-muted)">
                {copy.categories}
              </h3>
              <ul className="mt-space-100 flex flex-wrap gap-space-050">
                {integration.categories.map((each) => (
                  <li
                    key={each}
                    className="rounded-full border border-(--bo-border) px-space-150 py-space-050 text-xs"
                  >
                    {each}
                  </li>
                ))}
              </ul>
              {details.homepageUrl || details.documentationUrl ? (
                <>
                  <h3 className="mt-space-300 text-xs font-semibold text-(--bo-muted)">
                    {copy.links}
                  </h3>
                  <ul className="mt-space-100 flex flex-col gap-space-050 text-sm">
                    {details.homepageUrl ? (
                      <ExternalLink href={details.homepageUrl} label={copy.website} />
                    ) : null}
                    {details.documentationUrl ? (
                      <ExternalLink href={details.documentationUrl} label={copy.apiDocs} />
                    ) : null}
                  </ul>
                </>
              ) : null}
            </aside>
          </div>

          {related.length > 0 ? (
            <section
              aria-labelledby="integration-related"
              className="border-t border-(--bo-border) py-section"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-gutter">
                <h2
                  id="integration-related"
                  className="font-heading text-[clamp(1.5rem,2.4vw,2rem)] leading-tight font-semibold tracking-[-0.02em]"
                >
                  {copy.related(category)}
                </h2>
                <Link
                  to={localized("/docs/supported-integrations")}
                  className="text-sm text-(--bo-muted) no-underline hover:text-(--bo-fg)"
                >
                  {copy.all} →
                </Link>
              </div>
              <ul className="mt-heading grid grid-cols-[repeat(2,minmax(0,1fr))] gap-space-100 sm:grid-cols-[repeat(4,minmax(0,1fr))]">
                {related.map((other) => (
                  <li key={other.id}>
                    <Link
                      to={localized(`/integrations/${other.id}`)}
                      className="flex min-w-0 items-center gap-space-150 rounded-lg border border-(--bo-border) bg-(--bo-panel) px-space-150 py-space-150 no-underline transition-colors hover:border-(--bo-border-strong)"
                    >
                      <img
                        src={other.iconUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        width={16}
                        height={16}
                        className="size-4 shrink-0 object-contain"
                      />
                      <span className="truncate text-sm font-medium">{other.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </LandingColumn>
      </main>
      <LandingFooter />
    </div>
  );
}

/**
 * Back to the page the visitor came from, such as the homepage's integrations or the docs' list,
 * where the browser restores their place. Opened from elsewhere, such as a search result, it leads
 * to the homepage instead. The docs' list links here as a document, so a same-site referrer counts
 * as coming from the site too.
 */
function BackLink({ label }: { label: string }) {
  const localized = useLocalizedPath();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <Link
      to={localized("/")}
      onClick={(event) => {
        const fromSite =
          location.key !== "default" ||
          (document.referrer !== "" &&
            new URL(document.referrer).origin === window.location.origin);
        if (fromSite && window.history.length > 1) {
          event.preventDefault();
          void navigate(-1);
        }
      }}
      className="inline-flex min-h-10 items-center gap-space-050 text-sm text-(--bo-muted) no-underline hover:text-(--bo-fg)"
    >
      <Icon name="arrow-left" className="size-4" />
      {label}
    </Link>
  );
}

/** Leyway's mark and the integration's logo, joined by a dashed line, as a connection. */
function Pairing({ iconUrl }: { iconUrl: string }) {
  const tileClassName =
    "grid size-20 place-items-center rounded-[22px] border border-(--bo-border) bg-(--bo-panel) shadow-[0_0.75rem_2rem_rgb(17_24_39/0.08)]";
  return (
    <div aria-hidden="true" className="mt-space-400 flex items-center">
      <span className={tileClassName}>
        <LeywayMark className="w-10" />
      </span>
      <span className="w-space-800 border-t-2 border-dashed border-(--bo-border-strong)" />
      <span className={tileClassName}>
        <img
          src={iconUrl}
          alt=""
          decoding="async"
          width={40}
          height={40}
          className="size-10 object-contain"
        />
      </span>
    </div>
  );
}

function ExternalLink({ href, label }: { href: string; label: string }) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-space-050 text-(--bo-fg) underline decoration-(--bo-border-strong) underline-offset-4 hover:decoration-(--bo-fg)"
      >
        {label}
        <Icon name="arrow-up-right" className="size-3.5 text-(--bo-muted)" />
      </a>
    </li>
  );
}

// An action's icon, by the verb its name starts with. The catalog's names lead with a handful of
// verbs (get, list, create, update, delete, search cover most); the rest share a generic bolt.
const VERB_ICONS: Record<string, IconName> = {
  get: "eye",
  read: "eye",
  retrieve: "eye",
  fetch: "eye",
  lookup: "eye",
  identify: "user-check",
  list: "list",
  count: "hash",
  search: "search",
  find: "search",
  query: "search",
  create: "plus",
  add: "plus",
  register: "plus",
  update: "edit-2",
  set: "edit-2",
  upsert: "edit-2",
  change: "edit-2",
  delete: "trash-2",
  remove: "trash-2",
  cancel: "x-circle",
  send: "send",
  submit: "send",
  publish: "send",
  upload: "upload",
  download: "download",
  export: "download",
  verify: "check-circle",
  validate: "check-circle",
  check: "check-circle",
  generate: "star",
  run: "play",
  start: "play",
  execute: "play",
  stop: "square",
  calculate: "percent",
  convert: "repeat",
};

function actionIcon(name: string): IconName {
  return VERB_ICONS[name.split("_")[0]] ?? "zap";
}

/** "create_customer" reads as "Create customer". */
function actionTitle(name: string): string {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toLocaleUpperCase("en") + words.slice(1);
}
