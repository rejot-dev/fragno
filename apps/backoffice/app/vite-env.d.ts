/// <reference types="mdx" />

interface ImportMetaEnv {
  readonly BACKOFFICE_TARGET: "cloudflare" | "node";
  readonly VITE_POSTHOG_PROJECT_TOKEN: string | undefined;
  readonly VITE_POSTHOG_HOST: string | undefined;
  readonly VITE_POSTHOG_APP_ORIGIN: string | undefined;
  /** Where the Cloudflare dev server reaches Leyway's site's dev server; unset in builds. */
  readonly LEYWAY_SITE_DEV_ORIGIN: string | undefined;
}
