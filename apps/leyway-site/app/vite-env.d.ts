interface ImportMetaEnv {
  /** Where the dev server reaches Backoffice; null in builds, which use the service binding. */
  readonly BACKOFFICE_DEV_ORIGIN: string | null;
}
