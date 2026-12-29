/// <reference types="mdx" />

interface ImportMetaEnv {
  readonly BACKOFFICE_TARGET: "cloudflare" | "node";
  /**
   * When this build was made, in epoch milliseconds. A page's replica workers step aside for tabs
   * of a newer build, whose pages read what their own build's workers return.
   */
  readonly BACKOFFICE_BUILT_AT: number;
  readonly VITE_POSTHOG_PROJECT_TOKEN: string | undefined;
  readonly VITE_POSTHOG_HOST: string | undefined;
  /** The origins the deployed app serves, comma-separated, where it reports to PostHog. */
  readonly VITE_POSTHOG_APP_ORIGINS: string | undefined;
  /** Where the Cloudflare dev server reaches Leyway's site's dev server; unset in builds. */
  readonly LEYWAY_SITE_DEV_ORIGIN: string | undefined;
}
