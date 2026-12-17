/// <reference types="mdx" />

interface ImportMetaEnv {
  readonly BACKOFFICE_TARGET: "cloudflare" | "node";
  readonly VITE_POSTHOG_PROJECT_TOKEN: string | undefined;
  readonly VITE_POSTHOG_HOST: string | undefined;
  /** The origins the deployed app serves, comma-separated, where it reports to PostHog. */
  readonly VITE_POSTHOG_APP_ORIGINS: string | undefined;
  /** Where the Cloudflare dev server reaches Leyway's site's dev server; unset in builds. */
  readonly LEYWAY_SITE_DEV_ORIGIN: string | undefined;
}
