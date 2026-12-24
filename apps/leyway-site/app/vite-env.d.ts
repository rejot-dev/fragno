interface ImportMetaEnv {
  /** Where the dev server reaches Backoffice; null in builds, which use the service binding. */
  readonly BACKOFFICE_DEV_ORIGIN: string | null;
  /** Backoffice's PostHog project, embedded at build time; unset in local builds. */
  readonly VITE_POSTHOG_PROJECT_TOKEN: string | undefined;
}
