import type { FrontendCompiler } from "@fragno-dev/codemode/compiler/compile-worker";
import type { CodemodeExecutor } from "@fragno-dev/codemode/execution/codemode-activation-contract";

import type { BlobsR2Access } from "@/fragno/blobs-r2-buckets";

/** Runtime bindings and configuration consumed by Backoffice objects and codemode execution. */
export type BackofficeRuntimeEnv = {
  /** Runs guests in the codemode bridge; guests have no network egress beyond `web.*` tools. */
  codemode: CodemodeExecutor | null;
  /** Loads site Workers, or null where the runtime has no Worker Loader. */
  workerLoader: WorkerLoader | null;
  /** Where site builds keep their snapshots, or null to keep them in the workspace. */
  siteStorage: BlobsR2Access | null;
  /** Builds sites' browser scripts and stylesheets, or null where the runtime cannot. */
  frontendCompiler: FrontendCompiler | null;
  DOCS_PUBLIC_BASE_URL?: string;
  BACKOFFICE_APP_URL?: string;
  BACKOFFICE_APP_ORIGINS?: string;
  LEYWAY_MCP_URL?: string;
  TURNSTILE_SITEKEY?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  AUTH_ACCESS_TOKEN_SECRET?: string;
  BACKOFFICE_INTERNAL_REQUEST_SECRET?: string;
  AUTH_ADMIN_GRANT_TOKEN?: string;
  AUTH_EMAIL_VERIFICATION_ENABLED?: string;
  SIGN_UP_ACCESS_CODES_REQUIRED?: string;
  LOCAL_EMAIL_LOG?: string;
  INBOUND_EMAIL_DOMAIN?: string;
  SITES_ENABLED?: string;
  SITES_DOMAIN?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_SLUG?: string;
  GITHUB_APP_CLIENT_ID?: string;
  GITHUB_APP_CLIENT_SECRET?: string;
  GITHUB_APP_WEBHOOK_SECRET?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  CLOUDFLARE_WORKERS_ACCOUNT_ID?: string;
  CLOUDFLARE_WORKERS_API_TOKEN?: string;
  OOMOL_CONNECTOR_BASE_URL?: string;
  OOMOL_PROJECT_API_KEY?: string;
  OOMOL_CONNECTOR_CATALOG_API_KEY?: string;
  OOMOL_CONNECTOR_WEBHOOK_SECRET?: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  BEDROCK_AWS_ACCESS_KEY_ID?: string;
  BEDROCK_AWS_SECRET_ACCESS_KEY?: string;
  /** Set by the dev server alone: where it serves the AWS CLI's current credentials. */
  BEDROCK_AWS_CREDENTIALS_URL?: string;
  RESON8_API_KEY?: string;
  BLOBS_R2_ENDPOINT?: string;
  BLOBS_R2_BUCKET?: string;
  BLOBS_R2_ACCESS_KEY_ID?: string;
  BLOBS_R2_SECRET_ACCESS_KEY?: string;
};
